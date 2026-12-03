-- The suggested quantity, as in suggestLine (src/lib/suggest.ts), for the Needs ordering list:
--   * an item is not reordered while its stock (less what customers are waiting for) is still at least half its target;
--   * when it is, the shortfall goes to the nearest MOQ (halves round up), at least one MOQ, and never fewer than customers are waiting for.
-- Slow sellers (under 0.5 a week) are unchanged: still only when they are out. Only the quantity line of order_needs changes, in its own
-- current definition, so nothing else in it can drift. If that line is not found (someone edited the function since), nothing is changed.
do $$
declare
  d text := pg_get_functiondef('public.order_needs(uuid[])'::regprocedure);
  n text;
begin
  n := replace(d,
    'case when w.wanted - w.have > 0 then ceil((w.wanted - w.have) / w.step) * w.step else 0 end as q',
    'case when w.wanted - w.have <= 0 then 0'
      || ' when w.rate >= 0.5 and w.have - w.waiting >= 0.5 * (w.wanted - w.waiting) then 0'
      || ' else greatest(w.step, floor((w.wanted - w.have) / w.step + 0.5) * w.step, ceil(greatest(0, w.waiting - w.have) / w.step) * w.step) end as q');
  if n = d then raise exception 'order_needs: the quantity line to change was not found'; end if;
  execute n;
end $$;
