-- Promo buys read every supplier at once (139): the same rows as one supplier at a time, promo items only when asked, and only the caller's
-- own store. Uses ai/tests/seed.sql. Rolls back.
\set ON_ERROR_STOP on
begin;
do $$
declare st uuid; other uuid; u uuid; mail text; a int; b int; n int;
begin
  select m.store_id, au.user_id, au.email into st, u, mail from store_members m join app_users au using (user_id) where au.active and not au.is_admin and not au.must_change_password
    and not coalesce(au.is_store_account, false) and (select count(*) from store_members x where x.user_id = au.user_id) = 1 order by au.email limit 1;
  select id into other from stores where id <> st order by id limit 1;
  insert into items (code, description, vendor_no, division, status) values ('PRB1', 'x', 'PRBA', 'HOME', 'ACTIVE'), ('PRB2', 'x', 'PRBB', 'HOME', 'ACTIVE'), ('PRB3', 'x', 'PRBB', 'HOME', 'ACTIVE');
  insert into store_stock (store_id, item_code, vendor_no, inventory, store_cost, normal_cost, cost_promo_until)
    select s, i.code, i.vendor_no, 2, 5, 8, case when i.code <> 'PRB3' then current_date + 5 end from unnest(array[st, other]) s, items i where i.code like 'PRB_';
  insert into sales_item_week (fy, week, store_id, item_code, qty, net_sales)
    select w.fy, w.week, s, i.code, 3, 30 from (select fy, week from sales_weeks order by fy desc, week desc limit 2) w, unnest(array[st, other]) s, items i where i.code like 'PRB_';

  perform set_config('request.jwt.claims', json_build_object('sub', u, 'email', mail, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from ai_order_inputs_many(st, array['PRBA', 'PRBB']);
  if n <> 3 then raise exception 'FAILED: every item of both suppliers, got %', n; end if;
  select count(*) into a from (select * from ai_order_inputs_many(st, array['PRBA', 'PRBB']) except (select * from ai_order_inputs(st, 'PRBA') union all select * from ai_order_inputs(st, 'PRBB'))) x;
  if a <> 0 then raise exception 'FAILED: together and one at a time must agree'; end if;
  select count(*) into b from ai_order_inputs_many(st, array['PRBA', 'PRBB'], current_date) where item_code in ('PRB1', 'PRB2');
  select count(*) into n from ai_order_inputs_many(st, array['PRBA', 'PRBB'], current_date);
  if b <> 2 or n <> 2 then raise exception 'FAILED: only items on promotion when asked'; end if;
  select count(*) into n from ai_order_inputs_many(other, array['PRBA', 'PRBB']);
  if n <> 0 then raise exception 'FAILED: another store''s stock was read'; end if;
  execute 'reset role';
  raise notice 'PROMO CHECKS PASSED';
end $$;
rollback;
