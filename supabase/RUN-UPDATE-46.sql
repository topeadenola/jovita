-- Jovita update 46: two-step sign-in (2FA) protects every table again.
--
-- Update 18 added a "two-step" rule to every protected table: when a studio owner has turned on two-step sign-in,
-- their data can only be read or changed after they've entered the 6-digit code (an "aal2" session). A stolen
-- password alone isn't enough. Tables added since then (Event Drop, print orders, shoot checklists, billing,
-- gallery views and replies, storage add-ons) never got the rule. This adds it to every protected table that's
-- missing it. People without two-step sign-in, guests on public pages and Jovita's own server functions are not affected.
--
-- Safe to run more than once. Run it again after any future update that adds a table.

do $do$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
             and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'two-step') loop
    execute format('create policy "two-step" on public.%I as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()))', t.relname);
  end loop;
end $do$;
