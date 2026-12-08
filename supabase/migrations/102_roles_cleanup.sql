-- Role cleanup (2026-12-04).
--   1. The area manager role is removed: nobody holds it and nobody can be given it.
--   2. Order and Sales are for a store's MANAGER (and admins). Store staff keep Customer order, Stock take, Price check and Labels,
--      the same four areas as a store device. A person who manages one store and is staff in another gets Order and Sales for the first only.

-- ---------- 1. No area managers ----------
-- is_area_manager() reads this column, so every rule that named the role now answers no. The column stays: the apps still select it.
update public.app_users set sees_all_sales = false where sees_all_sales;
alter table public.app_users drop constraint if exists app_users_no_area_manager;
alter table public.app_users add constraint app_users_no_area_manager check (not sees_all_sales);

-- ---------- 2. Sales: the stores the caller manages (an admin: all) ----------
-- Used by the sales tables' policies and by store_item_sales and sales_item_stock.
create or replace function public.my_sales_store_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select public.my_managed_store_ids()
$$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.store_ranks'::regproc);
  n := replace(d, 'if not public.can_use_store(p_store) then', 'if not (p_store in (select public.my_managed_store_ids())) then');
  n := replace(n, 'if not (public.can_use_store(p_store) or p_store in (select public.my_sales_store_ids())) then', 'if not (p_store in (select public.my_managed_store_ids())) then');
  if n = d then raise exception 'store_ranks: access check not found'; end if;
  execute n;
  d := pg_get_functiondef('public.chain_week'::regproc);
  n := replace(d, 'if not public.in_any_store() then', 'if not exists (select 1 from public.my_managed_store_ids()) then');
  if n = d then raise exception 'chain_week: access check not found'; end if;
  execute n;
end $$;

-- ---------- 3. Orders: read and written by the store's manager (or an admin) ----------
drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders for select using ((select public.is_admin()) or store_id in (select public.my_managed_store_ids()));
drop policy if exists order_lines_select on public.order_lines;
create policy order_lines_select on public.order_lines for select using ((select public.is_admin()) or store_id in (select public.my_managed_store_ids()));

-- The order functions run with the owner's rights, so the rule is also held where the rows change. No signed-in user (the sync, jobs) passes.
create or replace function public.orders_manager_only() returns trigger
language plpgsql security definer set search_path = public as $$
declare s uuid := case when tg_op = 'DELETE' then old.store_id else new.store_id end;
begin
  if auth.uid() is not null and not coalesce(public.role_in(s) in ('admin', 'manager'), false) then
    raise exception 'Only the store''s manager can order for this store' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke execute on function public.orders_manager_only() from public, anon, authenticated;
drop trigger if exists orders_manager_only on public.orders;
create trigger orders_manager_only before insert or update or delete on public.orders for each row execute function public.orders_manager_only();
drop trigger if exists order_lines_manager_only on public.order_lines;
create trigger order_lines_manager_only before insert or update or delete on public.order_lines for each row execute function public.orders_manager_only();

-- "Order copied, not marked ordered" is pushed to the people who can open Order.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.push_daily'::regproc);
  n := regexp_replace(d, 'push_store_people\(([a-z_.]+)\)([^;]*''copied_order'')', 'push_store_managers(\1)\2');
  if n = d then raise notice 'push_daily: copied_order left as it is'; else execute n; end if;
end $$;
