-- Jovita update 37: a gallery doesn't need a client or a project.
-- Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.
alter table public.galleries alter column client_id drop not null;
