-- Jovita update 48: Event Drop keeps its privacy promises on its own.
--
-- 1. Consent record: each guest who agrees to the selfie now also has the version of the consent wording they saw
--    (event_guests.consent_version, e.g. "selfie-2026-12-18"), next to the time (consent_at) and the event (drop_id).
--    The wording for each version is kept in the app's code (src/pages/EventGuest.jsx) and docs/EVENT-DROP.md.
-- 2. The clean-up job: every minute, the event-drop function sends links that are due and deletes selfie face data
--    the moment a link is sent, and always within 24 hours (this was "Part 7 (optional)" of update 40, never switched
--    on, so until now it only ran while someone had a drop page open).
--
-- Order: run this, then deploy the event-drop function (it passes the consent version). Safe to run more than once.
-- The old event-drop function keeps working with this (the new argument is optional).

alter table public.event_guests add column if not exists consent_version text;

drop function if exists public.event_drop_join(uuid, text, text, text, text, text, boolean);
create or replace function public.event_drop_join(p_token uuid, p_first text, p_email text, p_whatsapp text, p_channel text, p_route text, p_consent boolean, p_consent_version text default null)
 returns table(guest_id uuid, view_token uuid, code text)
 language plpgsql security definer set search_path to '' as $function$
#variable_conflict use_column
declare d public.event_drops; n integer; g public.event_guests; ch text;
begin
  ch := case when p_channel = 'whatsapp' then 'whatsapp' else 'email' end;
  if ch = 'email' and coalesce(btrim(p_email), '') = '' then raise exception 'email needed'; end if;
  if ch = 'whatsapp' and coalesce(btrim(p_whatsapp), '') = '' then raise exception 'whatsapp needed'; end if;
  select * into d from public.event_drops where token = p_token for update;
  if d.id is null then raise exception 'event not found'; end if;
  if d.status <> 'live' then raise exception 'event closed'; end if;
  if not public.event_drop_usable(d.id) then raise exception 'event closed'; end if;
  if (select count(*) from public.event_guests where drop_id = d.id) >= 3000 then raise exception 'event full'; end if;
  n := d.next_code;
  update public.event_drops set next_code = next_code + 1 where id = d.id;
  insert into public.event_guests (drop_id, studio_id, first_name, email, whatsapp, channel, route, code, consent_at, consent_version)
  values (d.id, d.studio_id, left(btrim(p_first), 60),
          case when ch = 'email' then lower(btrim(p_email)) end,
          case when ch = 'whatsapp' then left(btrim(p_whatsapp), 30) end,
          ch,
          case when p_route = 'code' then 'code' else 'selfie' end,
          d.code_prefix || '-' || lpad(n::text, 3, '0'),
          case when p_consent then now() end,
          case when p_consent then left(nullif(btrim(coalesce(p_consent_version, '')), ''), 40) end)
  returning * into g;
  return query select g.id, g.view_token, g.code;
end $function$;
revoke all on function public.event_drop_join(uuid, text, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.event_drop_join(uuid, text, text, text, text, text, boolean, text) to service_role;

create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'jovita-event-drop-tick';
select cron.schedule('jovita-event-drop-tick', '* * * * *',
  $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/event-drop?forceFunctionRegion=eu-west-2', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{"action": "tick"}'::jsonb)$c$);
