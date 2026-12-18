-- Jovita update 47: Pro gets 100 GB of gallery storage (was 600 GB), and Google Calendar syncs every 15 minutes.
--
-- 1. Storage: Free 500 MB, Pro 100 GB, Studio 1 TB (a Studio trial counts as Pro). Extra storage bought on top still
--    adds to it. Nothing is deleted: a studio already over 100 GB keeps everything, it just can't upload more until
--    it's under the limit or moves to Studio. (On 18 Dec no Pro studio used more than a few GB.)
-- 2. Google Calendar: pg_cron calls the google-calendar function every 15 minutes, so bookings and busy times stay in
--    step even when nobody has Jovita open. Deploy the new google-calendar function before running this.
--
-- Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

create or replace function public.storage_quota()
 returns jsonb language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'used', coalesce((select sum(bytes) from public.gallery_photos where studio_id = s.id), 0),
    'limit', case when s.plan = 'studio' and s.plan_status <> 'trialing' then 1024::bigint * 1024 * 1024 * 1024
                  when s.plan in ('pro', 'studio') then 100::bigint * 1024 * 1024 * 1024
                  else 500::bigint * 1024 * 1024 end
             + case when s.plan <> 'free' and s.plan_status <> 'trialing' then public.addon_bytes(s.id) else 0 end,
    'extra', public.addon_bytes(s.id),
    'plan', coalesce(s.plan, 'free'))
  from public.studios s where s.id = public.my_studio_id()
$function$;

create or replace function public.storage_quota_for(p_studio uuid)
 returns jsonb language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'used', coalesce((select sum(bytes) from public.gallery_photos where studio_id = s.id), 0),
    'limit', case when s.plan = 'studio' and s.plan_status <> 'trialing' then 1024::bigint * 1024 * 1024 * 1024
                  when s.plan in ('pro', 'studio') then 100::bigint * 1024 * 1024 * 1024
                  else 500::bigint * 1024 * 1024 end
             + case when s.plan <> 'free' and s.plan_status <> 'trialing' then public.addon_bytes(s.id) else 0 end,
    'plan', coalesce(s.plan, 'free'))
  from public.studios s where s.id = p_studio
$function$;

create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'jovita-google-calendar-sync';
select cron.schedule('jovita-google-calendar-sync', '*/15 * * * *',
  $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/google-calendar?forceFunctionRegion=eu-west-2', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{"action": "cron"}'::jsonb)$c$);
