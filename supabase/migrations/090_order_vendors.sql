-- The Order screen's vendor list: only items with a status that can be ordered (orderable_status, migration 082) are counted, and a
-- vendor with none is not listed. store_vendors keeps counting every item, for Stock take.
create or replace function public.order_vendors(p_store uuid)
returns table (vendor_no text, items bigint)
language sql stable security invoker set search_path = public as $$
  select ss.vendor_no, count(*)
    from public.store_stock ss
    join public.items i on i.code = ss.item_code and not i.removed
   where ss.store_id = p_store and ss.vendor_no is not null and trim(ss.vendor_no) <> '' and public.orderable_status(ss.vendor_no, i.status)
   group by ss.vendor_no
   order by ss.vendor_no
$$;

revoke execute on function public.order_vendors(uuid) from public, anon;
grant execute on function public.order_vendors(uuid) to authenticated, service_role;
