-- Jovita update 56: HQ › WhatsApp. Save messages as drafts, and choose when a broadcast goes out.
--
-- A scheduled broadcast lines people up only when its time comes, so anyone who replied STOP by then is left out.
-- Nothing here sends a message by itself: the job at the end only wakes the whatsapp function when something you
-- scheduled is due. Run update 54 first. Safe to run more than once.

-- Drafts aren't with Meta yet, so they have no Meta name
alter table public.wa_templates alter column meta_name drop not null;
alter table public.wa_templates add column if not exists updated_at timestamptz not null default now();
alter table public.wa_templates add column if not exists offer_code text not null default ''; -- the Copy offer code button
-- The first message got its button in Meta, so tell HQ about it too
update public.wa_templates set offer_code = 'FOUNDINGMEMBER' where meta_name = 'jovita_jovita_my4u9fpe' and offer_code = '';

create table if not exists public.wa_schedule (
  id uuid primary key default gen_random_uuid(), template_id uuid not null references public.wa_templates(id), list text not null,
  how_many int not null check (how_many between 1 and 100000), send_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','sending','done','failed')), note text not null default '',
  broadcast_id uuid references public.wa_broadcasts(id) on delete set null, busy_until timestamptz,
  created_by uuid, created_at timestamptz not null default now()
);
alter table public.wa_schedule enable row level security;
drop policy if exists "admins read" on public.wa_schedule;
create policy "admins read" on public.wa_schedule for select to authenticated using ((select public.is_admin()));
revoke all on public.wa_schedule from anon, authenticated;
grant select on public.wa_schedule to authenticated;
grant all on public.wa_schedule to service_role;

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
    'scheduled', coalesce((select jsonb_agg(row_to_json(s) order by s.send_at) from (
      select w.id, w.template_id, t.name, w.list, w.how_many, w.send_at, w.status, w.note, w.broadcast_id
      from public.wa_schedule w join public.wa_templates t on t.id = w.template_id where w.status <> 'done') s), '[]'::jsonb),
    'threads', coalesce((select jsonb_agg(row_to_json(r) order by r.at desc) from (
      select distinct on (m.phone) m.phone, m.name, m.body, m.created_at at,
        (select count(*) from public.wa_messages n where n.phone = m.phone and n.incoming and not n.seen) fresh,
        exists (select 1 from public.wa_optouts o where o.phone = m.phone) stopped
      from public.wa_messages m where m.incoming order by m.phone, m.created_at desc) r), '[]'::jsonb));
end $function$;

-- Save a draft. A message Meta turned down can be edited too, and becomes a draft again. Anything Meta has can't change.
create or replace function public.admin_wa_save(p_id uuid, p_message jsonb) returns uuid language plpgsql security definer set search_path to '' as $function$
declare k uuid; n text := left(btrim(coalesce(p_message->>'name', '')), 80);
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if n = '' then raise exception 'Give the message a name. Only you see it.'; end if;
  if p_id is null then
    insert into public.wa_templates (name, body, image, button_text, button_url, offer_code, status)
    values (n, left(coalesce(p_message->>'body', ''), 4000), coalesce(p_message->>'image', ''), left(coalesce(p_message->>'button_text', ''), 40), left(coalesce(p_message->>'button_url', ''), 500), left(coalesce(p_message->>'offer_code', ''), 40), 'DRAFT') returning id into k;
  else
    update public.wa_templates t set name = n, body = left(coalesce(p_message->>'body', ''), 4000), image = coalesce(p_message->>'image', ''),
      button_text = left(coalesce(p_message->>'button_text', ''), 40), button_url = left(coalesce(p_message->>'button_url', ''), 500),
      offer_code = left(coalesce(p_message->>'offer_code', ''), 40), status = 'DRAFT', reason = '', meta_name = null, meta_id = null, updated_at = now()
    where t.id = p_id and t.status in ('DRAFT', 'REJECTED') returning t.id into k;
    if k is null then raise exception 'Meta already has this message, so it can''t change. Copy it to a new one.'; end if;
  end if;
  return k;
end $function$;

create or replace function public.admin_wa_delete_draft(p_id uuid) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  delete from public.wa_templates where id = p_id and status = 'DRAFT';
  if not found then raise exception 'Only drafts can be deleted.'; end if;
end $function$;

-- Schedule a broadcast, or change one that hasn't started
create or replace function public.admin_wa_schedule(p_id uuid, p_template uuid, p_list text, p_count int, p_at timestamptz) returns uuid language plpgsql security definer set search_path to '' as $function$
declare k uuid;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if not exists (select 1 from public.wa_templates where id = p_template and status = 'APPROVED') then raise exception 'Meta hasn''t approved this message yet.'; end if;
  if not exists (select 1 from public.wa_people where list = p_list) then raise exception 'There''s nobody on that list yet.'; end if;
  if p_at is null or p_at < now() + interval '1 minute' then raise exception 'Choose a time that hasn''t passed yet.'; end if;
  if p_at > now() + interval '1 year' then raise exception 'Choose a time within the next year.'; end if;
  if coalesce(p_count, 0) < 1 then raise exception 'Send it to at least one person.'; end if;
  if p_id is null then
    insert into public.wa_schedule (template_id, list, how_many, send_at, created_by) values (p_template, p_list, p_count, p_at, (select auth.uid())) returning id into k;
  else
    update public.wa_schedule s set template_id = p_template, list = p_list, how_many = p_count, send_at = p_at, status = 'scheduled', note = '', busy_until = null
    where s.id = p_id and s.broadcast_id is null and s.status in ('scheduled', 'failed') returning s.id into k;
    if k is null then raise exception 'It has already started sending, so the time can''t change.'; end if;
  end if;
  return k;
end $function$;

-- Cancel one that hasn't started, stop one that's sending, or clear away one that failed
create or replace function public.admin_wa_unschedule(p_id uuid) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  update public.wa_schedule set status = 'done', note = 'Stopped in HQ' where id = p_id;
end $function$;

-- For the whatsapp function only ---------------------------------------------------------------------------------------
-- The next scheduled broadcast that's due, taken so two runs never share it. Null when there's none.
create or replace function public.wa_schedule_due() returns jsonb language plpgsql security definer set search_path to '' as $function$
declare s public.wa_schedule; r jsonb;
begin
  -- More than 2 hours late (an outage, say): don't surprise people in the middle of the night
  update public.wa_schedule w set status = 'failed', note = case when w.broadcast_id is null then 'HQ couldn''t send it at the time you chose. Nobody got it. Choose a new time.' else 'HQ couldn''t finish in time. Use Send more to reach the rest.' end
   where w.status in ('scheduled', 'sending') and w.send_at < now() - interval '2 hours' and coalesce(w.busy_until, now()) <= now();
  update public.wa_schedule w set status = 'sending', busy_until = now() + interval '3 minutes'
   where w.id = (select x.id from public.wa_schedule x where x.status in ('scheduled', 'sending') and x.send_at <= now() and coalesce(x.busy_until, now()) <= now()
                 order by x.send_at limit 1 for update skip locked) returning * into s;
  if s.id is null then return null; end if;
  select jsonb_build_object('id', s.id, 'template_id', s.template_id, 'broadcast_id', s.broadcast_id,
    'sent', count(m.sent_at), 'failed', count(*) filter (where m.status = 'failed'),
    'left', case when s.broadcast_id is null then s.how_many else least(s.how_many - count(m.sent_at), count(*) filter (where m.status = 'waiting')) end)
    into r from public.wa_messages m where m.broadcast_id = s.broadcast_id;
  return r;
end $function$;

-- Line everyone up, once, even if this runs twice
create or replace function public.wa_schedule_start(p_id uuid) returns uuid language plpgsql security definer set search_path to '' as $function$
declare s public.wa_schedule;
begin
  select * into s from public.wa_schedule where id = p_id and status = 'sending' for update;
  if s.id is null then return null; end if;
  if s.broadcast_id is null then
    s.broadcast_id := public.wa_broadcast_create(s.template_id, s.list, s.created_by);
    update public.wa_schedule set broadcast_id = s.broadcast_id where id = p_id;
  end if;
  return s.broadcast_id;
end $function$;

-- 'sending' means there's more to do next minute. One you stopped in HQ stays stopped.
create or replace function public.wa_schedule_end(p_id uuid, p_status text, p_note text) returns void language sql security definer set search_path to '' as $function$
  update public.wa_schedule set status = p_status, note = left(p_note, 300), busy_until = null where id = p_id and status = 'sending'
$function$;

revoke all on function public.wa_schedule_due(), public.wa_schedule_start(uuid), public.wa_schedule_end(uuid, text, text) from public, anon, authenticated;
grant execute on function public.wa_schedule_due(), public.wa_schedule_start(uuid), public.wa_schedule_end(uuid, text, text) to service_role;
revoke all on function public.admin_whatsapp(), public.admin_wa_save(uuid, jsonb), public.admin_wa_delete_draft(uuid), public.admin_wa_schedule(uuid, uuid, text, int, timestamptz), public.admin_wa_unschedule(uuid) from public, anon;
grant execute on function public.admin_whatsapp(), public.admin_wa_save(uuid, jsonb), public.admin_wa_delete_draft(uuid), public.admin_wa_schedule(uuid, uuid, text, int, timestamptz), public.admin_wa_unschedule(uuid) to authenticated;

-- Looks every minute, and only calls the function when something is due
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('jovita-whatsapp-tick', '* * * * *',
      $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/whatsapp?forceFunctionRegion=eu-west-2', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{"action": "tick"}'::jsonb)
         where exists (select 1 from public.wa_schedule where status in ('scheduled', 'sending') and send_at <= now())$c$);
  end if;
end $$;

select 'Update 56 done' as result;
