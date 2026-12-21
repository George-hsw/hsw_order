-- Text messages (SMS) to customers about their quote or customer order, sent through ClickSend by the send-sms function.
-- A log like document_emails: one row per text, written only by the function (service role), read by anyone in the store.
-- Each message starts from a template (supabase/functions/_shared/sms.ts) and the staff member may change it (it must still name
-- Howards Storage World); the row keeps the exact text that went out and whether it was changed.
-- Additive and safe to run twice.

create table if not exists public.document_sms (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  store_id    uuid not null references public.stores(id),
  template    text not null check (template in ('quote_sent', 'quote_reminder', 'order_placed', 'order_ordered', 'order_ready', 'order_reminder')),
  sent_to     text not null,                      -- +614xxxxxxxx
  body        text not null,
  edited      boolean not null default false,     -- the staff member changed the template's text
  sent_by     text not null,                      -- the signed-in email
  sent_at     timestamptz not null default now(),
  status      text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  message_id  text,                               -- ClickSend's id, to look up delivery later
  price       text,                               -- ClickSend's own charge for it, as it gave it
  error       text
);
create index if not exists document_sms_doc_idx  on public.document_sms (document_id, sent_at desc);
create index if not exists document_sms_user_idx on public.document_sms (sent_by, sent_at desc);

alter table public.document_sms enable row level security;
drop policy if exists document_sms_select on public.document_sms;
create policy document_sms_select on public.document_sms for select
  using (public.can_use_store(store_id) and exists (select 1 from public.documents d where d.id = document_sms.document_id));
grant select on public.document_sms to authenticated;
grant all on public.document_sms to service_role;

-- Reserve a text before sending: at most p_limit per person an hour (this is not a bulk sender), and the same text for the same
-- document not again within 10 minutes (a double tap, or two people at once). A corrected text is a different text, so it can go straight away. The advisory lock makes the checks and the insert one step.
-- Returns {"id": ...}, or {"error": "limit" | "repeat"}.
create or replace function public.reserve_document_sms(p_document uuid, p_store uuid, p_template text, p_sent_by text, p_sent_to text, p_body text, p_edited boolean, p_limit integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare n integer; new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('document_sms:' || lower(p_sent_by)));
  perform pg_advisory_xact_lock(hashtext('document_sms_doc:' || p_document::text));
  if exists (select 1 from public.document_sms where document_id = p_document and body = p_body and status <> 'failed'
               and sent_at >= now() - interval '10 minutes') then
    return jsonb_build_object('error', 'repeat');
  end if;
  select count(*) into n from public.document_sms where sent_by = lower(p_sent_by) and sent_at >= now() - interval '1 hour';
  if n >= p_limit then return jsonb_build_object('error', 'limit'); end if;
  insert into public.document_sms (document_id, store_id, template, sent_to, body, edited, sent_by)
    values (p_document, p_store, p_template, p_sent_to, p_body, coalesce(p_edited, false), lower(p_sent_by)) returning id into new_id;
  return jsonb_build_object('id', new_id);
end $$;
revoke execute on function public.reserve_document_sms(uuid, uuid, text, text, text, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.reserve_document_sms(uuid, uuid, text, text, text, text, boolean, integer) to service_role;

-- Who sent it on a shared store device: staff_id, set by the function from the staff session (as document_emails, 100).
do $$
begin
  if to_regprocedure('public.staff_stamp()') is not null and to_regclass('public.store_staff') is not null then
    alter table public.document_sms add column if not exists staff_id uuid references public.store_staff(id);
    drop trigger if exists zz_staff_stamp on public.document_sms;
    create trigger zz_staff_stamp before insert or update or delete on public.document_sms for each row execute function public.staff_stamp('');
  end if;
end $$;

-- A store login (the Android app) may read the text log of its own store's documents, as it reads the email log.
create or replace function public.staff_device_tables() returns text[]
language sql immutable set search_path = public as $$
  select array['documents', 'payments', 'document_emails', 'document_sms', 'quote_drafts', -- Customer order (quotes, orders, invoices, payments, texts)
               'stock_counts', 'stock_count_lines', 'stock_count_summaries',            -- Stock take
               'label_queue', 'label_jobs', 'label_prefs',                              -- Labels
               'items', 'store_stock', 'sync_runs',                                     -- Price check, and stock for the other three
               'stores', 'stores_basic', 'app_users', 'store_members', 'app_events',   -- starting the app, usage events
               'push_devices']                                                          -- its own phones for push (099; own rows only, by 099's policy)
$$;
