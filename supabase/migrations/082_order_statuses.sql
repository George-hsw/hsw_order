-- Only items with status ACTIVE, NEW or TOS can be ordered, and My Home Storage (MYH…) only ACTIVE or NEW. The Order screen refuses the rest
-- (src/lib/vendorRules.ts); this makes Needs ordering, the low-stock bell and Alex's draft orders leave them out too. Change both together.
create or replace function public.orderable_status(vendor text, status text) returns boolean
language sql immutable as $$
  select upper(trim(coalesce(status, ''))) = any (case when upper(left(trim(coalesce(vendor, '')), 3)) = 'MYH' then array['ACTIVE', 'NEW'] else array['ACTIVE', 'NEW', 'TOS'] end)
$$;
revoke all on function public.orderable_status(text, text) from public, anon;
grant execute on function public.orderable_status(text, text) to authenticated, service_role;

-- Each function is changed in its own current definition, so nothing else in it can drift. If the line to change is not
-- found (someone edited the function since), the migration stops and nothing is changed.
do $$
declare
  f record;
  d text;
  n text;
begin
  for f in
    select * from (values
      ('public.order_needs(uuid[])',
       'not (upper(left(k.vendor_no, 3)) = ''MYH'' and upper(trim(it.status)) = ''TOS'')',
       'public.orderable_status(k.vendor_no, it.status)'),
      ('public.low_stock_by_vendor(uuid[])',
       'not (upper(left(st.vendor_no, 3)) = ''MYH'' and upper(trim(i.status)) = ''TOS'')',
       'public.orderable_status(st.vendor_no, i.status)'),
      ('public.ai_order_inputs(uuid, text)',
       'and not it.blocked and not it.exclude_from_replen and not k.po_blocked',
       'and not it.blocked and not it.exclude_from_replen and not k.po_blocked and public.orderable_status(k.vendor_no, it.status)')
    ) as t(fn, old, new)
  loop
    d := pg_get_functiondef(f.fn::regprocedure);
    n := replace(d, f.old, f.new);
    if n = d then raise exception '%: the condition to change was not found', f.fn; end if;
    execute n;
  end loop;
end $$;
