-- Jovita update 38: call sheets.
-- Each project can have a call sheet: call time, location, the team (photographer, client, stylist, make-up...),
-- the day's schedule and a note. The studio can let the client fill in the vendors' names and phones on their
-- client page, and share a view-only link with the crew.
-- Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

alter table public.projects add column if not exists call_sheet jsonb;
alter table public.projects add column if not exists call_sheet_token uuid not null default gen_random_uuid();
create unique index if not exists projects_call_sheet_token_key on public.projects (call_sheet_token);
-- What the studio usually puts on a call sheet (their contact number, the note, the usual roles)
alter table public.studios add column if not exists call_sheet_defaults jsonb;

-- Read a call sheet with the client page link (editable by the client, if the studio turned that on)
-- or with the crew link (view only).
create or replace function public.call_sheet_view(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.projects; s public.studios; c public.clients; client_link boolean := false;
begin
  select * into p from public.projects where portal_token = p_token;
  if p.id is not null then client_link := true;
  else select * into p from public.projects where call_sheet_token = p_token; end if;
  if p.id is null or p.call_sheet is null then return null; end if;
  -- On the client page it only shows once the studio shares it with the client
  if client_link and coalesce((p.call_sheet->>'shared')::boolean, false) is not true then return null; end if;
  select * into s from public.studios where id = p.studio_id;
  if s.suspended then return null; end if;
  select * into c from public.clients where id = p.client_id;
  return jsonb_build_object(
    'sheet', p.call_sheet - 'shared',
    'editable', client_link,
    'project', jsonb_build_object('title', p.title, 'type', p.type, 'session_date', p.session_date),
    'client', jsonb_build_object('name', c.name),
    'studio', jsonb_build_object('name', s.name, 'logo_path', case when s.plan <> 'free' then s.logo_path end, 'branded', s.plan <> 'free')
  );
end $$;
grant execute on function public.call_sheet_view(uuid) to anon, authenticated;

-- The client fills in names and phones for the vendor slots the studio set (they can't change roles,
-- the schedule, or the photographer and client rows).
create or replace function public.portal_save_call_sheet(p_token uuid, p_crew jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects; crew jsonb := '[]'::jsonb; r jsonb; n jsonb; changed boolean := false; nm text; ph text;
begin
  select * into p from public.projects where portal_token = p_token;
  if p.id is null or p.call_sheet is null or coalesce((p.call_sheet->>'shared')::boolean, false) is not true then
    raise exception 'This call sheet is not available.';
  end if;
  if exists (select 1 from public.studios where id = p.studio_id and suspended) then raise exception 'This call sheet is not available.'; end if;
  if jsonb_typeof(p_crew) <> 'array' then raise exception 'Bad request.'; end if;
  for r in select * from jsonb_array_elements(coalesce(p.call_sheet->'crew', '[]'::jsonb)) loop
    select x into n from jsonb_array_elements(p_crew) x where x->>'id' = r->>'id' limit 1;
    if n is not null and coalesce((r->>'locked')::boolean, false) is not true then
      nm := left(btrim(coalesce(n->>'name', '')), 80);
      ph := left(btrim(coalesce(n->>'phone', '')), 40);
      if nm is distinct from coalesce(r->>'name', '') or ph is distinct from coalesce(r->>'phone', '') then changed := true; end if;
      r := r || jsonb_build_object('name', nm, 'phone', ph);
    end if;
    crew := crew || jsonb_build_array(r);
  end loop;
  if changed then
    update public.projects set call_sheet = call_sheet || jsonb_build_object('crew', crew, 'client_updated_at', now()) where id = p.id;
    -- Tell the studio in their Inbox
    insert into public.messages (studio_id, client_id, channel, from_client, read, body)
    values (p.studio_id, p.client_id, 'portal', true, false, left('I filled in the vendors on the call sheet for ' || coalesce(p.title, 'my session') || '.', 4000));
  end if;
  return jsonb_build_object('ok', true, 'crew', crew);
end $$;
grant execute on function public.portal_save_call_sheet(uuid, jsonb) to anon, authenticated;
