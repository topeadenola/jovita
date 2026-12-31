-- Update 58: pay with mobile money (Ghana, Tanzania, Côte d'Ivoire). Safe to run again.
begin;
alter table public.exchange_rates drop constraint if exists exchange_rates_currency_check;
alter table public.exchange_rates add constraint exchange_rates_currency_check check (currency in ('GBP','USD','EUR','XOF','GHS','TZS'));
alter table public.billing_checkouts drop constraint if exists billing_checkouts_currency_check;
alter table public.billing_checkouts add constraint billing_checkouts_currency_check check (currency in ('NGN','USD','GHS','TZS','XOF'));
-- The mobile money currencies Bachs takes for us today. billing-daily checks and updates this every morning.
alter table public.billing_settings add column if not exists momo text[] not null default '{}';

create or replace function public.billing_pricing() returns jsonb language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'base', (select coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'monthly', monthly_amount, 'yearly', coalesce(yearly_amount, round(monthly_amount * 12 * 0.95, -2)))), '[]'::jsonb)
             from public.plan_prices where currency = 'NGN'),
    'rates', (select coalesce(jsonb_object_agg(r.currency, r.ngn_per_unit), '{}'::jsonb)
              from (select distinct on (currency) currency, ngn_per_unit from public.exchange_rates order by currency, day desc) r),
    'rates_day', (select max(day) from public.exchange_rates),
    'buffer_pct', coalesce((select buffer_pct from public.billing_settings where id = 1), 0),
    'usd_enabled', coalesce((select usd_enabled from public.billing_settings where id = 1), false),
    'momo', coalesce((select to_jsonb(momo) from public.billing_settings where id = 1), '[]'::jsonb),
    'addon', (select jsonb_build_object('gb', addon_gb, 'price_ngn', addon_price_ngn) from public.billing_settings where id = 1),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'percent_off', percent_off, 'label', label, 'months', months, 'ends_at', ends_at)), '[]'::jsonb)
               from (select distinct on (plan) * from public.plan_offers
                     where active and starts_at <= now() and (ends_at is null or ends_at > now())
                     order by plan, percent_off desc) o)
  )
$function$;
commit;
notify pgrst, 'reload schema';
