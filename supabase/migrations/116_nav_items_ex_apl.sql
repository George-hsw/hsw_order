-- Brings back 113's table, now for EX-APL items only (the sync writes nothing else): Labels and Price check find an EX-APL item
-- that no store ranges by scan or code. 115 dropped it; this is 113 again.
create table if not exists public.nav_items (
  code text primary key,
  description text not null default '',
  price numeric(12, 2),
  status text not null default '',
  barcode text,
  fingerprint text,
  synced_at timestamptz not null default now()
);
create index if not exists nav_items_barcode on public.nav_items (barcode);

alter table public.nav_items enable row level security;
drop policy if exists nav_items_read on public.nav_items;
create policy nav_items_read on public.nav_items for select to authenticated using (true);
revoke all on public.nav_items from anon;
grant select on public.nav_items to authenticated;

-- Store logins may read it for Labels and Price check: the list from 110 with nav_items added.
create or replace function public.staff_device_tables() returns text[]
language sql immutable set search_path = public as $$
  select array['documents', 'payments', 'document_emails', 'document_sms', 'quote_drafts', -- Customer order (quotes, orders, invoices, payments, texts)
               'stock_counts', 'stock_count_lines', 'stock_count_summaries',            -- Stock take
               'label_queue', 'label_jobs', 'label_prefs',                              -- Labels
               'items', 'nav_items', 'store_stock', 'sync_runs',                        -- Price check (nav_items: items not ranged in a store), and stock for the other three
               'stores', 'stores_basic', 'app_users', 'store_members', 'app_events',   -- starting the app, usage events
               'push_devices']                                                          -- its own phones for push (099; own rows only, by 099's policy)
$$;
