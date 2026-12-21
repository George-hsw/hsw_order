#!/usr/bin/env bash
# Rebuilds a throwaway local Postgres, applies every migration, seeds synthetic data and runs the isolation tests.
# Local only: binds to 127.0.0.1, holds no real data. Needs Docker. Run from the repo root: bash ai/tests/run-local.sh
set -euo pipefail
NAME=hsw_ai_pg
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=localonly -p 127.0.0.1:54329:5432 pgvector/pgvector:pg16 >/dev/null
until docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done; sleep 3
psql_() { docker exec -i "$NAME" psql -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
psql_ <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant anon, authenticated, service_role to postgres;
-- Supabase keeps extensions (pgvector) in their own schema and puts it on every role's search path: do the same here so the tests see the same layout
alter database postgres set search_path = "$user", public, extensions;
create schema auth; grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, created_at timestamptz default now());
-- Supabase's table of second-step factors (only the columns the checks read)
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null default 'unverified', factor_type text default 'totp');
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(auth.jwt() ->> 'role', current_user) $$;
grant execute on function auth.jwt(), auth.uid(), auth.role() to anon, authenticated, service_role;
grant select on auth.users to authenticated, service_role;
alter default privileges in schema public grant all on tables to service_role;
SQL
for f in $(ls supabase/migrations/*.sql | sort); do psql_ < "$f" || { echo "MIGRATION FAILED: $f"; exit 1; }; done
echo "migrations applied: $(ls supabase/migrations/*.sql | wc -l)"
psql_ < ai/tests/seed.sql
psql_ < ai/tests/rls.sql 2>&1 | grep -E "FAILED|ALL CHECKS PASSED|ERROR" || { echo "RLS tests did not finish"; exit 1; }
psql_ < ai/tests/push.sql 2>&1 | grep -E "FAILED|PUSH CHECKS PASSED|ERROR" || { echo "push tests did not finish"; exit 1; }
psql_ < ai/tests/tool_queries.sql > /dev/null && echo "tool queries run against the real schema"
# Staff logins on a store device (100): unlock, lock-out, staff_id on every write, the four-area limit, personal logins unchanged. Rolls back.
psql_ < supabase/tests/staff_logins.sql 2>&1 | grep -E "FAILED|ALL STAFF CHECKS PASSED|ERROR" || { echo "staff tests did not finish"; exit 1; }
# Roles (102): no area managers; Order and Sales are the store manager's. Rolls back.
psql_ < supabase/tests/roles.sql 2>&1 | grep -E "FAILED|ALL ROLE CHECKS PASSED|ERROR" || { echo "role tests did not finish"; exit 1; }
# Text messages to customers (110): who reads the log, and the repeat and hourly limits. Rolls back.
psql_ < supabase/tests/document_sms.sql 2>&1 | grep -E "FAILED|ALL SMS CHECKS PASSED|ERROR" || { echo "sms tests did not finish"; exit 1; }
# Customer orders stay open after a deposit (109): editable, ticked Ordered and Arrived, never below what is paid. Rolls back.
psql_ < supabase/tests/customer_order_open.sql 2>&1 | grep -E "FAILED|ALL CUSTOMER ORDER CHECKS PASSED|ERROR" || { echo "customer order tests did not finish"; exit 1; }
# The oldest Android app that still works (138): anyone may ask, and a store login before two-step. Rolls back.
psql_ < supabase/tests/app_min_version.sql 2>&1 | grep -E "FAILED|APP VERSION CHECKS PASSED|ERROR" || { echo "app version tests did not finish"; exit 1; }
# Promo buys read every supplier at once (139): same rows, own store only. Rolls back.
psql_ < supabase/tests/promo_buys.sql 2>&1 | grep -E "FAILED|PROMO CHECKS PASSED|ERROR" || { echo "promo tests did not finish"; exit 1; }
