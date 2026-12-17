-- Jovita update 41: Event Drop, "Promote your studio".
-- A photographer can add a "Buy prints" button (a link and/or a price) and their website to the bottom of the
-- Event Drop delivery email and the guest's photos page. Each event keeps its own in event_drops.settings.promo
-- (no change needed for that). This adds the studio-wide copy, saved when "Use this for all my events" is ticked
-- on the event page, and used by every event that has none of its own:
--   { "prints_url": "https://…", "prints_price": "from ₦5,000 a print", "website": "https://…" }
-- Only https:// links are ever shown (the event-drop function checks again before it uses them).
-- Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

alter table public.studios add column if not exists event_promo jsonb;
