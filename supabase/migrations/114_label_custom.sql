-- Labels: staff can add their own item for anything that is not on the system, typing its item number, description and price.
-- label_queue.custom marks those lines, so only they can be edited. A line keeps the mark when it moves to another label type.
-- No access rules change: label_queue's Row Level Security from 078 covers the new column and the functions. Safe to re-run.

alter table public.label_queue add column if not exists custom boolean not null default false;

-- The old seven-argument function goes, so a call without p_custom is not ambiguous: an app not yet refreshed gets the default.
drop function if exists public.queue_label(uuid, text, text, numeric, text, integer, text);
-- Returns how many labels are then waiting in the store's normal list.
create or replace function public.queue_label(p_store uuid, p_item text, p_description text, p_price numeric, p_barcode text, p_qty integer, p_category text default '', p_custom boolean default false)
returns integer
language plpgsql security invoker set search_path = public as $$
begin
  if p_qty is null or p_qty < 1 then raise exception 'Add at least one label'; end if;
  insert into public.label_queue as q (store_id, item_code, category, description, price, barcode, qty, custom)
    values (p_store, p_item, coalesce(p_category, ''), left(coalesce(p_description, ''), 250), p_price, nullif(trim(p_barcode), ''), least(p_qty, 99), coalesce(p_custom, false))
    on conflict (store_id, item_code, category) do update
      set qty = least(q.qty + excluded.qty, 99), description = excluded.description, price = excluded.price, barcode = excluded.barcode, custom = excluded.custom;
  return (select coalesce(sum(qty), 0)::int from public.label_queue where store_id = p_store and category = '');
end $$;

-- As in 091, and the moved line keeps its custom mark.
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
  insert into public.label_queue as q (store_id, item_code, category, description, price, barcode, qty, discount, added_by, added_at, custom)
    values (p_store, p_item, p_to, src.description, src.price, src.barcode, n, src.discount, src.added_by, src.added_at, src.custom)
    on conflict (store_id, item_code, category) do update
      set qty = least(q.qty + excluded.qty, 99), discount = case when q.discount = '' then excluded.discount else q.discount end;
  delete from public.label_queue where store_id = p_store and item_code = p_item and category = p_from and qty <= n;
  if not found then update public.label_queue set qty = qty - n where store_id = p_store and item_code = p_item and category = p_from; end if;
end $$;

revoke execute on function public.queue_label(uuid, text, text, numeric, text, integer, text, boolean), public.move_labels(uuid, text, text, text) from public, anon;
grant execute on function public.queue_label(uuid, text, text, numeric, text, integer, text, boolean), public.move_labels(uuid, text, text, text) to authenticated, service_role;
