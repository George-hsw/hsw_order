-- Hardening found in the full review of the AI layer. Additive and safe to re-run.
--
-- 1. Nobody signed out (anon) and no "public" default may touch any AI table or call any AI function. Supabase gives new tables and functions
--    to anon by default; Row Level Security would still stop most reads, but a signed-out caller should not even reach the policies.
-- 2. Judge verdicts can only be written by the worker (service role). Before, any person the assistant was on for could insert one, which would
--    let them skew the "not grounded" counts and the judge's calibration.
-- 3. The local-knowledge policies (migration 056) are for signed-in people only.

do $$
declare r record;
begin
  for r in select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'S') and relname like 'ai\_%' loop
    execute format('revoke all on public.%I from anon, public', r.relname);
  end loop;
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'ai\_%' loop
    execute format('revoke execute on function %s from public, anon', r.f);
  end loop;
end $$;

-- The worker uses the service role, which skips Row Level Security. An admin may also write one (the local tests stand an admin in for the worker).
drop policy if exists ai_judgments_insert on public.ai_judgments;
create policy ai_judgments_insert on public.ai_judgments for insert to authenticated with check (public.is_admin());
revoke update, delete on public.ai_judgments from authenticated;

do $$
declare p record;
begin
  for p in select tablename, policyname from pg_policies where schemaname = 'public' and tablename in ('ai_store_context', 'ai_item_themes', 'ai_order_rules', 'ai_drafts') and 'public' = any (roles) loop
    execute format('alter policy %I on public.%I to authenticated', p.policyname, p.tablename);
  end loop;
end $$;
