-- Items never suggested are those in the SYSTEMS division, not a Systems category (103 checked the category by mistake).
-- Only that one condition changes, in each function's own current definition; if it is not found (someone edited the function since), nothing is changed.
do $$
declare
  f text;
  d text;
  n text;
begin
  foreach f in array array['public.order_needs(uuid[])', 'public.ai_order_inputs(uuid, text)'] loop
    d := pg_get_functiondef(f::regprocedure);
    n := replace(d, 'upper(trim(coalesce(it.category, ''''))) <> ''SYSTEMS''', 'upper(trim(coalesce(it.division, ''''))) <> ''SYSTEMS''');
    if n = d then raise exception '%: the Systems condition to change was not found', f; end if;
    execute n;
  end loop;
end $$;
