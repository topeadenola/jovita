-- Jovita update 43: Shoot checklist.
--
-- 1. Each studio has its own checklist template (studios.shoot_checklist), edited from the "Shoot checklist" card on the
--    dashboard. Every studio, new or existing, starts with the defaults below and can change them.
-- 2. Every booked project gets its own copy of the template (shoot_checklists, one row per project), made by a trigger when
--    the project is created as booked or moves to booked/shooting. Ticks and extra items on a shoot never change the template.
--    Upcoming projects made before this update can add theirs with one click (the card on the dashboard, or the project).
-- 3. Jo's reminders: the shoot-checklist-reminders function (run every hour by pg_cron, Part 4) emails the photographer the
--    unticked items at 6 pm the day before a shoot, and once more at 7 am on the day if any are still open.
--    studios.checklist_reminders switches both (and the dashboard banner) off. studios.checklist_tz is the studio's time
--    zone, saved by the app from the photographer's laptop or phone.
--
-- Row-level security: each photographer only sees and changes their own studio's checklists.
--
-- How to run: deploy the shoot-checklist-reminders function FIRST, then paste this whole file into
-- Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

-- ---------------------------------------------------------------- Part 1: the template, on the studio
alter table public.studios add column if not exists shoot_checklist jsonb not null default '[
  {"id": "batteries", "text": "Batteries charged"},
  {"id": "cards", "text": "Memory cards formatted"},
  {"id": "lenses", "text": "Lenses cleaned"},
  {"id": "flash", "text": "Flashes and triggers packed"},
  {"id": "callsheet", "text": "Call sheet checked"},
  {"id": "confirm", "text": "Client contact and location confirmed"},
  {"id": "backup", "text": "Backup gear packed"}
]'::jsonb;
alter table public.studios add column if not exists checklist_reminders boolean not null default true;
alter table public.studios add column if not exists checklist_tz text not null default 'Africa/Lagos';

-- Keep the template a sensible size (it is the photographer's own data, but it ends up in emails)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'studios_shoot_checklist_ok') then
    alter table public.studios add constraint studios_shoot_checklist_ok
      check (jsonb_typeof(shoot_checklist) = 'array' and jsonb_array_length(shoot_checklist) <= 60);
  end if;
end $$;

-- ---------------------------------------------------------------- Part 2: one checklist per shoot
create table if not exists public.shoot_checklists (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  project_id uuid not null unique references public.projects(id) on delete cascade,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 80), -- [{ id, text, done }]
  eve_sent_for date,      -- the shoot date Jo's day-before email went out for (a new date sends again)
  morning_sent_for date,  -- the same, for the morning-of nudge
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shoot_checklists_studio on public.shoot_checklists (studio_id);

alter table public.shoot_checklists enable row level security;
drop policy if exists "studio rows" on public.shoot_checklists;
create policy "studio rows" on public.shoot_checklists for all
  using (studio_id = (select public.my_studio_id()))
  with check (studio_id = (select public.my_studio_id())
    and exists (select 1 from public.projects p where p.id = project_id and p.studio_id = (select public.my_studio_id())));
grant select, insert, update, delete on public.shoot_checklists to authenticated;

-- The app can't move the reminder markers (only the reminder function, with the service key, does that)
create or replace function public.shoot_checklist_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select auth.uid()) is not null then
    if tg_op = 'INSERT' then
      new.eve_sent_for := null; new.morning_sent_for := null;
    else
      new.eve_sent_for := old.eve_sent_for; new.morning_sent_for := old.morning_sent_for;
      new.studio_id := old.studio_id; new.project_id := old.project_id;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists shoot_checklist_guard on public.shoot_checklists;
create trigger shoot_checklist_guard before insert or update on public.shoot_checklists
  for each row execute function public.shoot_checklist_guard();

-- ---------------------------------------------------------------- Part 3: a copy of the template for every booked project
-- Runs when a project is created as booked/shooting, or moves there from inquiry. Never overwrites an existing checklist.
create or replace function public.shoot_checklist_for_project()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.stage in ('booked', 'shooting') and (tg_op = 'INSERT' or old.stage is distinct from new.stage) then
    insert into public.shoot_checklists (studio_id, project_id, items)
    select new.studio_id, new.id,
           coalesce((select jsonb_agg(t.item || jsonb_build_object('done', false) order by t.n)
                     from jsonb_array_elements(s.shoot_checklist) with ordinality as t(item, n)), '[]'::jsonb)
    from public.studios s where s.id = new.studio_id
    on conflict (project_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.shoot_checklist_for_project() from public, anon, authenticated;
drop trigger if exists shoot_checklist_for_project on public.projects;
create trigger shoot_checklist_for_project after insert or update of stage on public.projects
  for each row execute function public.shoot_checklist_for_project();

-- ---------------------------------------------------------------- Part 4: Jo's reminders, every hour
-- The function itself decides who is due (6 pm the day before, 7 am on the day, in each studio's time zone) and sends each
-- reminder once per shoot date, so running it every hour is safe.
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'jovita-shoot-checklist-reminders';
select cron.schedule('jovita-shoot-checklist-reminders', '5 * * * *',
  $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/shoot-checklist-reminders', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{}'::jsonb)$c$);
