-- Jovita update 57: WhatsApp messages in French, and HQ › Emails gets saved drafts and scheduling.
--
-- A scheduled email lines people up only when its time comes, so anyone who unsubscribed by then is left out. HQ sends at
-- most 80 newsletter emails in any 24 hours (Resend's free plan allows 100, and Jovita's own emails need the rest), so a
-- longer list carries on the next day. Nothing here sends an email by itself. Run updates 53 and 56 first. Safe to run more than once.

alter table public.wa_templates add column if not exists language text not null default 'en' check (language in ('en', 'fr'));
create or replace function public.admin_wa_save(p_id uuid, p_message jsonb) returns uuid language plpgsql security definer set search_path to '' as $function$
declare k uuid; n text := left(btrim(coalesce(p_message->>'name', '')), 80);
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if n = '' then raise exception 'Give the message a name. Only you see it.'; end if;
  if p_id is null then
    insert into public.wa_templates (name, body, image, button_text, button_url, offer_code, language, status)
    values (n, left(coalesce(p_message->>'body', ''), 4000), coalesce(p_message->>'image', ''), left(coalesce(p_message->>'button_text', ''), 40), left(coalesce(p_message->>'button_url', ''), 500), left(coalesce(p_message->>'offer_code', ''), 40), case when p_message->>'language' = 'fr' then 'fr' else 'en' end, 'DRAFT') returning id into k;
  else
    update public.wa_templates t set name = n, body = left(coalesce(p_message->>'body', ''), 4000), image = coalesce(p_message->>'image', ''),
      button_text = left(coalesce(p_message->>'button_text', ''), 40), button_url = left(coalesce(p_message->>'button_url', ''), 500),
      offer_code = left(coalesce(p_message->>'offer_code', ''), 40), language = case when p_message->>'language' = 'fr' then 'fr' else 'en' end, status = 'DRAFT', reason = '', meta_name = null, meta_id = null, updated_at = now()
    where t.id = p_id and t.status in ('DRAFT', 'REJECTED') returning t.id into k;
    if k is null then raise exception 'Meta already has this message, so it can''t change. Copy it to a new one.'; end if;
  end if;
  return k;
end $function$;

create table if not exists public.newsletter_drafts (
  id uuid primary key default gen_random_uuid(), subject text not null default '', preview text not null default '', body text not null default '',
  design text not null default 'news', audience text not null default 'all', button_text text not null default '', button_url text not null default '',
  status text not null default 'draft' check (status in ('draft','scheduled','sending','failed','done')), send_at timestamptz, next_at timestamptz,
  note text not null default '', newsletter_id uuid references public.newsletters(id) on delete set null, busy_until timestamptz,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.newsletter_drafts enable row level security;
drop policy if exists "admins read" on public.newsletter_drafts;
create policy "admins read" on public.newsletter_drafts for select to authenticated using ((select public.is_admin()));
revoke all on public.newsletter_drafts from anon, authenticated;
grant select on public.newsletter_drafts to authenticated;
grant all on public.newsletter_drafts to service_role;

create or replace function public.admin_email_drafts() returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_agg(row_to_json(x) order by x.send_at nulls last, x.updated_at desc) from (
    select d.id, d.subject, d.preview, d.body, d.design, d.audience, d.button_text, d.button_url, d.status, d.send_at, d.next_at, d.note, d.newsletter_id, d.updated_at,
      (select count(*) from public.newsletter_audience(d.audience)) people,
      (select count(p.sent_at) from public.newsletter_people p where p.newsletter_id = d.newsletter_id) sent
    from public.newsletter_drafts d where d.status <> 'done') x), '[]'::jsonb);
end $function$;

create or replace function public.admin_email_save(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path to '' as $function$
declare k uuid;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if btrim(coalesce(p->>'subject', '')) = '' then raise exception 'Add a subject.'; end if;
  if length(coalesce(p->>'body', '')) > 20000 then raise exception 'The message is too long.'; end if;
  if p_id is null then
    insert into public.newsletter_drafts (subject, preview, body, design, audience, button_text, button_url, created_by)
    values (left(p->>'subject', 200), left(coalesce(p->>'preview', ''), 300), coalesce(p->>'body', ''), coalesce(p->>'design', 'news'), coalesce(p->>'audience', 'all'),
      left(coalesce(p->>'button_text', ''), 60), left(coalesce(p->>'button_url', ''), 500), (select auth.uid())) returning id into k;
  else
    update public.newsletter_drafts d set subject = left(p->>'subject', 200), preview = left(coalesce(p->>'preview', ''), 300), body = coalesce(p->>'body', ''),
      design = coalesce(p->>'design', 'news'), audience = coalesce(p->>'audience', 'all'), button_text = left(coalesce(p->>'button_text', ''), 60),
      button_url = left(coalesce(p->>'button_url', ''), 500), updated_at = now()
    where d.id = p_id and d.status = 'draft' returning d.id into k;
    if k is null then raise exception 'This email is scheduled or already sent, so it can''t change.'; end if;
  end if;
  return k;
end $function$;

create or replace function public.admin_email_delete(p_id uuid) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  delete from public.newsletter_drafts where id = p_id and status = 'draft';
  if not found then raise exception 'Only drafts can be deleted.'; end if;
end $function$;

-- Schedule a draft, or change the time of one that hasn't started
create or replace function public.admin_email_schedule(p_id uuid, p_at timestamptz) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if p_at is null or p_at < now() + interval '1 minute' then raise exception 'Choose a time that hasn''t passed yet.'; end if;
  if p_at > now() + interval '1 year' then raise exception 'Choose a time within the next year.'; end if;
  if exists (select 1 from public.newsletter_drafts d where d.id = p_id and not exists (select 1 from public.newsletter_audience(d.audience))) then raise exception 'There''s nobody on that list yet.'; end if;
  update public.newsletter_drafts set status = 'scheduled', send_at = p_at, next_at = p_at, note = '', busy_until = null
   where id = p_id and newsletter_id is null and status in ('draft', 'scheduled', 'failed');
  if not found then raise exception 'It has already started sending, so the time can''t change.'; end if;
end $function$;

-- Not started: back to your drafts. Already sending: stop, and the rest wait under Sent.
create or replace function public.admin_email_unschedule(p_id uuid) returns void language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  update public.newsletter_drafts set status = case when newsletter_id is null and status <> 'sending' then 'draft' else 'done' end, send_at = null, next_at = null, note = '', busy_until = null
   where id = p_id and status in ('scheduled', 'sending', 'failed');
end $function$;

-- For the newsletter function only ------------------------------------------------------------------------------------
create or replace function public.newsletter_due() returns jsonb language plpgsql security definer set search_path to '' as $function$
declare d public.newsletter_drafts;
begin
  -- More than 2 hours late (an outage, say): ask for a new time instead of emailing people at an odd hour
  update public.newsletter_drafts w set status = 'failed', note = 'HQ couldn''t send it at the time you chose. Nobody got it. Choose a new time.'
   where w.status in ('scheduled', 'sending') and w.newsletter_id is null and w.next_at < now() - interval '2 hours' and coalesce(w.busy_until, now()) <= now();
  update public.newsletter_drafts w set status = 'sending', busy_until = now() + interval '3 minutes'
   where w.id = (select x.id from public.newsletter_drafts x where x.status in ('scheduled', 'sending') and x.next_at <= now() and coalesce(x.busy_until, now()) <= now()
                 order by x.next_at limit 1 for update skip locked) returning * into d;
  if d.id is null then return null; end if;
  return jsonb_build_object('id', d.id, 'newsletter_id', d.newsletter_id, 'subject', d.subject, 'preview', d.preview, 'body', d.body, 'design', d.design, 'audience', d.audience,
    'button_text', d.button_text, 'button_url', d.button_url,
    'room', greatest(80 - (select count(*) from public.newsletter_people p where p.sent_at > now() - interval '24 hours'), 0),
    'sent', (select count(p.sent_at) from public.newsletter_people p where p.newsletter_id = d.newsletter_id),
    'bad', (select count(*) from public.newsletter_people p where p.newsletter_id = d.newsletter_id and p.status in ('bounced', 'failed', 'complained')));
end $function$;

-- Line everyone up, once, even if this runs twice
create or replace function public.newsletter_start(p_id uuid) returns uuid language plpgsql security definer set search_path to '' as $function$
declare d public.newsletter_drafts;
begin
  select * into d from public.newsletter_drafts where id = p_id and status = 'sending' for update;
  if d.id is null then return null; end if;
  if d.newsletter_id is null then
    d.newsletter_id := public.newsletter_create(jsonb_build_object('subject', d.subject, 'preview', d.preview, 'body', d.body, 'design', d.design, 'audience', d.audience, 'button_text', d.button_text, 'button_url', d.button_url), d.created_by);
    update public.newsletter_drafts set newsletter_id = d.newsletter_id where id = p_id;
  end if;
  return d.newsletter_id;
end $function$;

-- After a batch: finished, or when to carry on. Ten minutes after the first 20 (so bounces show up), then every minute,
-- or a day later once 80 have gone out.
create or replace function public.newsletter_next(p_id uuid, p_problem text default '') returns void language plpgsql security definer set search_path to '' as $function$
declare d public.newsletter_drafts; used int; last timestamptz; n int;
begin
  select * into d from public.newsletter_drafts where id = p_id and status = 'sending' for update;
  if d.id is null then return; end if;
  select count(*), max(p.sent_at) into used, last from public.newsletter_people p where p.sent_at > now() - interval '24 hours';
  select count(p.sent_at) into n from public.newsletter_people p where p.newsletter_id = d.newsletter_id;
  update public.newsletter_drafts w set busy_until = null, note = left(p_problem, 300),
    status = case when p_problem <> '' then 'failed'
                  when d.newsletter_id is not null and not exists (select 1 from public.newsletter_people p where p.newsletter_id = d.newsletter_id and p.status = 'waiting') then 'done' else 'sending' end,
    next_at = case when used >= 80 then last + interval '24 hours 2 minutes' when n <= 20 then now() + interval '10 minutes' else now() + interval '1 minute' end
  where w.id = p_id;
end $function$;

revoke all on function public.newsletter_due(), public.newsletter_start(uuid), public.newsletter_next(uuid, text) from public, anon, authenticated;
grant execute on function public.newsletter_due(), public.newsletter_start(uuid), public.newsletter_next(uuid, text) to service_role;
revoke all on function public.admin_wa_save(uuid, jsonb), public.admin_email_drafts(), public.admin_email_save(uuid, jsonb), public.admin_email_delete(uuid), public.admin_email_schedule(uuid, timestamptz), public.admin_email_unschedule(uuid) from public, anon;
grant execute on function public.admin_wa_save(uuid, jsonb), public.admin_email_drafts(), public.admin_email_save(uuid, jsonb), public.admin_email_delete(uuid), public.admin_email_schedule(uuid, timestamptz), public.admin_email_unschedule(uuid) to authenticated;

-- Looks every minute, and only calls the function when an email is due
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('jovita-newsletter-tick', '* * * * *',
      $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/newsletter?forceFunctionRegion=eu-west-2', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{"action": "tick"}'::jsonb)
         where exists (select 1 from public.newsletter_drafts where status in ('scheduled', 'sending') and next_at <= now())$c$);
  end if;
end $$;

select 'Update 57 done' as result;
