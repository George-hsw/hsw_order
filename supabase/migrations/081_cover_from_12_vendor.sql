-- Migration 080 reached the live database before 065 to 079, and 072 and 074 define the order functions again with the old 4-week
-- fallback. This repeats 080's patch on the current definitions. Where 080 ran last (a new database) there is nothing left to change.
-- A vendor's own weeks follow the same Hold choices as a store's target. If any of the four functions ends up without the rule, the
-- migration stops and nothing is changed.
do $$
declare
  f record;
  missing text;
begin
  for f in
    select pg_get_functiondef(p.oid) as d
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosrc ~ 'coalesce\([a-z_., ]*cover_weeks, 4\)'
  loop
    execute regexp_replace(f.d, 'coalesce\(([a-z_., ]*cover_weeks), 4\)',
      'public.cover_target(coalesce(\1, 12), (select count(*) from public.sales_weeks)::int)', 'g');
  end loop;
  select string_agg(n, ', ') into missing
    from unnest(array['order_needs', 'low_stock_by_vendor', 'closure_need', 'ai_order_inputs']) as n
   where not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = n and p.prosrc ~ 'cover_target\(');
  if missing is not null then
    raise exception 'cover target: still on the old rule: %', missing;
  end if;
end $$;
