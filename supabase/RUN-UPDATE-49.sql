-- Jovita update 49: a paid plan always switches on, even if Bachs' webhook never arrives.
--
-- Every 5 minutes, bachs-checkout {"action":"sweep"} asks Bachs about every open checkout from the last 2 days. Any that
-- Bachs says were paid are applied with billing_apply_payment (each payment once): plan on, payment in HQ › Payments,
-- receipt to the owner, a note to hello@getjovita.com. The app also asks straight after paying and when the Plan page opens.
-- Why: on 18 Dec a Studio payment went through at Bachs but no webhook ever reached Jovita.
-- Safe to run more than once.

create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'jovita-bachs-sweep';
select cron.schedule('jovita-bachs-sweep', '*/5 * * * *',
  $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/bachs-checkout?forceFunctionRegion=eu-west-2', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{"action": "sweep"}'::jsonb)$c$);
