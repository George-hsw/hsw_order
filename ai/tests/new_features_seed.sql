-- Made-up rows for the "Newer screens" end-to-end suite (e2e.test.ts), in Echo Store. Run by that suite, after the earlier suites, so they
-- are untouched. Safe to re-run.
insert into public.documents (id, store_id, doc_type, doc_number, customer_name, customer_email, total_cents, due_date, payload, status, fulfilment, created_by, created_at) values
  ('d0c00000-0000-4000-8000-000000000050', 'ffffffff-0000-0000-0000-000000000006', 'Customer Order', 'ORD-ECH-1050', 'Kim Ho', null, 20000, null,
   '{"lines": [{"code": "ECH100", "qty": "1"}]}'::jsonb, 'open', 'to_order', 'e1@test.local', now() - interval '1 day'),
  ('d0c00000-0000-4000-8000-000000000051', 'ffffffff-0000-0000-0000-000000000006', 'Tax Invoice', 'INV-ECH-1051', 'Kim Ho', null, 20000, current_date + 7,
   '{"lines": [], "customerRef": "PO 4471"}'::jsonb, 'open', null, 'e1@test.local', now() - interval '1 day') on conflict do nothing;
insert into public.items (code, description, price, status, vendor_no) values ('ECH100', 'ECHO TUB', 10, 'ACTIVE', 'V7') on conflict (code) do nothing;
