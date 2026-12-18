-- Jovita update 45: paid Pro and Studio plans with Bachs (into the HorploadWorks Bachs business account).
--
-- What this adds
--   1. Prices in naira are the base, kept in plan_prices (NGN rows: monthly_amount and the new yearly_amount).
--      Change them in Jovita HQ › Payments, or here, without touching code. Other currencies are worked out from:
--   2. exchange_rates: NGN rates for GBP, USD, EUR and XOF (CFA), one row per currency per day, saved by the
--      billing-daily function. If the rate site is down, the last saved rates are used.
--   3. billing_settings: a small buffer % against rate swings (default 0), the grace period (3 days), and whether USD
--      payments are switched on for the Bachs account (checked by billing-daily through the Bachs API).
--   4. billing_checkouts: every payment Jovita asks Bachs for (who, plan, period, amount, currency, reference).
--      billing_payments: every payment Bachs CONFIRMED by a signed webhook (or a failed one), with the period it paid for.
--   5. The plan only changes inside billing_apply_payment, called by the bachs-webhook function with the service key
--      after it has checked the webhook signature. The browser can never switch a plan on.
--   6. Renewals: naira plans are paid each period (reminders 7 days and 1 day before, with a pay link), then 3 days
--      of grace, then back to Free (nothing is deleted). USD plans can renew automatically with a Bachs subscription.
--
-- Row-level security: each studio owner only sees their own checkouts and payments. Rates, base prices and the
-- public settings can be read by anyone (the pricing page needs them). Only Jovita HQ admins can change prices.
--
-- How to run: after deploying bachs-checkout, bachs-webhook and billing-daily (see docs/BILLING.md), paste this whole
-- file into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

-- ---------------------------------------------------------------- Part 1: prices (naira is the base)
alter table public.plan_prices add column if not exists yearly_amount numeric(14,2);
insert into public.plan_prices (plan, currency, monthly_amount, yearly_amount) values
  ('free', 'NGN', 0, 0), ('pro', 'NGN', 15000, 171000), ('studio', 'NGN', 30000, 342000)
on conflict (plan, currency) do update set monthly_amount = excluded.monthly_amount, yearly_amount = excluded.yearly_amount;
-- The other currencies' rows stay (older app versions read them) but prices now come from the NGN row and today's rate.

-- ---------------------------------------------------------------- Part 2: exchange rates, one row per currency per day
create table if not exists public.exchange_rates (
  day date not null,
  currency text not null check (currency in ('GBP', 'USD', 'EUR', 'XOF')),
  ngn_per_unit numeric(18,6) not null check (ngn_per_unit > 0),  -- how many naira one pound / dollar / euro / franc costs
  source text not null default '',
  fetched_at timestamptz not null default now(),
  primary key (day, currency)
);
alter table public.exchange_rates enable row level security;
drop policy if exists "anyone reads rates" on public.exchange_rates;
create policy "anyone reads rates" on public.exchange_rates for select using (true);
grant select on public.exchange_rates to anon, authenticated;

-- ---------------------------------------------------------------- Part 3: settings (one row)
create table if not exists public.billing_settings (
  id int primary key default 1 check (id = 1),
  buffer_pct numeric(5,2) not null default 0 check (buffer_pct >= 0 and buffer_pct <= 50),
  grace_days int not null default 3 check (grace_days >= 0 and grace_days <= 14),
  usd_enabled boolean not null default false,   -- set by billing-daily from the Bachs account settings
  usd_checked_at timestamptz,
  bachs_mode text not null default 'test' check (bachs_mode in ('test', 'live')), -- from the key in use, for HQ to see
  updated_at timestamptz not null default now()
);
insert into public.billing_settings (id) values (1) on conflict (id) do nothing;
alter table public.billing_settings enable row level security;
drop policy if exists "anyone reads billing settings" on public.billing_settings;
create policy "anyone reads billing settings" on public.billing_settings for select using (true);
drop policy if exists "admins change billing settings" on public.billing_settings;
create policy "admins change billing settings" on public.billing_settings for update using ((select public.is_admin())) with check ((select public.is_admin()));
grant select on public.billing_settings to anon, authenticated;
grant update (buffer_pct, grace_days, updated_at) on public.billing_settings to authenticated;

-- ---------------------------------------------------------------- Part 4: checkouts and payments
create table if not exists public.billing_checkouts (
  reference text primary key,                      -- ours, sent to Bachs and echoed back in the webhook
  studio_id uuid not null references public.studios(id) on delete cascade,
  user_id uuid,
  plan text not null check (plan in ('pro', 'studio')),
  cycle text not null check (cycle in ('month', 'year')),
  currency text not null check (currency in ('NGN', 'USD')),
  amount numeric(14,2) not null check (amount > 0), -- what Bachs is asked to charge
  credit numeric(14,2) not null default 0,         -- unused days of the old plan, taken off (upgrades)
  bonus_days int not null default 0,               -- the same credit as extra days (USD auto-renew upgrades)
  auto_renew boolean not null default false,       -- a Bachs subscription (USD only)
  kind text not null default 'new' check (kind in ('new', 'renewal', 'upgrade')),
  checkout_id text,
  subscription_id text,                            -- the Bachs subscription it started (USD auto-renew), once known
  status text not null default 'open' check (status in ('open', 'paid', 'failed', 'expired')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists billing_checkouts_studio on public.billing_checkouts (studio_id, created_at desc);
create index if not exists billing_checkouts_checkout on public.billing_checkouts (checkout_id);
alter table public.billing_checkouts add column if not exists subscription_id text;
alter table public.billing_checkouts enable row level security;
drop policy if exists "owner reads own checkouts" on public.billing_checkouts;
create policy "owner reads own checkouts" on public.billing_checkouts for select using (studio_id = (select public.my_studio_id()));
drop policy if exists "admins read checkouts" on public.billing_checkouts;
create policy "admins read checkouts" on public.billing_checkouts for select using ((select public.is_admin()));
grant select on public.billing_checkouts to authenticated;

-- billing_payments already exists (HQ › Revenue reads it). Bachs payments add who, which period and Bachs' own ids.
alter table public.billing_payments drop constraint if exists billing_payments_provider_check;
alter table public.billing_payments add constraint billing_payments_provider_check check (provider = any (array['paystack', 'stripe', 'manual', 'lemonsqueezy', 'bachs']));
alter table public.billing_payments add column if not exists user_id uuid;
alter table public.billing_payments add column if not exists cycle text;
alter table public.billing_payments add column if not exists kind text;
alter table public.billing_payments add column if not exists period_start timestamptz;
alter table public.billing_payments add column if not exists period_end timestamptz;
alter table public.billing_payments add column if not exists credit numeric(14,2) not null default 0;
alter table public.billing_payments add column if not exists checkout_id text;
alter table public.billing_payments add column if not exists charge_id text;
alter table public.billing_payments add column if not exists invoice_id text;
alter table public.billing_payments add column if not exists subscription_id text;
alter table public.billing_payments add column if not exists failure_reason text;
alter table public.billing_payments add column if not exists created_at timestamptz not null default now();
create unique index if not exists billing_payments_bachs_ref on public.billing_payments (reference) where provider = 'bachs' and status = 'paid';
create unique index if not exists billing_payments_bachs_invoice on public.billing_payments (invoice_id) where provider = 'bachs' and invoice_id is not null and status = 'paid';
drop policy if exists "owner reads own payments" on public.billing_payments;
create policy "owner reads own payments" on public.billing_payments for select using (studio_id = (select public.my_studio_id()));
grant select on public.billing_payments to authenticated;

-- Bachs products for USD auto-renewing subscriptions: one per plan, period and price (a price change makes a new one)
create table if not exists public.bachs_products (
  plan text not null check (plan in ('pro', 'studio')),
  cycle text not null check (cycle in ('month', 'year')),
  currency text not null check (currency = 'USD'),
  amount numeric(14,2) not null,
  product_id text not null,
  created_at timestamptz not null default now(),
  primary key (plan, cycle, currency, amount)
);
alter table public.bachs_products enable row level security;
drop policy if exists "admins read products" on public.bachs_products;
create policy "admins read products" on public.bachs_products for select using ((select public.is_admin()));

-- Every webhook Bachs sends is remembered by its id, so a repeat delivery is never applied twice
create table if not exists public.billing_webhook_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now(),
  note text
);
alter table public.billing_webhook_events enable row level security;
drop policy if exists "admins read webhook events" on public.billing_webhook_events;
create policy "admins read webhook events" on public.billing_webhook_events for select using ((select public.is_admin()));

-- ---------------------------------------------------------------- Part 5: the studio's Bachs subscription (USD)
alter table public.studios add column if not exists bachs_subscription_id text;

-- Owners can't change billing fields themselves (same guard as before, plus the Bachs subscription)
create or replace function public.guard_studio_admin_fields()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if (select auth.uid()) is not null and not public.is_admin() and coalesce(current_setting('jovita.plan_change', true), '') <> 'on' then
    new.plan := old.plan; new.plan_status := old.plan_status; new.plan_started_at := old.plan_started_at; new.plan_until := old.plan_until;
    new.billing_provider := old.billing_provider; new.suspended := old.suspended; new.admin_note := old.admin_note;
    new.lemon_subscription_id := old.lemon_subscription_id; new.lemon_customer_id := old.lemon_customer_id; new.plan_autorenew := old.plan_autorenew;
    new.plan_next := old.plan_next; new.plan_next_at := old.plan_next_at;
    new.custom_domain := old.custom_domain; new.custom_domain_status := old.custom_domain_status; new.custom_domain_id := old.custom_domain_id;
    new.bachs_subscription_id := old.bachs_subscription_id; new.plan_cycle := old.plan_cycle;
    if new.plan = 'free' and new.logo_path is not null and new.logo_path is distinct from old.logo_path then new.logo_path := old.logo_path; end if;
  end if;
  return new;
end $function$;

-- my_plan: as before, but a Bachs plan keeps working for the grace period after its end date (then back to Free).
-- It also tells the app the grace end, so Settings can say "Pay by … to keep Pro".
create or replace function public.my_plan()
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare s record; gid uuid; grace int; ends timestamptz;
begin
  select id, plan, plan_status, plan_until, trial_ends_at, trial_used, billing_provider into s from public.studios where id = public.my_studio_id();
  if s.id is null then return null; end if;
  select coalesce((select grace_days from public.billing_settings where id = 1), 3) into grace;
  if s.plan_status = 'trialing' and s.trial_ends_at is not null and s.trial_ends_at < now() then
    perform set_config('jovita.plan_change', 'on', true);
    update public.studios set plan = 'free', plan_status = 'active' where id = s.id;
    insert into public.events (studio_id, kind, meta) values (s.id, 'trial_ended', jsonb_build_object('plan', s.plan));
    s.plan := 'free'; s.plan_status := 'active';
  end if;
  ends := case when s.billing_provider = 'bachs' and s.plan_until is not null then s.plan_until + make_interval(days => grace) else s.plan_until end;
  if s.plan <> 'free' and s.plan_status in ('gift', 'active', 'past_due') and ends is not null and ends < now() then
    perform set_config('jovita.plan_change', 'on', true);
    update public.studios set plan = 'free', plan_status = 'active', plan_until = null, plan_autorenew = false, plan_next = null, plan_next_at = null where id = s.id;
    insert into public.events (studio_id, kind, meta) values (s.id, case when s.plan_status = 'gift' then 'gift_ended' else 'plan_ended' end, jsonb_build_object('plan', s.plan));
    s.plan := 'free'; s.plan_status := 'active'; s.plan_until := null; ends := null;
  end if;
  if s.plan = 'free' then
    select g.id into gid from public.plan_gifts g join auth.users u on lower(u.email) = lower(g.email)
     where u.id = (select auth.uid()) and g.cancelled_at is null and g.until >= current_date and g.applied_at is null limit 1;
    if gid is not null then
      perform public.apply_gift(gid, s.id);
      select id, plan, plan_status, plan_until, trial_ends_at, trial_used, billing_provider into s from public.studios where id = s.id;
    end if;
  end if;
  return jsonb_build_object('plan', s.plan, 'status', s.plan_status, 'until', s.plan_until, 'trial_ends_at', s.trial_ends_at, 'trial_used', s.trial_used,
    'provider', s.billing_provider, 'grace_until', case when s.billing_provider = 'bachs' and s.plan <> 'free' then ends else null end);
end $function$;

-- ---------------------------------------------------------------- Part 6: pricing for the website and the app
-- Base naira prices, the latest saved rates, the buffer, any HQ offer, and whether USD can be paid.
create or replace function public.billing_pricing()
 returns jsonb language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'base', (select coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'monthly', monthly_amount, 'yearly', coalesce(yearly_amount, round(monthly_amount * 12 * 0.95, -2)))), '[]'::jsonb)
             from public.plan_prices where currency = 'NGN'),
    'rates', (select coalesce(jsonb_object_agg(r.currency, r.ngn_per_unit), '{}'::jsonb)
              from (select distinct on (currency) currency, ngn_per_unit from public.exchange_rates order by currency, day desc) r),
    'rates_day', (select max(day) from public.exchange_rates),
    'buffer_pct', coalesce((select buffer_pct from public.billing_settings where id = 1), 0),
    'usd_enabled', coalesce((select usd_enabled from public.billing_settings where id = 1), false),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'percent_off', percent_off, 'label', label, 'months', months, 'ends_at', ends_at)), '[]'::jsonb)
               from (select distinct on (plan) * from public.plan_offers
                     where active and starts_at <= now() and (ends_at is null or ends_at > now())
                     order by plan, percent_off desc) o)
  )
$function$;
grant execute on function public.billing_pricing() to anon, authenticated;

-- ---------------------------------------------------------------- Part 7: switching a plan on (server only)
-- Called by bachs-webhook (service key) once Bachs has confirmed the money. Idempotent: the same reference twice does nothing.
-- Returns what the receipt email needs, or null if this payment was already applied.
create or replace function public.billing_apply_payment(
  p_reference text, p_amount numeric, p_currency text, p_checkout_id text, p_charge_id text, p_subscription_id text
) returns jsonb language plpgsql security definer set search_path to '' as $function$
declare c record; s record; starts timestamptz; ends timestamptz; len interval; pay_id uuid;
begin
  select * into c from public.billing_checkouts where reference = p_reference for update;
  if c.reference is null then raise exception 'unknown reference %', p_reference; end if;
  if exists (select 1 from public.billing_payments where provider = 'bachs' and status = 'paid' and reference = p_reference) then return null; end if;
  if p_currency <> c.currency or p_amount + 0.005 < c.amount then raise exception 'amount mismatch for %: got % %, expected % %', p_reference, p_amount, p_currency, c.amount, c.currency; end if;
  select * into s from public.studios where id = c.studio_id for update;
  len := case when c.cycle = 'year' then interval '1 year' else interval '1 month' end;
  -- Renewing before the plan ends: the new period starts where the old one stops. New plans and upgrades start now.
  if c.kind = 'renewal' and s.plan_until is not null and s.plan_until > now() then starts := s.plan_until; else starts := now(); end if;
  ends := starts + len + make_interval(days => c.bonus_days);
  perform set_config('jovita.plan_change', 'on', true);
  update public.studios set plan = c.plan, plan_status = 'active', plan_cycle = c.cycle, plan_started_at = coalesce(case when s.plan = c.plan then s.plan_started_at end, now()),
    plan_until = ends, billing_provider = 'bachs', plan_autorenew = c.auto_renew, plan_next = null, plan_next_at = null,
    bachs_subscription_id = case when c.auto_renew then coalesce(p_subscription_id, c.subscription_id) else null end
  where id = c.studio_id;
  insert into public.billing_payments (studio_id, user_id, plan, cycle, kind, amount, currency, provider, status, reference, paid_at, period_start, period_end, credit, checkout_id, charge_id, subscription_id)
  values (c.studio_id, c.user_id, c.plan, c.cycle, c.kind, p_amount, p_currency, 'bachs', 'paid', p_reference, now(), starts, ends, c.credit, coalesce(p_checkout_id, c.checkout_id), p_charge_id, p_subscription_id)
  returning id into pay_id;
  update public.billing_checkouts set status = 'paid', paid_at = now() where reference = p_reference;
  insert into public.events (studio_id, kind, meta) values (c.studio_id, 'payment', jsonb_build_object('plan', c.plan, 'cycle', c.cycle, 'amount', p_amount, 'currency', p_currency, 'provider', 'bachs'));
  return jsonb_build_object('payment_id', pay_id, 'studio_id', c.studio_id, 'user_id', c.user_id, 'plan', c.plan, 'cycle', c.cycle, 'kind', c.kind,
    'amount', p_amount, 'currency', p_currency, 'credit', c.credit, 'period_start', starts, 'period_end', ends, 'reference', p_reference,
    -- An older USD subscription this payment replaces (an upgrade, or paying again another way): bachs-webhook cancels it
    'replaced_subscription', case when s.bachs_subscription_id is not null and s.bachs_subscription_id is distinct from coalesce(p_subscription_id, c.subscription_id) then s.bachs_subscription_id end);
end $function$;
revoke all on function public.billing_apply_payment(text, numeric, text, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- Part 8: once a day (rates, USD check, reminders, grace)
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'jovita-billing-daily';
select cron.schedule('jovita-billing-daily', '15 6 * * *',
  $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/billing-daily', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{}'::jsonb)$c$);

-- ---------------------------------------------------------------- Part 9: Jovita HQ › Payments
-- Everyone who pays (or paid) with Bachs, with their owner's email and last payment. HQ admins only.
create or replace function public.admin_billing_subscribers()
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(x order by x.plan_until nulls last) from (
    select s.id, s.name, u.email, s.plan, s.plan_cycle, s.plan_status, s.plan_until, s.plan_autorenew, s.plan_next, s.bachs_subscription_id is not null as subscription,
      (select jsonb_build_object('amount', p.amount, 'currency', p.currency, 'paid_at', p.paid_at) from public.billing_payments p
        where p.studio_id = s.id and p.provider = 'bachs' and p.status = 'paid' order by p.paid_at desc limit 1) as last_payment
    from public.studios s left join auth.users u on u.id = s.owner_id
    where s.billing_provider = 'bachs' or exists (select 1 from public.billing_payments p where p.studio_id = s.id and p.provider = 'bachs')
  ) x), '[]'::jsonb);
end $function$;
revoke all on function public.admin_billing_subscribers() from public, anon;
grant execute on function public.admin_billing_subscribers() to authenticated;
-- HQ can change the naira prices (monthly and yearly) from the Payments page
drop policy if exists "admins change prices" on public.plan_prices;
create policy "admins change prices" on public.plan_prices for all using ((select public.is_admin())) with check ((select public.is_admin()));
