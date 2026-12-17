-- Jovita update 42: Event Drop print orders.
-- A guest ticks which of THEIR event photos they want printed (and how many of each) on their photos page and sends it.
-- The studio gets an email and sees the order on the event page, then contacts the guest to arrange payment and delivery.
-- Orders are only made by the event-drop function (it checks the photos are the guest's own). Studios read and update their own.
-- An order goes when its event is deleted, or when the guest taps "Delete my data".
-- Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.

create table if not exists public.event_print_orders (
  id uuid primary key default gen_random_uuid(),
  drop_id uuid not null references public.event_drops(id) on delete cascade,
  studio_id uuid not null references public.studios(id) on delete cascade,
  guest_id uuid references public.event_guests(id) on delete cascade,
  guest_name text not null default '',
  contact text not null default '',
  channel text not null default 'email',
  items jsonb not null default '[]'::jsonb,   -- [{ photo_id, path, name, qty }]
  prints integer not null default 0,
  price text not null default '',
  note text not null default '',
  status text not null default 'new' check (status in ('new', 'done')),
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists event_print_orders_drop on public.event_print_orders (drop_id, created_at desc);
create index if not exists event_print_orders_guest on public.event_print_orders (guest_id);

alter table public.event_print_orders enable row level security;
drop policy if exists "studio reads" on public.event_print_orders;
create policy "studio reads" on public.event_print_orders for select using (studio_id = (select my_studio_id()));
drop policy if exists "studio updates" on public.event_print_orders;
create policy "studio updates" on public.event_print_orders for update using (studio_id = (select my_studio_id())) with check (studio_id = (select my_studio_id()));
drop policy if exists "studio deletes" on public.event_print_orders;
create policy "studio deletes" on public.event_print_orders for delete using (studio_id = (select my_studio_id()));
grant select, update, delete on public.event_print_orders to authenticated;
