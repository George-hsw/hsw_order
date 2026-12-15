-- NAV is now called LS everywhere staff can read it. The app's own wording changed in the code; this changes the messages that come
-- from database functions (for example "This order has already been ordered in NAV", and the push notification texts from 099).
-- Each function that says NAV is re-created from its own current definition with the word swapped, so nothing else about it
-- changes: same arguments, same body, same owner, same grants. Column and function names (nav_ref, nav_items) are not touched,
-- because only the whole upper-case word is replaced. Safe to re-run: a second run finds nothing to change.

do $$
declare f record; n integer := 0;
begin
  for f in
    select p.oid, pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.prokind in ('f', 'p')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') -- not an extension's
      and p.prosrc ~ '\mNAV\M'
  loop
    execute regexp_replace(regexp_replace(f.def, '\m([Aa]) NAV\M', '\1n LS', 'g'), '\mNAV\M', 'LS', 'g');
    n := n + 1;
  end loop;
  raise notice 'NAV to LS: % functions changed', n;
  if exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
      where ns.nspname = 'public' and p.prokind in ('f', 'p') and p.prosrc ~ '\mNAV\M'
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')) then
    raise exception 'A function still says NAV';
  end if;
end $$;
