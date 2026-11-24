-- The exact columns each AI tool selects, run as a store manager against the real schema. A wrong column name fails here, not in production.
select set_config('request.jwt.claims', '{"sub":"a1a1a1a1-0000-0000-0000-000000000001","email":"a1@test.local"}', false);
set role authenticated;
select fy,week,ty_sales,ly_sales,ty_trans,basket,qty_sold,gp_ty from store_week where store_id = 'aaaaaaaa-0000-0000-0000-000000000001' order by fy desc, week desc limit 2;
select uploaded_at from report_uploads where kind = 'weekly' order by uploaded_at desc limit 1;
select * from store_item_sales('aaaaaaaa-0000-0000-0000-000000000001', 2026, 45);
select status,nav_ref,created_at,ordered_at,lines,units,cost from order_summaries where store_id = 'aaaaaaaa-0000-0000-0000-000000000001' order by created_at desc limit 20;
select item_code,inventory,qty_sold_not_posted,qty_on_po,moq,store_cost from store_stock where store_id = 'aaaaaaaa-0000-0000-0000-000000000001' limit 500;
select finished_at from sync_runs where store_id = 'aaaaaaaa-0000-0000-0000-000000000001' and ok = true order by finished_at desc limit 1;
select id,name from stores_basic;
reset role;
select set_config('request.jwt.claims', '{"sub":"99999999-0000-0000-0000-000000000009","email":"admin@test.local"}', false);
set role authenticated;
select id,at,email,store_id,session_id,kind,detail,device,device_id from app_events where at >= now() - interval '2 days' order by at desc limit 5000;
select active,is_admin,sees_all_sales,is_operations,must_change_password from app_users where user_id = '99999999-0000-0000-0000-000000000009' limit 1;
select store_id,role from store_members where user_id = 'a1a1a1a1-0000-0000-0000-000000000001';
