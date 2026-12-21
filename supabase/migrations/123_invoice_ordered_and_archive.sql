-- Unpaid invoices that are no longer wanted can be archived instead of deleted (an invoice is a tax record, so it is never deleted).
-- An archived invoice is hidden from the document list and every report, can be viewed under Archived, and can be restored.
-- Only an unpaid invoice can be archived; restoring is always allowed. Safe to run twice.
-- Invoices can also be marked Ordered later (documents.fulfilment, the same column customer orders use); no schema change is needed for that.

alter table public.documents add column if not exists archived_at timestamptz;

create or replace function public.guard_archive() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.archived_at is not null and new.archived_at is distinct from old.archived_at
     and (old.doc_type <> 'Tax Invoice' or old.status <> 'open'
          or exists (select 1 from public.payments p where p.document_id = old.id)) then
    raise exception 'Only an unpaid invoice can be archived';
  end if;
  return new;
end $$;

drop trigger if exists documents_guard_archive on public.documents;
create trigger documents_guard_archive before update on public.documents
  for each row execute function public.guard_archive();
