-- Labels, Multi: a waiting line can be sorted into a category (a label type), so a store scans a mixed run once and prints each type
-- on its own. '' is the normal list that Labels shows (and Multi's "To sort"). The same item can wait in more than one category.
-- No access rules change: label_queue's Row Level Security from 078 covers the new column and the new function. Safe to re-run.

alter table public.label_queue add column if not exists category text not null default '';
alter table public.label_queue drop constraint if exists label_queue_category_check;
alter table public.label_queue add constraint label_queue_category_check check (category in ('', 'shelf', 'hook', 'clearance', 'strip'));
do $$
begin
  if not exists (select 1 from information_schema.key_column_usage
    where table_schema = 'public' and table_name = 'label_queue' and constraint_name = 'label_queue_pkey' and column_name = 'category') then
    alter table public.label_queue drop constraint label_queue_pkey, add constraint label_queue_pkey primary key (store_id, item_code, category);
  end if;
end $$;

-- The old six-argument function goes, so a call without a category is not ambiguous: an app not yet refreshed gets the default.
drop function if exists public.queue_label(uuid, text, text, numeric, text, integer);
-- Returns how many labels are then waiting in the store's normal list.
create or replace function public.queue_label(p_store uuid, p_item text, p_description text, p_price numeric, p_barcode text, p_qty integer, p_category text default '')
returns integer
language plpgsql security invoker set search_path = public as $$
begin
  if p_qty is null or p_qty < 1 then raise exception 'Add at least one label'; end if;
  insert into public.label_queue as q (store_id, item_code, category, description, price, barcode, qty)
    values (p_store, p_item, coalesce(p_category, ''), left(coalesce(p_description, ''), 250), p_price, nullif(trim(p_barcode), ''), least(p_qty, 99))
    on conflict (store_id, item_code, category) do update
      set qty = least(q.qty + excluded.qty, 99), description = excluded.description, price = excluded.price, barcode = excluded.barcode;
  return (select coalesce(sum(qty), 0)::int from public.label_queue where store_id = p_store and category = '');
end $$;

-- As in 078, now one category at a time. A line with no category given is the normal list.
create or replace function public.take_labels(p_store uuid, p_taken jsonb)
returns void
language plpgsql security invoker set search_path = public as $$
declare r record;
begin
  for r in select t.code, coalesce(t.category, '') as category, sum(greatest(t.qty, 0))::int as qty
      from jsonb_to_recordset(p_taken) as t(code text, qty integer, category text) group by 1, 2 order by 1, 2 loop
    delete from public.label_queue where store_id = p_store and item_code = r.code and category = r.category and qty <= r.qty;
    if not found then update public.label_queue set qty = qty - r.qty where store_id = p_store and item_code = r.code and category = r.category; end if;
  end loop;
end $$;

-- Moves a line to another category in one step, joining a line already there. Only what fits under 99 moves; the rest stays.
create or replace function public.move_labels(p_store uuid, p_item text, p_from text, p_to text)
returns void
language plpgsql security invoker set search_path = public as $$
declare src public.label_queue; n integer;
begin
  if p_from = p_to then return; end if;
  select * into src from public.label_queue where store_id = p_store and item_code = p_item and category = p_from for update;
  if not found then return; end if;
  n := least(src.qty, 99 - coalesce((select qty from public.label_queue where store_id = p_store and item_code = p_item and category = p_to for update), 0));
  if n < 0 or (n = 0 and src.qty > 0) then return; end if;
  insert into public.label_queue as q (store_id, item_code, category, description, price, barcode, qty, discount, added_by, added_at)
    values (p_store, p_item, p_to, src.description, src.price, src.barcode, n, src.discount, src.added_by, src.added_at)
    on conflict (store_id, item_code, category) do update
      set qty = least(q.qty + excluded.qty, 99), discount = case when q.discount = '' then excluded.discount else q.discount end;
  delete from public.label_queue where store_id = p_store and item_code = p_item and category = p_from and qty <= n;
  if not found then update public.label_queue set qty = qty - n where store_id = p_store and item_code = p_item and category = p_from; end if;
end $$;

revoke execute on function public.queue_label(uuid, text, text, numeric, text, integer, text), public.take_labels(uuid, jsonb), public.move_labels(uuid, text, text, text) from public, anon;
grant execute on function public.queue_label(uuid, text, text, numeric, text, integer, text), public.take_labels(uuid, jsonb), public.move_labels(uuid, text, text, text) to authenticated, service_role;
