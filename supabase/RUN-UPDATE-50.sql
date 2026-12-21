-- Jovita update 50: database tidy-up for growth (Supabase performance advisor, 20 Dec).
--
-- 1. Six missing indexes on the Event Drop tables. Without them, deleting a studio, client or gallery has to read the
--    whole table to find the rows that belong to it: fine today, slow once those tables hold millions of rows.
-- 2. One dead index removed: studios.lemon_subscription_id, from the old Lemon Squeezy billing (Bachs replaced it).
--    The other "unused" indexes are only unused because Jovita is new, so they stay.
-- Safe to run more than once.

create index if not exists event_drops_client_idx on public.event_drops (client_id);
create index if not exists event_drops_gallery_idx on public.event_drops (gallery_id);
create index if not exists event_guests_studio_idx on public.event_guests (studio_id);
create index if not exists event_photo_guests_studio_idx on public.event_photo_guests (studio_id);
create index if not exists event_photos_studio_idx on public.event_photos (studio_id);
create index if not exists event_print_orders_studio_idx on public.event_print_orders (studio_id);

drop index if exists public.studios_lemon_sub_idx;
