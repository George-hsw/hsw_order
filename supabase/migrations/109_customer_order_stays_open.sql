-- A customer order with a deposit, or paid in full, stays open: its lines and total can still change, and it is still ticked
-- Ordered, Arrived and Collected. Before, any payment froze it, and the only way on was to turn it into a tax invoice.
-- Quotes and tax invoices with money on them stay frozen as before. On a customer order with payments:
--   * the number and type still cannot change, and the total can never go below what has been paid;
--   * the status follows the payments when the total changes (paid in full, or part paid again after the total goes up).
-- Replaces freeze_paid_documents (016) and guard_document_columns (025). Safe to run twice.

create or replace function public.freeze_paid_documents() returns trigger language plpgsql set search_path = public as $$
declare paid integer;
begin
  select coalesce(sum(amount_cents), 0) into paid from public.payments where document_id = old.id;
  if paid > 0 then
    if old.doc_type = 'Customer Order' then
      if new.doc_number <> old.doc_number or new.doc_type <> old.doc_type then
        raise exception 'This customer order has payments recorded, so its number and type cannot change';
      end if;
      if new.total_cents < paid then
        raise exception 'The total cannot be less than what has already been paid';
      end if;
    elsif new.payload is distinct from old.payload or new.total_cents <> old.total_cents
          or new.doc_number <> old.doc_number or new.doc_type <> old.doc_type then
      raise exception 'This document has payments recorded and can no longer be edited';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;

create or replace function public.guard_document_columns() returns trigger
language plpgsql security definer set search_path = public as $$
declare paid integer;
begin
  -- A paid customer order whose total changed: its status follows the payments (worked out here, so nobody sets it by hand).
  if tg_op = 'UPDATE' and old.doc_type = 'Customer Order' and old.status <> 'void' and new.total_cents <> old.total_cents then
    select coalesce(sum(amount_cents), 0) into paid from public.payments where document_id = old.id;
    if paid > 0 then new.status := case when paid >= new.total_cents then 'paid' else 'part_paid' end; end if;
  end if;
  if auth.uid() is null or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    -- A new document starts open. An invoice made from a quote has already had its status worked out from the deposit by an earlier trigger.
    if new.from_quote is null then new.status := 'open'; end if;
    return new;
  end if;
  if new.status is distinct from old.status
     and not (old.doc_type = 'Customer Order' and new.total_cents <> old.total_cents and new.status in ('paid', 'part_paid')) then
    raise exception 'A document''s status follows its payments and cannot be changed here';
  end if;
  if new.store_id is distinct from old.store_id then raise exception 'A document cannot be moved to another store'; end if;
  if new.doc_type is distinct from old.doc_type then raise exception 'A document''s type cannot be changed. Make a new document instead'; end if;
  return new;
end $$;
