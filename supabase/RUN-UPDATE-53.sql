-- Jovita update 53: HQ › Emails. Write a newsletter, choose who gets it, send it in batches, see who opened and clicked.
--
-- Only admins can read any of this, and only the newsletter function can write. Who gets an email: Jovita account owners
-- (confirmed, not suspended, not the HQ admins) or a saved list such as past students. Studios' own clients are never included.
-- Anyone who unsubscribes is skipped from then on, on every list. Nothing here sends an email. Safe to run more than once.

create table if not exists public.newsletters (
  id uuid primary key default gen_random_uuid(),
  subject text not null, preview text not null default '', body text not null default '',
  design text not null default 'news', audience text not null default 'all',
  button_text text not null default '', button_url text not null default '',
  created_by uuid, created_at timestamptz not null default now()
);
create table if not exists public.newsletter_people (
  id uuid primary key default gen_random_uuid(),
  newsletter_id uuid not null references public.newsletters(id) on delete cascade,
  email text not null, first_name text not null default '',
  status text not null default 'waiting' check (status in ('waiting','sending','sent','delivered','bounced','complained','failed','skipped')),
  resend_id text, sent_at timestamptz, opened_at timestamptz, opens int not null default 0,
  clicked_at timestamptz, clicks int not null default 0, last_link text, unsubscribed_at timestamptz,
  unique (newsletter_id, email)
);
create index if not exists newsletter_people_resend on public.newsletter_people (resend_id);
create table if not exists public.newsletter_contacts (
  list text not null, email text not null check (email = lower(btrim(email))), first_name text not null default '',
  created_at timestamptz not null default now(), primary key (list, email)
);
create table if not exists public.newsletter_optouts (email text primary key, created_at timestamptz not null default now());

do $$ declare t text; begin
  foreach t in array array['newsletters','newsletter_people','newsletter_contacts','newsletter_optouts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "admins read" on public.%I', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.is_admin()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Who is in an audience right now
create or replace function public.newsletter_audience(p_audience text)
 returns table (email text, first_name text) language sql stable security definer set search_path to '' as $function$
  select x.email, x.first_name from (
    select lower(u.email) email, split_part(btrim(coalesce(s.owner_first_name, '')), ' ', 1) first_name
      from public.studios s join auth.users u on u.id = s.owner_id
     where u.email_confirmed_at is not null and not coalesce(s.suspended, false)
       and not exists (select 1 from public.admins a where a.user_id = s.owner_id)
       and (p_audience = 'all' or (p_audience = 'free' and s.plan = 'free') or (p_audience = 'paid' and s.plan <> 'free'))
    union
    select c.email, c.first_name from public.newsletter_contacts c where p_audience = 'list:' || c.list
  ) x where not exists (select 1 from public.newsletter_optouts o where o.email = x.email)
$function$;

create or replace function public.admin_newsletter_audiences()
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return (select jsonb_agg(jsonb_build_object('key', k, 'count', (select count(distinct a.email) from public.newsletter_audience(k) a)) order by o, k)
    from (values ('all', 1), ('free', 2), ('paid', 3)) v(k, o)) ||
    coalesce((select jsonb_agg(jsonb_build_object('key', 'list:' || l.list, 'count', (select count(*) from public.newsletter_audience('list:' || l.list))) order by l.list)
      from (select distinct list from public.newsletter_contacts) l), '[]'::jsonb);
end $function$;

create or replace function public.admin_newsletters()
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_agg(row_to_json(t) order by t.created_at desc) from (
    select n.id, n.subject, n.audience, n.design, n.created_at,
      count(p.id) total, count(p.sent_at) sent, count(*) filter (where p.status = 'waiting') waiting,
      count(*) filter (where p.status in ('bounced','failed','complained')) bounced,
      count(p.opened_at) opened, count(p.clicked_at) clicked, count(p.unsubscribed_at) unsubscribed
    from public.newsletters n left join public.newsletter_people p on p.newsletter_id = n.id group by n.id) t), '[]'::jsonb);
end $function$;

-- Save a newsletter and line up everyone who should get it
create or replace function public.newsletter_create(p jsonb, p_by uuid)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare nid uuid;
begin
  insert into public.newsletters (subject, preview, body, design, audience, button_text, button_url, created_by)
  values (p->>'subject', coalesce(p->>'preview', ''), coalesce(p->>'body', ''), p->>'design', p->>'audience', coalesce(p->>'button_text', ''), coalesce(p->>'button_url', ''), p_by)
  returning id into nid;
  insert into public.newsletter_people (newsletter_id, email, first_name)
  select nid, a.email, max(a.first_name) from public.newsletter_audience(p->>'audience') a group by a.email;
  return nid;
end $function$;

-- Take the next few people, once each, even if Send is pressed twice
create or replace function public.newsletter_claim(p_id uuid, p_limit int)
 returns table (id uuid, email text, first_name text) language plpgsql security definer set search_path to '' as $function$
begin
  update public.newsletter_people q set status = 'skipped'
   where q.newsletter_id = p_id and q.status = 'waiting' and exists (select 1 from public.newsletter_optouts o where o.email = q.email);
  return query update public.newsletter_people q set status = 'sending'
   where q.id in (select w.id from public.newsletter_people w where w.newsletter_id = p_id and w.status = 'waiting'
                  order by w.email limit least(greatest(p_limit, 0), 100) for update skip locked)
  returning q.id, q.email, q.first_name;
end $function$;

create or replace function public.newsletter_mark(p_person uuid, p_kind text, p_link text default null)
 returns void language plpgsql security definer set search_path to '' as $function$
begin
  if p_kind = 'open' then
    update public.newsletter_people set opens = opens + 1, opened_at = coalesce(opened_at, now()) where id = p_person and sent_at is not null;
  elsif p_kind = 'click' then
    update public.newsletter_people set clicks = clicks + 1, clicked_at = coalesce(clicked_at, now()), opened_at = coalesce(opened_at, now()),
      opens = greatest(opens, 1), last_link = left(p_link, 500) where id = p_person and sent_at is not null;
  elsif p_kind = 'unsubscribe' then
    update public.newsletter_people set unsubscribed_at = coalesce(unsubscribed_at, now()) where id = p_person;
    insert into public.newsletter_optouts (email) select q.email from public.newsletter_people q where q.id = p_person on conflict do nothing;
  end if;
end $function$;

revoke all on function public.newsletter_audience(text), public.newsletter_create(jsonb, uuid), public.newsletter_claim(uuid, int), public.newsletter_mark(uuid, text, text) from public, anon, authenticated;
grant execute on function public.newsletter_audience(text), public.newsletter_create(jsonb, uuid), public.newsletter_claim(uuid, int), public.newsletter_mark(uuid, text, text) to service_role;
revoke all on function public.admin_newsletters(), public.admin_newsletter_audiences() from public, anon;
grant execute on function public.admin_newsletters(), public.admin_newsletter_audiences() to authenticated;

select 'Update 53 done' as result;
