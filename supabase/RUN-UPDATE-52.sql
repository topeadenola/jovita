-- Jovita update 52: founding members. Pro, paid monthly, for ₦10,000 instead of ₦15,000, for the first 30 people who pay.
--
-- How it works: someone types the code FOUNDING MEMBER when choosing Pro. That holds a place for 24 hours. Paying makes it
-- theirs for as long as they keep paying. If their plan ends (back to Free), the price is gone for good, and the place stays used.
-- The public price doesn't change. The code, price and number of places live in founding_settings, which only admins can read.
--
-- Order: run this, then deploy bachs-checkout and billing-daily, then the app. Safe to run more than once.

-- 1. The offer
create table if not exists public.founding_settings (
  id int primary key default 1 check (id = 1),
  code text not null default 'FOUNDINGMEMBER',
  price_ngn numeric(14,2) not null default 10000 check (price_ngn >= 100),
  places int not null default 30 check (places >= 0),
  open boolean not null default true
);
insert into public.founding_settings (id) values (1) on conflict (id) do nothing;
alter table public.founding_settings enable row level security;
drop policy if exists "admins manage founding settings" on public.founding_settings;
create policy "admins manage founding settings" on public.founding_settings for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.founding_settings from anon, authenticated;
grant select, update on public.founding_settings to authenticated;

-- 2. The members
create table if not exists public.founding_members (
  studio_id uuid primary key references public.studios(id) on delete cascade,
  held_until timestamptz not null,
  paid_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.founding_members enable row level security;
drop policy if exists "admins read founding members" on public.founding_members;
create policy "admins read founding members" on public.founding_members for select to authenticated using ((select public.is_admin()));
revoke all on public.founding_members from anon, authenticated;
grant select on public.founding_members to authenticated;

-- 3. This studio's founding price, or null (used by the payment functions)
create or replace function public.founding_price(p_studio uuid)
 returns numeric language sql stable security definer set search_path to '' as $function$
  select f.price_ngn from public.founding_members m, public.founding_settings f
   where m.studio_id = p_studio and f.id = 1 and m.ended_at is null and (m.paid_at is not null or m.held_until > now())
$function$;
revoke all on function public.founding_price(uuid) from public, anon, authenticated;
grant execute on function public.founding_price(uuid) to service_role;

-- 4. The same, for the signed-in studio
create or replace function public.my_founding()
 returns jsonb language sql stable security definer set search_path to '' as $function$
  select case when public.founding_price(public.my_studio_id()) is null then null
    else jsonb_build_object('price', public.founding_price(public.my_studio_id()),
      'paid', (select paid_at is not null from public.founding_members where studio_id = public.my_studio_id())) end
$function$;
revoke all on function public.my_founding() from public, anon;
grant execute on function public.my_founding() to authenticated;

-- 5. Use the code. Holds a place for 24 hours; one at a time, so the last place can't go to two people.
create or replace function public.claim_founding(p_code text)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare sid uuid := public.my_studio_id(); f public.founding_settings; m public.founding_members; used int;
begin
  if sid is null then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;
  perform pg_advisory_xact_lock(520052);
  select * into f from public.founding_settings where id = 1;
  if regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g') <> regexp_replace(upper(f.code), '[^A-Z0-9]', '', 'g') then
    return jsonb_build_object('ok', false, 'reason', 'wrong');
  end if;
  select * into m from public.founding_members where studio_id = sid;
  if m.ended_at is not null then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;
  if m.paid_at is not null then return jsonb_build_object('ok', true, 'price', f.price_ngn); end if;
  if not f.open then return jsonb_build_object('ok', false, 'reason', 'full'); end if;
  select count(*) into used from public.founding_members where studio_id <> sid and (paid_at is not null or held_until > now());
  if used >= f.places then return jsonb_build_object('ok', false, 'reason', 'full'); end if;
  insert into public.founding_members (studio_id, held_until) values (sid, now() + interval '24 hours')
    on conflict (studio_id) do update set held_until = excluded.held_until;
  return jsonb_build_object('ok', true, 'price', f.price_ngn);
end $function$;
revoke all on function public.claim_founding(text) from public, anon;
grant execute on function public.claim_founding(text) to authenticated;

-- 6. Paying makes the place theirs (3 hours' room for a payment that was already open when the hold ran out)
create or replace function public.founding_paid()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if new.status = 'paid' and new.plan = 'pro' and new.cycle = 'month' then
    update public.founding_members set paid_at = now()
     where studio_id = new.studio_id and paid_at is null and ended_at is null and held_until > now() - interval '3 hours';
  end if;
  return new;
end $function$;
revoke all on function public.founding_paid() from public, anon, authenticated;
drop trigger if exists founding_paid on public.billing_payments;
create trigger founding_paid after insert on public.billing_payments for each row execute function public.founding_paid();

-- 7. The plan ends: the founding price ends with it
create or replace function public.founding_ended()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  update public.founding_members set ended_at = now() where studio_id = new.id and paid_at is not null and ended_at is null;
  return new;
end $function$;
revoke all on function public.founding_ended() from public, anon, authenticated;
drop trigger if exists founding_ended on public.studios;
create trigger founding_ended after update of plan on public.studios for each row
  when (new.plan = 'free' and old.plan <> 'free') execute function public.founding_ended();

select 'Founding members ready' as result, code, price_ngn, places from public.founding_settings;
