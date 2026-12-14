-- Stock is NAV's inventory as it stands. Qty. Sold not Posted is no longer taken off it (044 took off its size), so the Needs list, the low-stock bell,
-- closures, sales stock and Alex's draft orders all use the same figure the store sees in NAV.
--
-- Every public function that takes it off is changed in its own current definition: x.inventory - abs(x.qty_sold_not_posted) becomes x.inventory.
-- If any function still takes it off afterwards, the migration stops and nothing is changed.
do $$
declare
  f regprocedure;
  d text;
  n text;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.prokind = 'f' and p.prosrc like '%qty_sold_not_posted%'
  loop
    d := pg_get_functiondef(f);
    n := regexp_replace(d, '(\w+)\.inventory\s*-\s*abs\(\s*\1\.qty_sold_not_posted\s*\)', '\1.inventory', 'g');
    if n <> d then execute n; end if;
  end loop;

  if exists (
    select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.prokind = 'f' and p.prosrc ~ 'inventory\s*[-+]\s*(abs\()?\s*\w*\.?qty_sold_not_posted'
  ) then
    raise exception 'a function still takes Qty. Sold not Posted off the stock';
  end if;
end $$;
