-- Jovita update 54: HQ › WhatsApp. Write a message, get Meta's approval, broadcast it to a saved list, read the replies.
--
-- Only admins can read any of this. Sending is done by the whatsapp function; admins can only add people, opt someone out
-- and mark replies as read. Anyone who replies STOP is skipped from then on, on every list.
-- Nothing here sends a message and no phone numbers are in this file. Safe to run more than once.

create table if not exists public.wa_templates (
  id uuid primary key default gen_random_uuid(), name text not null, meta_name text not null unique, meta_id text,
  body text not null, image text not null default '', button_text text not null default '', button_url text not null default '',
  status text not null default 'PENDING', reason text not null default '', created_at timestamptz not null default now()
);
create table if not exists public.wa_people (
  list text not null, phone text not null check (phone ~ '^[1-9][0-9]{8,14}$'), name text not null default '',
  created_at timestamptz not null default now(), primary key (list, phone)
);
create table if not exists public.wa_optouts (phone text primary key, created_at timestamptz not null default now());
create table if not exists public.wa_broadcasts (
  id uuid primary key default gen_random_uuid(), template_id uuid not null references public.wa_templates(id), list text not null,
  created_by uuid, created_at timestamptz not null default now()
);
-- Every message in or out. A broadcast is one row per person, lined up as 'waiting' first.
create table if not exists public.wa_messages (
  id uuid primary key default gen_random_uuid(), broadcast_id uuid references public.wa_broadcasts(id) on delete cascade,
  phone text not null, name text not null default '', incoming boolean not null default false, template boolean not null default false,
  body text not null default '', status text not null default 'waiting' check (status in ('waiting','sending','sent','delivered','read','failed','skipped','received')),
  error text not null default '', wa_id text unique, seen boolean not null default false,
  created_at timestamptz not null default now(), sent_at timestamptz, delivered_at timestamptz, read_at timestamptz,
  unique (broadcast_id, phone)
);
create index if not exists wa_messages_phone on public.wa_messages (phone, created_at desc);
create index if not exists wa_messages_sent on public.wa_messages (sent_at) where template;

do $$ declare t text; begin
  foreach t in array array['wa_templates','wa_people','wa_optouts','wa_broadcasts','wa_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "admins read" on public.%I', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.is_admin()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- How many different people got a broadcast or test in the last 24 hours (Meta's daily limit counts these)
create or replace function public.wa_used() returns int language sql stable security definer set search_path to '' as $function$
  select count(distinct m.phone)::int from public.wa_messages m where m.template and m.sent_at > now() - interval '24 hours' and m.status <> 'failed'
$function$;

-- Everything the HQ page shows, in one go. `cost` is Meta's marketing price for the whole list in US dollars, October 2026 rates.
create or replace function public.admin_whatsapp() returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return jsonb_build_object(
    'used', public.wa_used(),
    'people', (select count(distinct p.phone) from public.wa_people p where not exists (select 1 from public.wa_optouts o where o.phone = p.phone)),
    'optouts', (select count(*) from public.wa_optouts),
    'lists', coalesce((select jsonb_agg(row_to_json(x) order by x.list) from (
      select p.list, count(*) count, sum(case when p.phone like '234%' then 0.062 when p.phone like '44%' then 0.0635 when p.phone ~ '^(233|255|225)' then 0.0225 else 0.0604 end) cost
      from public.wa_people p where not exists (select 1 from public.wa_optouts o where o.phone = p.phone) group by p.list) x), '[]'::jsonb),
    'templates', coalesce((select jsonb_agg(row_to_json(t) order by t.created_at desc) from public.wa_templates t), '[]'::jsonb),
    'broadcasts', coalesce((select jsonb_agg(row_to_json(b) order by b.created_at desc) from (
      select b.id, t.name, b.list, b.created_at, count(m.id) total, count(*) filter (where m.status = 'waiting') waiting,
        count(m.sent_at) sent, count(m.delivered_at) delivered, count(m.read_at) as read, count(*) filter (where m.status = 'failed') failed
      from public.wa_broadcasts b join public.wa_templates t on t.id = b.template_id left join public.wa_messages m on m.broadcast_id = b.id group by b.id, t.name) b), '[]'::jsonb),
    'threads', coalesce((select jsonb_agg(row_to_json(r) order by r.at desc) from (
      select distinct on (m.phone) m.phone, m.name, m.body, m.created_at at,
        (select count(*) from public.wa_messages n where n.phone = m.phone and n.incoming and not n.seen) fresh,
        exists (select 1 from public.wa_optouts o where o.phone = m.phone) stopped
      from public.wa_messages m where m.incoming order by m.phone, m.created_at desc) r), '[]'::jsonb));
end $function$;

create or replace function public.admin_wa_add_people(p_list text, p_people jsonb) returns int language plpgsql security definer set search_path to '' as $function$
declare n int;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if btrim(coalesce(p_list, '')) = '' then raise exception 'Give the list a name.'; end if;
  insert into public.wa_people (list, phone, name)
  select left(btrim(p_list), 80), x.phone, max(left(btrim(coalesce(x.name, '')), 80)) from jsonb_to_recordset(p_people) x(phone text, name text) group by x.phone
  on conflict (list, phone) do update set name = case when excluded.name <> '' then excluded.name else public.wa_people.name end;
  get diagnostics n = row_count; return n;
end $function$;

create or replace function public.admin_wa_opt_out(p_phone text) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  insert into public.wa_optouts (phone) select p_phone where p_phone ~ '^[1-9][0-9]{8,14}$' on conflict do nothing;
end $function$;

create or replace function public.admin_wa_seen(p_phone text) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  update public.wa_messages set seen = true where phone = p_phone and incoming and not seen;
end $function$;

-- Save a broadcast and line up everyone on the list
create or replace function public.wa_broadcast_create(p_template uuid, p_list text, p_by uuid) returns uuid language plpgsql security definer set search_path to '' as $function$
declare b uuid;
begin
  insert into public.wa_broadcasts (template_id, list, created_by) values (p_template, p_list, p_by) returning id into b;
  insert into public.wa_messages (broadcast_id, phone, name, template) select b, p.phone, p.name, true from public.wa_people p
   where p.list = p_list and not exists (select 1 from public.wa_optouts o where o.phone = p.phone);
  return b;
end $function$;

-- Take the next few people, once each, even if Send is pressed twice, and never past the daily limit
create or replace function public.wa_claim(p_broadcast uuid, p_limit int, p_daily int) returns table (id uuid, phone text, name text)
 language plpgsql security definer set search_path to '' as $function$
declare room int;
begin
  perform pg_advisory_xact_lock(hashtext('wa_claim'));
  update public.wa_messages q set status = 'skipped' where q.broadcast_id = p_broadcast and q.status = 'waiting'
     and exists (select 1 from public.wa_optouts o where o.phone = q.phone);
  room := p_daily - public.wa_used();
  return query update public.wa_messages q set status = 'sending', sent_at = now()
   where q.id in (select w.id from public.wa_messages w where w.broadcast_id = p_broadcast and w.status = 'waiting'
                  order by w.created_at, w.phone limit greatest(least(p_limit, room, 100), 0) for update skip locked)
  returning q.id, q.phone, q.name;
end $function$;

-- Meta's news about a message we sent. Never goes backwards (a late "delivered" doesn't undo "read").
create or replace function public.wa_mark(p_id uuid, p_wa text, p_status text, p_error text default '') returns void language plpgsql security definer set search_path to '' as $function$
begin
  update public.wa_messages m set
    wa_id = coalesce(m.wa_id, p_wa),
    status = case when p_status = 'failed' and m.delivered_at is null then 'failed'
                  when p_status = 'read' then 'read'
                  when p_status = 'delivered' and m.status <> 'read' then 'delivered'
                  when p_status = 'sent' and m.status = 'sending' then 'sent' else m.status end,
    error = case when p_status = 'failed' and m.delivered_at is null then left(p_error, 300) else m.error end,
    delivered_at = case when p_status in ('delivered', 'read') then coalesce(m.delivered_at, now()) else m.delivered_at end,
    read_at = case when p_status = 'read' then coalesce(m.read_at, now()) else m.read_at end
  where not m.incoming and (m.id = p_id or (p_id is null and m.wa_id = p_wa));
end $function$;

revoke all on function public.wa_used(), public.wa_broadcast_create(uuid, text, uuid), public.wa_claim(uuid, int, int), public.wa_mark(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.wa_used(), public.wa_broadcast_create(uuid, text, uuid), public.wa_claim(uuid, int, int), public.wa_mark(uuid, text, text, text) to service_role;
revoke all on function public.admin_whatsapp(), public.admin_wa_add_people(text, jsonb), public.admin_wa_opt_out(text), public.admin_wa_seen(text) from public, anon;
grant execute on function public.admin_whatsapp(), public.admin_wa_add_people(text, jsonb), public.admin_wa_opt_out(text), public.admin_wa_seen(text) to authenticated;

select 'Update 54 done' as result;
