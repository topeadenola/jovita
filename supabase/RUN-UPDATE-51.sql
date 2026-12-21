-- Jovita update 51: extra storage is paid with Bachs, and Lemon Squeezy is removed.
--
-- Extra storage: 250 GB for ₦7,500 a month (paid plans only), paid in naira through Bachs like the plans. Each payment adds
-- one month; paying again before it ends adds another month on top. When it runs out, the extra space goes (nothing is
-- deleted, but new uploads stop if the studio is over its limit). The price and size live in billing_settings so HQ can change them.
-- Lemon Squeezy (the old billing) is gone: its functions, its columns and its guard lines. Nobody ever paid through it.
--
-- Order: run this, then deploy bachs-checkout and bachs-webhook (they send storage checkouts), then the app.
-- Safe to run more than once.

-- 1. Price and size
alter table public.billing_settings add column if not exists addon_price_ngn numeric(14,2) not null default 7500;
alter table public.billing_settings add column if not exists addon_gb integer not null default 250;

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
    'addon', (select jsonb_build_object('gb', addon_gb, 'price_ngn', addon_price_ngn) from public.billing_settings where id = 1),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'percent_off', percent_off, 'label', label, 'months', months, 'ends_at', ends_at)), '[]'::jsonb)
               from (select distinct on (plan) * from public.plan_offers
                     where active and starts_at <= now() and (ends_at is null or ends_at > now())
                     order by plan, percent_off desc) o)
  )
$function$;

-- 2. A checkout can be for extra storage
alter table public.billing_checkouts drop constraint if exists billing_checkouts_plan_check;
alter table public.billing_checkouts add constraint billing_checkouts_plan_check check (plan = any (array['pro', 'studio', 'storage']));
alter table public.billing_checkouts drop constraint if exists billing_checkouts_kind_check;
alter table public.billing_checkouts add constraint billing_checkouts_kind_check check (kind = any (array['new', 'renewal', 'upgrade', 'addon']));

-- 3. Extra storage counts while it's paid for
create or replace function public.addon_bytes(p_studio uuid)
 returns bigint language sql stable security definer set search_path to '' as $function$
  select coalesce(sum(a.gb), 0)::bigint * 1024 * 1024 * 1024 from public.storage_addons a
   where a.studio_id = p_studio and a.status = 'active' and a.ends_at is not null and a.ends_at > now();
$function$;

-- 4. Applying a payment: plans as before; storage adds a month of extra space and leaves the plan alone
create or replace function public.billing_apply_payment(
  p_reference text, p_amount numeric, p_currency text, p_checkout_id text, p_charge_id text, p_subscription_id text
) returns jsonb language plpgsql security definer set search_path to '' as $function$
declare c record; s record; a record; starts timestamptz; ends timestamptz; len interval; pay_id uuid;
begin
  select * into c from public.billing_checkouts where reference = p_reference for update;
  if c.reference is null then raise exception 'unknown reference %', p_reference; end if;
  if exists (select 1 from public.billing_payments where provider = 'bachs' and status = 'paid' and reference = p_reference) then return null; end if;
  if p_currency <> c.currency or p_amount + 0.005 < c.amount then raise exception 'amount mismatch for %: got % %, expected % %', p_reference, p_amount, p_currency, c.amount, c.currency; end if;

  if c.plan = 'storage' then
    -- One extra-storage row per studio: each payment adds a month from whichever is later, now or its current end
    select * into a from public.storage_addons where studio_id = c.studio_id and status = 'active' order by ends_at desc nulls last limit 1 for update;
    starts := case when a.id is not null and a.ends_at > now() then a.ends_at else now() end;
    ends := starts + interval '1 month';
    if a.id is null then
      insert into public.storage_addons (studio_id, gb, status, ends_at) values (c.studio_id, coalesce((select addon_gb from public.billing_settings where id = 1), 250), 'active', ends);
    else
      update public.storage_addons set ends_at = ends where id = a.id;
    end if;
    insert into public.billing_payments (studio_id, user_id, plan, cycle, kind, amount, currency, provider, status, reference, paid_at, period_start, period_end, credit, checkout_id, charge_id)
    values (c.studio_id, c.user_id, 'storage', 'month', 'addon', p_amount, p_currency, 'bachs', 'paid', p_reference, now(), starts, ends, 0, coalesce(p_checkout_id, c.checkout_id), p_charge_id)
    returning id into pay_id;
    update public.billing_checkouts set status = 'paid', paid_at = now() where reference = p_reference;
    insert into public.events (studio_id, kind, meta) values (c.studio_id, 'payment', jsonb_build_object('plan', 'storage', 'amount', p_amount, 'currency', p_currency, 'provider', 'bachs'));
    return jsonb_build_object('payment_id', pay_id, 'studio_id', c.studio_id, 'user_id', c.user_id, 'plan', 'storage', 'cycle', 'month', 'kind', 'addon',
      'amount', p_amount, 'currency', p_currency, 'credit', 0, 'period_start', starts, 'period_end', ends, 'reference', p_reference,
      'gb', coalesce((select addon_gb from public.billing_settings where id = 1), 250));
  end if;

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
    'replaced_subscription', case when s.bachs_subscription_id is not null and s.bachs_subscription_id is distinct from coalesce(p_subscription_id, c.subscription_id) then s.bachs_subscription_id end);
end $function$;
revoke all on function public.billing_apply_payment(text, numeric, text, text, text, text) from public, anon, authenticated;

-- 5. Lemon Squeezy removed (guard first, then its functions and columns)
create or replace function public.guard_studio_admin_fields()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if (select auth.uid()) is not null and not public.is_admin() and coalesce(current_setting('jovita.plan_change', true), '') <> 'on' then
    new.plan := old.plan; new.plan_status := old.plan_status; new.plan_started_at := old.plan_started_at; new.plan_until := old.plan_until;
    new.billing_provider := old.billing_provider; new.suspended := old.suspended; new.admin_note := old.admin_note;
    new.plan_autorenew := old.plan_autorenew;
    new.plan_next := old.plan_next; new.plan_next_at := old.plan_next_at;
    new.custom_domain := old.custom_domain; new.custom_domain_status := old.custom_domain_status; new.custom_domain_id := old.custom_domain_id;
    new.bachs_subscription_id := old.bachs_subscription_id; new.plan_cycle := old.plan_cycle;
    if new.plan = 'free' and new.logo_path is not null and new.logo_path is distinct from old.logo_path then new.logo_path := old.logo_path; end if;
  end if;
  return new;
end $function$;

drop function if exists public.lemon_addon_paid(uuid, numeric, text, text);
drop function if exists public.lemon_addon_sync(uuid, text, text, timestamptz, integer);
drop function if exists public.lemon_failed(uuid);
drop function if exists public.lemon_paid(uuid, text, text, numeric, text, text, timestamptz);
drop function if exists public.lemon_sync(uuid, text, text, text, timestamptz, timestamptz, text, text);
drop index if exists public.studios_lemon_sub_idx;
alter table public.studios drop column if exists lemon_subscription_id;
alter table public.studios drop column if exists lemon_customer_id;
alter table public.storage_addons drop column if exists lemon_subscription_id;
