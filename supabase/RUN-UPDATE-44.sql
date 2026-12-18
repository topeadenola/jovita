-- Jovita update 44: Shoot checklists get a title, can stand on their own, and can be attached to a project.
--
-- - shoot_checklists.title: "TOE Event", "Ade & Bisi wedding"… Existing checklists take their project's title.
-- - project_id is now optional: a checklist can be made on its own (with its own shoot_date for Jo's reminders), then
--   attached to a project later, moved to another one, or detached. A project can have more than one checklist.
-- - When a project is booked, it still gets a copy of the template automatically (titled like the project), unless it
--   already has a checklist attached.
-- Row-level security is unchanged in spirit: each photographer only sees their own checklists, and can only attach them to
-- their own projects.
--
-- Needs update 43 first. Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

alter table public.shoot_checklists add column if not exists title text not null default '';
alter table public.shoot_checklists add column if not exists shoot_date date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'shoot_checklists_title_ok') then
    alter table public.shoot_checklists add constraint shoot_checklists_title_ok check (char_length(title) <= 120);
  end if;
end $$;
alter table public.shoot_checklists alter column project_id drop not null;
alter table public.shoot_checklists drop constraint if exists shoot_checklists_project_id_key;
create index if not exists shoot_checklists_project on public.shoot_checklists (project_id);

-- Existing checklists: named after their project
update public.shoot_checklists c set title = left(p.title, 120)
from public.projects p where c.project_id = p.id and c.title = '';

-- Attach only to your own projects (or to none)
drop policy if exists "studio rows" on public.shoot_checklists;
create policy "studio rows" on public.shoot_checklists for all
  using (studio_id = (select public.my_studio_id()))
  with check (studio_id = (select public.my_studio_id())
    and (project_id is null or exists (select 1 from public.projects p where p.id = project_id and p.studio_id = (select public.my_studio_id()))));

-- The app may now move a checklist between projects; it still can't move the reminder markers or the studio
create or replace function public.shoot_checklist_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select auth.uid()) is not null then
    if tg_op = 'INSERT' then
      new.eve_sent_for := null; new.morning_sent_for := null;
    else
      new.studio_id := old.studio_id;
      -- A new shoot day (moved project or date) means Jo reminds again; otherwise the markers stay as they were
      if new.project_id is not distinct from old.project_id and new.shoot_date is not distinct from old.shoot_date then
        new.eve_sent_for := old.eve_sent_for; new.morning_sent_for := old.morning_sent_for;
      else
        new.eve_sent_for := null; new.morning_sent_for := null;
      end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- A booked project gets a copy of the template, titled like the project, unless it already has a checklist
create or replace function public.shoot_checklist_for_project()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.stage in ('booked', 'shooting') and (tg_op = 'INSERT' or old.stage is distinct from new.stage)
     and not exists (select 1 from public.shoot_checklists c where c.project_id = new.id) then
    insert into public.shoot_checklists (studio_id, project_id, title, items)
    select new.studio_id, new.id, left(new.title, 120),
           coalesce((select jsonb_agg(t.item || jsonb_build_object('done', false) order by t.n)
                     from jsonb_array_elements(s.shoot_checklist) with ordinality as t(item, n)), '[]'::jsonb)
    from public.studios s where s.id = new.studio_id;
  end if;
  return new;
end $$;
revoke all on function public.shoot_checklist_for_project() from public, anon, authenticated;
