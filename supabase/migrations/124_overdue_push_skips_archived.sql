-- KAN-45 follow-up: the daily overdue-invoice push leaves archived invoices out (migration 123 added archived_at).
-- push_daily is re-created from its own current definition with only that condition added (the same way 102 changed it), so its wording and routing stay as they are. Safe to run twice.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.push_daily'::regproc);
  if d ~ 'archived_at' then raise notice 'push_daily: already leaves archived invoices out'; return; end if;
  n := replace(d, 'd.doc_type = ''Tax Invoice'' and d.status in', 'd.doc_type = ''Tax Invoice'' and d.archived_at is null and d.status in');
  if n = d then raise exception 'push_daily: the overdue invoice query was not found'; end if;
  execute n;
end $$;
