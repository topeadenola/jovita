-- Jovita update 40: Event Drop.
-- Guests at an event scan a QR code, agree, take a selfie (or get a guest code), and are emailed a link to their own photos.
-- Editors drop finished photos on the event's drop page; face matching (AWS Rekognition) or the guest code links each photo to its guests.
-- Selfie images are never stored. Only Rekognition's face data is kept, and it is deleted once the guest's link is sent
-- (or 24 hours after they signed up, whichever comes first).
-- Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

-- Part 1: events
create table if not exists public.event_drops (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  title text not null check (char_length(title) between 1 and 140),
  event_date date,
  location text not null default '',
  status text not null default 'live' check (status in ('live', 'closed')),
  token uuid not null unique default gen_random_uuid(),           -- the guest link in the QR code
  code_prefix text not null default 'JV' check (code_prefix ~ '^[A-Z]{2,4}$'),
  next_code integer not null default 1,
  settings jsonb not null default '{}'::jsonb,                   -- send_after_minutes, match_threshold, days_open
  gallery_id uuid references public.galleries(id) on delete set null,
  expires_on date,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists event_drops_studio_idx on public.event_drops (studio_id);

-- Part 2: guests who signed up at the event
create table if not exists public.event_guests (
  id uuid primary key default gen_random_uuid(),
  drop_id uuid not null references public.event_drops(id) on delete cascade,
  studio_id uuid not null references public.studios(id) on delete cascade,
  first_name text not null check (char_length(first_name) between 1 and 60),
  email text check (email is null or char_length(email) <= 200),
  whatsapp text check (whatsapp is null or char_length(whatsapp) <= 30),
  channel text not null default 'email' check (channel in ('email', 'whatsapp')),
  route text not null default 'selfie' check (route in ('selfie', 'code')),
  code text not null,
  consent_at timestamptz,
  face_id text,                         -- Rekognition face id while the selfie's face data exists
  selfie_at timestamptz,
  selfie_tries integer not null default 0,  -- each try costs an AWS call, so it's capped
  selfie_deleted_at timestamptz,
  view_token uuid not null unique default gen_random_uuid(),     -- the guest's own photos link
  sent_at timestamptz,
  sent_count integer not null default 0,
  send_error text,
  created_at timestamptz not null default now(),
  unique (drop_id, code)
);
create index if not exists event_guests_drop_idx on public.event_guests (drop_id);
alter table public.event_guests add column if not exists selfie_tries integer not null default 0;

-- Part 3: photos editors dropped (files live in R2 under <studio_id>/events/<drop_id>/...)
create table if not exists public.event_photos (
  id uuid primary key default gen_random_uuid(),
  drop_id uuid not null references public.event_drops(id) on delete cascade,
  studio_id uuid not null references public.studios(id) on delete cascade,
  path text not null,
  name text not null default '',
  bytes bigint not null default 0,
  width integer,
  height integer,
  has_thumb boolean not null default false,
  uploaded_by text not null default '',     -- which laptop dropped it, e.g. "Laptop A"
  match_state text not null default 'pending' check (match_state in ('pending', 'done', 'failed')),
  note text not null default '',            -- why it needs a hand match
  created_at timestamptz not null default now()
);
create index if not exists event_photos_drop_idx on public.event_photos (drop_id, created_at desc);
-- Photo checks from face detection: 'blurry', 'eyes_closed'. Editors can clear them ("Looks fine").
alter table public.event_photos add column if not exists flags text[] not null default '{}';

-- Part 4: which guests are in which photo (group shots go to everyone in them)
create table if not exists public.event_photo_guests (
  photo_id uuid not null references public.event_photos(id) on delete cascade,
  guest_id uuid not null references public.event_guests(id) on delete cascade,
  drop_id uuid not null references public.event_drops(id) on delete cascade,
  studio_id uuid not null references public.studios(id) on delete cascade,
  how text not null default 'hand' check (how in ('face', 'code', 'hand')),
  similarity numeric,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (photo_id, guest_id)
);
create index if not exists event_photo_guests_guest_idx on public.event_photo_guests (guest_id);
create index if not exists event_photo_guests_drop_idx on public.event_photo_guests (drop_id);

-- Part 5: each studio only ever sees its own events
do $$ declare t text; begin
  foreach t in array array['event_drops', 'event_guests', 'event_photos', 'event_photo_guests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "studio rows" on public.%I', t);
    execute format('create policy "studio rows" on public.%I for all to authenticated using (studio_id = (select public.my_studio_id())) with check (studio_id = (select public.my_studio_id()))', t);
  end loop;
end $$;

-- Part 5b: Event Drop is part of the Studio plan (Jovita admins can always use it, for testing)
-- New events: Studio plan only. A studio that moves off Studio keeps each event it already made until that event ends:
-- the end of the day after its date, or 3 days after it was made if it has no date. Guests' photo links keep working until they expire.
-- Invited editors can use the drop page of the one event they were invited to, whatever their own plan.
create or replace function public.event_drop_studio_ok(p_studio uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.studios s where s.id = p_studio
    and (s.plan = 'studio' or exists (select 1 from public.admins a where a.user_id = s.owner_id)))
$$;
create or replace function public.event_drop_usable(p_drop uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.event_drops d where d.id = p_drop
    and (public.event_drop_studio_ok(d.studio_id) or now() < coalesce((d.event_date + 2)::timestamptz, d.created_at + interval '3 days')))
$$;


-- Part 6: a guest signs up, with an email address or a WhatsApp number (called only by the event-drop function, never straight from a browser)
drop function if exists public.event_drop_join(uuid, text, text, text, boolean);
create or replace function public.event_drop_join(p_token uuid, p_first text, p_email text, p_whatsapp text, p_channel text, p_route text, p_consent boolean)
returns table (guest_id uuid, view_token uuid, code text) language plpgsql security definer set search_path to '' as $$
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
  insert into public.event_guests (drop_id, studio_id, first_name, email, whatsapp, channel, route, code, consent_at)
  values (d.id, d.studio_id, left(btrim(p_first), 60),
          case when ch = 'email' then lower(btrim(p_email)) end,
          case when ch = 'whatsapp' then left(btrim(p_whatsapp), 30) end,
          ch,
          case when p_route = 'code' then 'code' else 'selfie' end,
          d.code_prefix || '-' || lpad(n::text, 3, '0'),
          case when p_consent then now() end)
  returning * into g;
  return query select g.id, g.view_token, g.code;
end $$;
revoke all on function public.event_drop_join(uuid, text, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.event_drop_join(uuid, text, text, text, text, text, boolean) to service_role;

-- Part 8: editor invites and plan rules (see Part 5b)
alter table public.event_drops add column if not exists editor_token uuid not null default gen_random_uuid();
create unique index if not exists event_drops_editor_token_idx on public.event_drops (editor_token);
create table if not exists public.event_editors (
  drop_id uuid not null references public.event_drops(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default '',            -- the editor's studio name, so the owner can tell editors apart
  created_at timestamptz not null default now(),
  primary key (drop_id, user_id)
);
create index if not exists event_editors_user_idx on public.event_editors (user_id);
create or replace function public.event_drop_is_editor(p_drop uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.event_editors e where e.drop_id = p_drop and e.user_id = (select auth.uid()))
$$;
revoke all on function public.event_drop_studio_ok(uuid) from public, anon;
revoke all on function public.event_drop_usable(uuid) from public, anon;
revoke all on function public.event_drop_is_editor(uuid) from public, anon;
grant execute on function public.event_drop_studio_ok(uuid) to authenticated, service_role;
grant execute on function public.event_drop_usable(uuid) to authenticated, service_role;
grant execute on function public.event_drop_is_editor(uuid) to authenticated, service_role;

-- Events: the owner reads, changes and deletes their own; only Studio (or an admin) can make new ones; editors can read theirs
drop policy if exists "studio rows" on public.event_drops;
drop policy if exists "owner rows" on public.event_drops;
drop policy if exists "owner creates on studio" on public.event_drops;
drop policy if exists "owner changes" on public.event_drops;
drop policy if exists "owner deletes" on public.event_drops;
drop policy if exists "editor reads" on public.event_drops;
create policy "owner rows" on public.event_drops for select to authenticated using (studio_id = (select public.my_studio_id()));
create policy "owner creates on studio" on public.event_drops for insert to authenticated
  with check (studio_id = (select public.my_studio_id()) and public.event_drop_studio_ok(studio_id));
create policy "owner changes" on public.event_drops for update to authenticated using (studio_id = (select public.my_studio_id())) with check (studio_id = (select public.my_studio_id()));
create policy "owner deletes" on public.event_drops for delete to authenticated using (studio_id = (select public.my_studio_id()));
create policy "editor reads" on public.event_drops for select to authenticated using (public.event_drop_is_editor(id));

-- Off Studio, an event's date can't be moved and sign-ups can't be reopened (so an old event can't become a new one)
-- Runs as the caller (not security definer), so current_user tells the app ('authenticated') from the server ('service_role')
create or replace function public.event_drops_plan_guard() returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user in ('authenticated', 'anon') and not public.event_drop_studio_ok(new.studio_id)
     and (new.event_date is distinct from old.event_date or (new.status = 'live' and old.status <> 'live')) then
    raise exception 'Event Drop is part of the Studio plan';
  end if;
  return new;
end $$;
drop trigger if exists event_drops_plan_guard on public.event_drops;
create trigger event_drops_plan_guard before update on public.event_drops for each row execute function public.event_drops_plan_guard();

-- Editors: read the event's guests, photos and matches; add photos and matches while the event can be used
drop policy if exists "editor reads" on public.event_guests;
create policy "editor reads" on public.event_guests for select to authenticated using (public.event_drop_is_editor(drop_id));
drop policy if exists "editor reads" on public.event_photos;
drop policy if exists "editor adds" on public.event_photos;
drop policy if exists "editor changes" on public.event_photos;
create policy "editor reads" on public.event_photos for select to authenticated using (public.event_drop_is_editor(drop_id));
create policy "editor adds" on public.event_photos for insert to authenticated
  with check (public.event_drop_is_editor(drop_id) and studio_id = (select d.studio_id from public.event_drops d where d.id = drop_id));
create policy "editor changes" on public.event_photos for update to authenticated using (public.event_drop_is_editor(drop_id)) with check (public.event_drop_is_editor(drop_id));
drop policy if exists "editor reads" on public.event_photo_guests;
drop policy if exists "editor adds" on public.event_photo_guests;
drop policy if exists "editor removes" on public.event_photo_guests;
create policy "editor reads" on public.event_photo_guests for select to authenticated using (public.event_drop_is_editor(drop_id));
create policy "editor adds" on public.event_photo_guests for insert to authenticated
  with check (public.event_drop_is_editor(drop_id) and studio_id = (select d.studio_id from public.event_drops d where d.id = drop_id));
create policy "editor removes" on public.event_photo_guests for delete to authenticated using (public.event_drop_is_editor(drop_id));
-- Nobody (owner or editor) adds photos or matches once the event can't be used any more
drop policy if exists "event usable" on public.event_photos;
drop policy if exists "event usable" on public.event_photo_guests;
create policy "event usable" on public.event_photos as restrictive for insert to authenticated with check (public.event_drop_usable(drop_id));
create policy "event usable" on public.event_photo_guests as restrictive for insert to authenticated with check (public.event_drop_usable(drop_id));

alter table public.event_editors enable row level security;
drop policy if exists "owner or self reads" on public.event_editors;
drop policy if exists "owner removes" on public.event_editors;
create policy "owner or self reads" on public.event_editors for select to authenticated
  using (user_id = (select auth.uid()) or drop_id in (select id from public.event_drops where studio_id = (select public.my_studio_id())));
create policy "owner removes" on public.event_editors for delete to authenticated
  using (drop_id in (select id from public.event_drops where studio_id = (select public.my_studio_id())));
-- Editors are added only by the event-drop function, when they open the owner's invite link

-- Part 7 (optional, after the event-drop function is deployed): send links and clear selfie data every minute,
-- even when no editor has the drop page open. Needs the pg_cron and pg_net extensions (Database › Extensions).
-- select cron.schedule('jovita-event-drop-tick', '* * * * *',
--   $c$select net.http_post(url := 'https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/event-drop', headers := '{"Content-Type": "application/json"}'::jsonb, body := '{"action":"tick"}'::jsonb)$c$);
