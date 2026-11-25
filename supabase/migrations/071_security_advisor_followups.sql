-- Follow-ups from Supabase's security advisor on the pilot (2026-11-25). Each one is a hardening step with no change to what the app does.
--  1. Three functions had no fixed search_path. (jwt_email() is left alone on purpose: it only calls auth.jwt(), fully qualified, and giving a function a search_path
--     stops Postgres inlining it into the row-level-security checks, which are tuned to run once per query.)
--  2. Four trigger functions were executable through the public API by everyone, signed in or not. They are only ever run by their triggers (a trigger does not check
--     the caller's EXECUTE right), so the right is removed.
--  3. The pgvector extension sat in the public schema, where its helper functions are exposed on the API. It moves to the extensions schema; the two search functions
--     already name `extensions` in their own search_path, so searching is unaffected (checked in a rolled-back transaction on the pilot before this was written).

alter function public.ai_eval_pass(jsonb) set search_path = public;
alter function public.enforce_store_cap() set search_path = public;
alter function public.freeze_paid_documents() set search_path = public;

revoke execute on function public.cap_payments(), public.guard_document_columns(), public.invoice_from_quote_check(), public.invoice_from_quote_move() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector' and n.nspname = 'public') then
    create schema if not exists extensions;
    alter extension vector set schema extensions;
  end if;
  -- Supabase already grants this; stating it makes every environment the same (without it a signed-in role cannot see the vector operators)
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    grant usage on schema extensions to anon, authenticated, service_role;
  end if;
end $$;
