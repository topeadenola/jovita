-- Jovita update 55: how many people read each Spotlight post, and a small picture for shared links.
--
-- Anonymous on purpose: one row per time a post is opened, with no name, email, IP address or cookie. The random id only lives
-- while the page is open. Only admins can see the numbers. Safe to run more than once.

alter table public.spotlights add column if not exists share_path text; -- a 1200x630 JPG made by HQ from the cover

create table if not exists public.spotlight_reads (
  id uuid primary key, spotlight_id uuid not null references public.spotlights(id) on delete cascade,
  opened_at timestamptz not null default now(), source text not null default 'direct',
  half boolean not null default false, finished boolean not null default false,
  seconds int not null default 0, clicked boolean not null default false
);
create index if not exists spotlight_reads_post on public.spotlight_reads (spotlight_id, opened_at);
alter table public.spotlight_reads enable row level security;
drop policy if exists "admins read" on public.spotlight_reads;
create policy "admins read" on public.spotlight_reads for select to authenticated using ((select public.is_admin()));
revoke all on public.spotlight_reads from anon, authenticated;
grant select on public.spotlight_reads to authenticated;
grant all on public.spotlight_reads to service_role;

-- Someone opened a published post. Returns false when it isn't counted (an admin reading, a draft, or far too many at once).
create or replace function public.spotlight_open(p_id uuid, p_slug text, p_source text) returns boolean
 language plpgsql security definer set search_path to '' as $function$
declare s uuid;
begin
  if public.is_admin() then return false; end if;
  select id into s from public.spotlights where slug = p_slug and published;
  if s is null or p_id is null then return false; end if;
  if (select count(*) from public.spotlight_reads where spotlight_id = s and opened_at > now() - interval '1 minute') >= 300 then return false; end if;
  insert into public.spotlight_reads (id, spotlight_id, source)
  values (p_id, s, case when p_source in ('facebook','instagram','whatsapp','google','linkedin','x','email','spotlight','jovita','other') then p_source else 'direct' end)
  on conflict do nothing;
  return true;
end $function$;

-- How far they got. Numbers only ever go up, and only for a page opened in the last 12 hours.
create or replace function public.spotlight_progress(p_id uuid, p_half boolean, p_finished boolean, p_seconds int, p_clicked boolean) returns void
 language sql security definer set search_path to '' as $function$
  update public.spotlight_reads set half = half or coalesce(p_half, false) or coalesce(p_finished, false), finished = finished or coalesce(p_finished, false),
    seconds = greatest(seconds, least(coalesce(p_seconds, 0), 3600)), clicked = clicked or coalesce(p_clicked, false)
  where id = p_id and opened_at > now() - interval '12 hours'
$function$;

create or replace function public.admin_spotlight_reads(p_days int default 30) returns jsonb
 language plpgsql stable security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_object_agg(x.spotlight_id, to_jsonb(x) - 'spotlight_id') from (
    select a.*, (select jsonb_object_agg(q.source, q.n) from (select r.source, count(*) n from public.spotlight_reads r
        where r.spotlight_id = a.spotlight_id and r.opened_at > now() - make_interval(days => p_days) group by r.source) q) sources
    from (select r.spotlight_id, count(*) opened, count(*) filter (where r.half) half, count(*) filter (where r.finished) finished,
        coalesce(round(avg(r.seconds) filter (where r.seconds > 0)), 0) seconds, count(*) filter (where r.clicked) clicked
      from public.spotlight_reads r where r.opened_at > now() - make_interval(days => p_days) group by r.spotlight_id) a) x), '{}'::jsonb);
end $function$;

revoke all on function public.spotlight_open(uuid, text, text), public.spotlight_progress(uuid, boolean, boolean, int, boolean), public.admin_spotlight_reads(int) from public, anon, authenticated;
grant execute on function public.spotlight_open(uuid, text, text), public.spotlight_progress(uuid, boolean, boolean, int, boolean) to anon, authenticated;
grant execute on function public.admin_spotlight_reads(int) to authenticated;

select 'Update 55 done' as result;
