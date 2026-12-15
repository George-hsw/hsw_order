-- Labels, Price updates: when a price changes at short notice, operations sends a list of items to all stores or some, and each store
-- finds them in Labels under "Price updates", to give each a label type and print. A sent item is a label_queue line in the new
-- category 'price', and a store gets a line only for an item it has stock of when the list is sent.
-- Stores read and change these lines under label_queue's Row Level Security from 078, as any other waiting line. Only operations and
-- admins can send (ops_ok, 031), through the function below. Safe to re-run.

alter table public.label_queue drop constraint if exists label_queue_category_check;
alter table public.label_queue add constraint label_queue_category_check check (category in ('', 'shelf', 'hook', 'clearance', 'strip', 'price'));

-- What operations has sent, for the list on their Labels tab. Written only by push_price_labels: there are no client write rules.
create table if not exists public.label_pushes (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default '' check (char_length(name) <= 100),
  sent_by     text not null default '',
  sent_at     timestamptz not null default now(),
  item_count  integer not null,   -- items on the list
  asked_count integer not null,   -- stores it was sent to
  store_count integer not null,   -- stores that had stock of at least one item, so got labels
  label_count integer not null    -- lines added to stores' queues
);
alter table public.label_pushes enable row level security;

drop policy if exists label_pushes_read on public.label_pushes;
create policy label_pushes_read on public.label_pushes for select using ((select public.ops_ok()));

grant select on public.label_pushes to authenticated;
grant all on public.label_pushes to service_role;

-- Sends the list. p_items is [{code, description, price, barcode, qty}]: the price that prints, and how many labels of the item.
-- An item already waiting under Price updates at a store has its price and description refreshed and keeps its number of labels;
-- its added_at moves to now, which is how the store's bell knows there is a new update.
-- Returns each store that got labels, and how many items.
create or replace function public.push_price_labels(p_name text, p_stores uuid[], p_items jsonb)
returns table (got_store uuid, got_items integer)
language plpgsql security definer set search_path = public as $$
declare
  v_email text := coalesce(public.jwt_email(), '');
  v_counts jsonb;
  v_items integer;
begin
  if not public.ops_ok() then raise exception 'Only operations can send labels to stores'; end if;
  if coalesce(cardinality(p_stores), 0) < 1 then raise exception 'Choose at least one store'; end if;
  if cardinality(p_stores) > 500 then raise exception 'Too many stores'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 then raise exception 'Add at least one item'; end if;
  if jsonb_array_length(p_items) > 2000 then raise exception 'Too many items: send 2,000 at most at a time'; end if;

  select count(distinct t.code) into v_items
    from jsonb_to_recordset(p_items) as t(code text, price numeric)
   where char_length(t.code) between 1 and 60 and t.price > 0;
  if v_items < 1 then raise exception 'Add at least one item with a price'; end if;

  with it as (
    select distinct on (t.code) t.code, left(coalesce(t.description, ''), 250) as description, t.price,
           left(nullif(trim(t.barcode), ''), 60) as barcode, least(greatest(coalesce(t.qty, 1), 1), 99) as qty
      from jsonb_to_recordset(p_items) as t(code text, description text, price numeric, barcode text, qty integer)
     where char_length(t.code) between 1 and 60 and t.price > 0
     order by t.code
  ), ins as (
    insert into public.label_queue as q (store_id, item_code, category, description, price, barcode, qty, added_by)
    select st.id, it.code, 'price', it.description, it.price, it.barcode, it.qty, v_email
      from public.stores st
      join public.store_stock ss on ss.store_id = st.id
      join it on it.code = ss.item_code
     where st.id = any(p_stores) and st.active and ss.inventory > 0
    on conflict (store_id, item_code, category) do update
      set description = excluded.description, price = excluded.price, barcode = excluded.barcode, added_at = now()
    returning q.store_id as sid
  )
  select coalesce(jsonb_object_agg(c.sid::text, c.n), '{}'::jsonb) into v_counts
    from (select ins.sid, count(*)::int as n from ins group by ins.sid) c;

  insert into public.label_pushes (name, sent_by, item_count, asked_count, store_count, label_count)
    values (left(coalesce(trim(p_name), ''), 100), v_email, v_items, (select count(distinct s) from unnest(p_stores) s),
            (select count(*) from jsonb_object_keys(v_counts)), (select coalesce(sum(e.value::int), 0) from jsonb_each_text(v_counts) e));

  return query select e.key::uuid, e.value::int from jsonb_each_text(v_counts) e;
end $$;

revoke execute on function public.push_price_labels(text, uuid[], jsonb) from public, anon;
grant execute on function public.push_price_labels(text, uuid[], jsonb) to authenticated, service_role;
