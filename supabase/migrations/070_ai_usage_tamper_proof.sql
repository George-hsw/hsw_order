-- Security fix (found by a white-box review, proved on the scratch database): the daily, store and company token caps were added up from ai_audit, which every
-- signed-in person may insert their OWN rows into, with no limit on the numbers. One insert of a negative token count made everyone's totals about -2 billion and switched
-- every cap off for the month. Two further small leaks: any person could read another store's last-sync stamp and monthly token total.
--
-- The fix:
--  1. Usage for the caps now lives in ai_usage_log, which nobody can write directly. It is written by ai_usage_write(), which only accepts a call that carries a token
--     derived from a secret that only the assistant function holds (a person with a login and the public key cannot produce it), and which clamps every figure.
--  2. The token's hash is stored once, by an admin's own request (ai_usage_init), so no one ever has to read or paste a secret.
--  3. ai_audit stays as the activity record, but its numbers can no longer be negative or absurd.
--  4. ai_usage and ai_data_version answer only for stores the caller may see.

alter table public.ai_audit drop constraint if exists ai_audit_numbers_sane;
alter table public.ai_audit add constraint ai_audit_numbers_sane check (
  coalesce(tokens_in, 0) between 0 and 2000000 and coalesce(tokens_out, 0) between 0 and 2000000 and coalesce(cost_usd, 0) between 0 and 100 and coalesce(row_count, 0) >= 0) not valid;
-- (not valid: rows written before this check are left as they are; every new row must pass)

create table if not exists public.ai_usage_log (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  user_id  uuid not null,
  store_id uuid,
  tokens   bigint not null check (tokens between 0 and 1000000),
  cost_usd numeric not null default 0 check (cost_usd between 0 and 50)
);
create index if not exists ai_usage_log_at on public.ai_usage_log (at);
create index if not exists ai_usage_log_user on public.ai_usage_log (user_id, at);
alter table public.ai_usage_log enable row level security;
revoke all on public.ai_usage_log from public, anon, authenticated;
-- no policy at all: only the definer functions below (and the service role) touch it

create table if not exists public.ai_usage_secret (
  id   int primary key check (id = 1),
  hash text not null check (char_length(hash) = 64)
);
alter table public.ai_usage_secret enable row level security;
revoke all on public.ai_usage_secret from public, anon, authenticated;

-- First use by an admin records the hash of the assistant function's token. It never replaces an existing one, and a non-admin cannot set it.
create or replace function public.ai_usage_init(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return false; end if;
  if p_token is null or char_length(p_token) < 32 then return false; end if;
  insert into public.ai_usage_secret (id, hash) values (1, encode(sha256(convert_to(p_token, 'UTF8')), 'hex')) on conflict (id) do nothing;
  return true;
end $$;

create or replace function public.ai_usage_write(p_token text, p_store uuid, p_tokens bigint, p_cost numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_token is null or not exists (select 1 from public.ai_usage_secret where hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')) then raise exception 'not allowed'; end if;
  if not public.ai_ok() then raise exception 'not allowed'; end if;
  if p_store is not null and not (public.can_use_store(p_store) or public.ops_ok() or p_store in (select public.my_sales_store_ids())) then raise exception 'not allowed'; end if;
  insert into public.ai_usage_log (user_id, store_id, tokens, cost_usd)
  values (auth.uid(), p_store, least(greatest(coalesce(p_tokens, 0), 0), 1000000), least(greatest(coalesce(p_cost, 0), 0), 50));
end $$;

revoke execute on function public.ai_usage_init(text), public.ai_usage_write(text, uuid, bigint, numeric) from public, anon;
grant execute on function public.ai_usage_init(text), public.ai_usage_write(text, uuid, bigint, numeric) to authenticated, service_role;

-- The totals the caps use, from the log only, and only for a store the caller may see (a store they may not see reads as zero).
create or replace function public.ai_usage(p_store uuid)
returns table (user_day bigint, store_month bigint, global_month bigint)
language sql stable security definer set search_path = public as $$
  select
    coalesce(sum(a.tokens) filter (where a.user_id = auth.uid() and a.at >= date_trunc('day', now())), 0)::bigint,
    coalesce(sum(a.tokens) filter (where a.store_id = p_store and a.at >= date_trunc('month', now())
      and (public.can_use_store(p_store) or public.ops_ok() or p_store in (select public.my_sales_store_ids()))), 0)::bigint,
    coalesce(sum(a.tokens) filter (where a.at >= date_trunc('month', now())), 0)::bigint
  from public.ai_usage_log a
  where public.ai_ok()
$$;

-- The data stamp used in cache keys: only for a store the caller may see (otherwise a flat '0', which is what an unknown store has always read as).
create or replace function public.ai_data_version(p_store uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when public.can_use_store(p_store) or public.ops_ok() or p_store in (select public.my_sales_store_ids())
    then coalesce(floor(extract(epoch from greatest(
      (select max(finished_at) from public.sync_runs where store_id = p_store or store_id is null),
      (select max(uploaded_at) from public.report_uploads)
    )) * 1000)::bigint::text, '0')
    else '0' end
$$;
