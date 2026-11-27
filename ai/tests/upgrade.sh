#!/usr/bin/env bash
# The upgrade, rehearsed: a throwaway database is built as the LIVE version has it (the migrations on main), filled with made-up data, photographed, upgraded with every
# newer migration, and photographed again. With every new switch off, the numbers and what each role can see must be identical. Local only, no real data. Needs Docker.
# From the repo root: bash ai/tests/upgrade.sh [last-live-migration-number, default 44] [later numbers also live, default "78 80"]
set -euo pipefail
LIVE=${1:-44}
ALSO=${2:-"78 80"} # reached the live database ahead of the numbers before it
NAME=hsw_upgrade_pg
OUT=$(mktemp -d)
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=localonly pgvector/pgvector:pg16 >/dev/null
until docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done; sleep 3
psql_() { docker exec -i "$NAME" psql -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
# the same stand-ins for Supabase's own schemas as run-local.sh
sed -n "/^psql_ <<'SQL'$/,/^SQL$/p" ai/tests/run-local.sh | sed '1d;$d' | psql_

number() { basename "$1" | cut -d_ -f1 | sed 's/^0*//'; }
before=0; after=0
is_live() { local n; n=$(number "$1"); [ "$n" -le "$LIVE" ] || [[ " $ALSO " == *" $n "* ]]; }
for f in $(ls supabase/migrations/*.sql | sort); do if is_live "$f"; then psql_ < "$f"; before=$((before + 1)); fi; done
psql_ < ai/tests/upgrade_seed.sql > /dev/null

# What must not change: the row counts of every live table, the Needs list, the low-stock bell, the closure need, and what each role can see through row security.
TABLES=$(psql_ -At -c "select string_agg(tablename, ' ' order by tablename) from pg_tables where schemaname = 'public'")
photo() {
  for t in $TABLES; do echo "rows $t $(psql_ -At -c "select count(*) from public.$t")"; done
  psql_ -At -F ' ' <<'SQL'
select 'needs', n.* from order_needs((select array_agg(id order by id) from stores)) n order by store_id, vendor_no;
select 'low', n.* from low_stock_by_vendor((select array_agg(id order by id) from stores)) n order by store_id, vendor_no;
-- the closure need is for operations only, so it is asked as the operations person
begin;
select set_config('request.jwt.claims', json_build_object('sub', user_id, 'email', email, 'role', 'authenticated')::text, true) is null from app_users where email = 'upg-ops@test.local';
-- the fractions are compared to 9 decimals: the order a database adds numbers in can move the 15th
select 'closure', n.store_id, n.item_code, round(n.rate::numeric, 9), n.have, round(n.wanted::numeric, 9), n.shortfall, n.cost from closure_need((select array_agg(id order by id) from stores), (select array_agg(code) from items), null) n order by n.store_id, n.item_code;
rollback;
SQL
  for who in manager staff admin area ops; do
    psql_ -At -F ' ' <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', user_id, 'email', email, 'role', 'authenticated')::text, true) is null from app_users where email = 'upg-$who@test.local';
set local role authenticated;
select 'sees $who', (select count(*) from stores_basic), (select count(*) from store_stock), (select count(*) from sales_item_week), (select count(*) from orders), (select count(*) from order_lines),
       (select count(*) from documents), (select count(*) from app_users), (select count(*) from app_events), (select count(*) from store_prefs), is_admin(), is_operations(), is_area_manager();
rollback;
SQL
  done
}
photo > "$OUT/before.txt"
for f in $(ls supabase/migrations/*.sql | sort); do if ! is_live "$f"; then psql_ < "$f" 2>"$OUT/err.txt" || { echo "UPGRADE FAILED at $f"; cat "$OUT/err.txt"; exit 1; }; after=$((after + 1)); fi; done
photo > "$OUT/after.txt"

echo "live migrations: $before, new migrations applied over the data: $after"
carried=$(psql_ -At -c "select count(*) from temp_passwords t join app_users u using (user_id) where u.email = 'upg-reset@test.local' and t.hash = 'hash-pending' and u.must_change_password")
[ "$carried" = 1 ] && echo "the pending password reset carried over" || { echo "A PENDING PASSWORD RESET WAS LOST"; exit 1; }
echo "compared lines: $(wc -l < "$OUT/before.txt") (needs $(grep -c '^needs' "$OUT/before.txt"), low-stock $(grep -c '^low' "$OUT/before.txt"), closure $(grep -c '^closure' "$OUT/before.txt"))"
grep '^sees' "$OUT/after.txt"
if diff "$OUT/before.txt" "$OUT/after.txt" > "$OUT/diff.txt"; then echo "UPGRADE OK: identical before and after"; else echo "DIFFERENCES:"; head -40 "$OUT/diff.txt"; exit 1; fi
