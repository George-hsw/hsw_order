-- Undoes 113: Labels and Price check no longer look up NAV items that no store ranges, so their table goes,
-- and store logins get back the table list from 110.
drop table if exists public.nav_items;

create or replace function public.staff_device_tables() returns text[]
language sql immutable set search_path = public as $$
  select array['documents', 'payments', 'document_emails', 'document_sms', 'quote_drafts', -- Customer order (quotes, orders, invoices, payments, texts)
               'stock_counts', 'stock_count_lines', 'stock_count_summaries',            -- Stock take
               'label_queue', 'label_jobs', 'label_prefs',                              -- Labels
               'items', 'store_stock', 'sync_runs',                                     -- Price check, and stock for the other three
               'stores', 'stores_basic', 'app_users', 'store_members', 'app_events',   -- starting the app, usage events
               'push_devices']                                                          -- its own phones for push (099; own rows only, by 099's policy)
$$;
