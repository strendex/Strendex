#!/usr/bin/env bash
# Tests migrations 20261221_01 and 20261221_02 in a throwaway local Postgres,
# including concurrent delivery claims. Never connects to Supabase: the server
# it creates listens only on 127.0.0.1 and is deleted on exit.
#
#   tests/sql/run-email.sh
#
# Needs initdb, pg_ctl and psql on PATH (Postgres 15 or later).

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PORT=${STRENDEX_TEST_PG_PORT:-54393}
DATA=$(mktemp -d "${TMPDIR:-/tmp}/strendex-pg.XXXXXX")
export LC_ALL=${LC_ALL:-en_US.UTF-8} LANG=${LANG:-en_US.UTF-8}
unset PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD PGSERVICE

cleanup() {
  pg_ctl -D "$DATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$DATA"
}
trap cleanup EXIT

q() { psql -X -q -At -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PORT" -d postgres "$@"; }

initdb -D "$DATA" -U postgres --auth=trust -E UTF8 >/dev/null
pg_ctl -D "$DATA" -l "$DATA/server.log" -w -t 20 \
  -o "-c listen_addresses=127.0.0.1 -c port=$PORT -c unix_socket_directories=''" start >/dev/null

q -U postgres <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE migrator LOGIN NOSUPERUSER NOBYPASSRLS;
GRANT anon, authenticated, service_role TO migrator;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT CREATE ON SCHEMA public TO migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
-- The submissions columns these migrations read, nothing more.
CREATE TABLE public.submissions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_result_id text, athlete_name text, sex text, calculated_at timestamptz,
  hq_score numeric, strength_index numeric, endurance_index numeric,
  strength_percentile numeric, endurance_percentile numeric, tier text, archetype text,
  status text, visibility text, provenance text, verification_status text,
  score_version text, dataset_version_id uuid, dataset_label text, dataset_kind text,
  dataset_sample_size integer, dataset_confidence text, original_unit_system text,
  original_bodyweight double precision, original_bench double precision,
  original_squat double precision, original_deadlift double precision,
  original_run_distance text, original_run_seconds integer);
CREATE UNIQUE INDEX submissions_public_result_id_key ON public.submissions (public_result_id);
ALTER TABLE public.submissions OWNER TO migrator;
SQL

q -U migrator -f "$ROOT/migrations/20261107_01_blueprint_orders_stripe_events.sql" >/dev/null
echo "== migrations (non-superuser owner, permissive default grants)"
q -U migrator -f "$ROOT/migrations/20261221_01_email_contacts_and_consent.sql" >/dev/null
q -U migrator -f "$ROOT/migrations/20261221_02_blueprint_order_emails.sql" >/dev/null
echo "applied"

echo "== verify file"
VERIFY=$(q -U postgres -f "$ROOT/migrations/verify/20261221_verify_email_capture.sql")
echo "$VERIFY" | grep -q '|f$' && { echo "FAILED: verify"; echo "$VERIFY"; exit 1; }
echo "$(echo "$VERIFY" | grep -c '|t$') checks ok"

echo "== consent, links, delivery, deletion, permissions"
OUT=$(q -U postgres -f "$ROOT/tests/sql/emailCapture.disposable.sql" 2>&1) || { echo "$OUT" | grep -E "FAILED|ERROR|LINE" | head -5; exit 1; }
echo "$(echo "$OUT" | grep -c 'ok: ') assertions passed"

echo "== concurrency: 12 webhook deliveries claim one order's email at once"
ID=$(q -U migrator <<'SQL' | tail -1
SELECT (public.blueprint_open_checkout(repeat('a', 64), 'conc-key-0001', repeat('b', 64), '{}'::jsonb, 1, false, 500, 'usd', false) -> 'order' ->> 'id');
SQL
)
q -U migrator -c "SELECT public.blueprint_apply_stripe_fact('evt_c', 'checkout.session.completed', false, '$ID', 'cs_c', 'checkout_paid', 'cs_c', 'pi_c', 500, 'usd', NULL, NULL, NULL)" >/dev/null
RESULTS=$( (for _ in $(seq 12); do q -U postgres -c "SET ROLE service_role; SELECT public.blueprint_claim_delivery_email('$ID', 'buyer@example.com', false) ->> 'outcome';" | tail -1 & done; wait) | sort | uniq -c | tr -s ' ' | sed 's/^ //' | tr '\n' ',')
if [ "$RESULTS" = "1 claimed,11 in_progress," ]; then echo "ok: exactly one claim wins"; else echo "FAILED: claims were $RESULTS"; exit 1; fi

echo "== undo"
q -U migrator -f "$ROOT/migrations/undo/20261221_02_blueprint_order_emails_undo.sql" >/dev/null
q -U migrator -f "$ROOT/migrations/undo/20261221_01_email_contacts_and_consent_undo.sql" >/dev/null
LEFT=$(q -U postgres -c "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'email%'")
[ "$LEFT" = "0" ] && echo "ok: undo removes everything" || { echo "FAILED: $LEFT objects left after undo"; exit 1; }
echo "all passed"
