-- Made-up data shaped like the live app, loaded BEFORE the new migrations by upgrade.sh. Only tables and columns that exist in the live version (migrations 001 to 044).
select setseed(0.4242);

-- the live migrations already hold the maximum number of active stores: rest four of them to make room
update stores set active = false where id in (select id from stores order by name limit 4);
insert into stores (id, name, code) select ('c0000000-0000-0000-0000-00000000000' || g)::uuid, 'Upgrade Store ' || g, 'UPG' || g from generate_series(1, 4) g;

insert into auth.users (id, email) values
  ('c1000000-0000-0000-0000-000000000001', 'upg-manager@test.local'), ('c1000000-0000-0000-0000-000000000002', 'upg-staff@test.local'),
  ('c1000000-0000-0000-0000-000000000003', 'upg-admin@test.local'), ('c1000000-0000-0000-0000-000000000004', 'upg-area@test.local'), ('c1000000-0000-0000-0000-000000000005', 'upg-ops@test.local');
insert into app_users (user_id, email, full_name, is_admin, sees_all_sales, is_operations) values
  ('c1000000-0000-0000-0000-000000000001', 'upg-manager@test.local', 'Upg Manager', false, false, false), ('c1000000-0000-0000-0000-000000000002', 'upg-staff@test.local', 'Upg Staff', false, false, false),
  ('c1000000-0000-0000-0000-000000000003', 'upg-admin@test.local', 'Upg Admin', true, false, false), ('c1000000-0000-0000-0000-000000000004', 'upg-area@test.local', 'Upg Area', false, true, false),
  ('c1000000-0000-0000-0000-000000000005', 'upg-ops@test.local', 'Upg Ops', false, false, true);
insert into store_members (user_id, store_id, role) values
  ('c1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'manager'), ('c1000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'staff');
-- one person whose temporary password is still waiting to be changed while the upgrade runs
insert into auth.users (id, email, encrypted_password) values ('c1000000-0000-0000-0000-000000000006', 'upg-reset@test.local', 'hash-pending');
insert into app_users (user_id, email, full_name, must_change_password, temp_password_hash) values ('c1000000-0000-0000-0000-000000000006', 'upg-reset@test.local', 'Upg Reset', true, 'hash-pending');
insert into store_prefs (store_id, cover_weeks) values ('c0000000-0000-0000-0000-000000000002', 6), ('c0000000-0000-0000-0000-000000000003', 2);

-- 400 items across 8 vendors, some blocked or left out of replenishment
insert into items (code, description, vendor_no, division, category, status, blocked, exclude_from_replen)
  select 'UP' || lpad(g::text, 4, '0'), 'Upgrade item ' || g, case when g % 8 = 0 then 'MYH01' else 'UV' || (g % 8) end, 'Div ' || (g % 4), 'Cat ' || (g % 12),
         case when g % 31 = 0 then 'TOS' else 'ACTIVE' end, g % 47 = 0, g % 53 = 0
    from generate_series(1, 400) g;
insert into store_stock (store_id, item_code, inventory, qty_on_po, transfer_in, qty_sold_not_posted, moq, store_cost, vendor_no, po_blocked)
  select s.id, i.code, floor(random() * 25) - 2, case when random() < 0.2 then floor(random() * 12) else 0 end, case when random() < 0.05 then floor(random() * 6) else 0 end,
         case when random() < 0.1 then -floor(random() * 4) else 0 end, (array[1, 1, 2, 4, 6, 12])[1 + floor(random() * 6)::int], round((2 + random() * 60)::numeric, 2), i.vendor_no, random() < 0.02
    from stores s cross join items i where s.code like 'UPG%' and i.code like 'UP%';
-- 16 weeks of sales: steady, uneven, slow and not selling
insert into sales_weeks (fy, week, week_start, week_end) select 2098, w, current_date - (16 - w) * 7 - 6, current_date - (16 - w) * 7 from generate_series(1, 16) w;
insert into sales_item_week (fy, week, store_id, item_code, qty, net_sales)
  select 2098, w, k.store_id, k.item_code, q.qty, q.qty * 10
    from store_stock k cross join generate_series(1, 16) w
    cross join lateral (select case right(k.item_code, 1)
        when '0' then 0 when '1' then (case when random() < 0.85 then 0 else floor(random() * 3) end) when '2' then (case when random() < 0.6 then 0 else floor(random() * 20) end)
        when '3' then -floor(random() * 2) else floor(random() * 7) end + (k.moq * 0) + (w * 0) as qty) q
   where k.item_code like 'UP%' and right(k.item_code, 2) <> '99' and q.qty <> 0;
insert into store_blocked_items (store_id, item_code, reason) select 'c0000000-0000-0000-0000-000000000001', code, 'test' from items where code like 'UP%' and right(code, 2) in ('07', '17') limit 6;
-- an open order, a copied one and an ordered one per store, and customer orders waiting to be ordered
insert into orders (store_id, vendor_no, status, nav_ref) select s.id, 'UV' || v, (array['open', 'copied', 'ordered'])[v], case when v = 3 then 'PO' || s.code end from stores s cross join generate_series(1, 3) v where s.code like 'UPG%';
insert into order_lines (order_id, store_id, item_code, qty, unit_cost, vendor_no)
  select o.id, o.store_id, i.code, 1 + floor(random() * 9)::int, 5, o.vendor_no from orders o join lateral (select code from items i where i.vendor_no = o.vendor_no and i.code like 'UP%' order by code limit 10) i on true;
insert into documents (id, store_id, doc_type, doc_number, customer_name, total_cents, payload, status, fulfilment, created_by)
  select gen_random_uuid(), s.id, 'Customer Order', s.code || '-CO' || g, 'Made Up', 5000,
         jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('code', 'UP' || lpad((g * 5)::text, 4, '0'), 'qty', g), jsonb_build_object('code', 'UP' || lpad((g * 11)::text, 4, '0'), 'qty', '2'))), 'open', 'to_order', 'upg-manager@test.local'
    from stores s cross join generate_series(1, 6) g where s.code like 'UPG%';
