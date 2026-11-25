#!/usr/bin/env bash
# Tests migrations 20261107_01 and 20261125_01 in a throwaway local Postgres,
# including concurrent and out-of-order Stripe deliveries and concurrent claims. Never connects to Supabase: the server it
# creates listens only on 127.0.0.1 and is deleted on exit.
#
#   tests/sql/run-disposable.sh
#
# Needs initdb, pg_ctl and psql on PATH (Postgres 15 or later).

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
MIGRATION="$ROOT/migrations/20261107_01_blueprint_orders_stripe_events.sql"
TESTS="$ROOT/tests/sql/blueprintOrders.disposable.sql"
REPORTS_MIGRATION="$ROOT/migrations/20261125_01_blueprint_reports.sql"
REPORTS_TESTS="$ROOT/tests/sql/blueprintReports.disposable.sql"
PORT=${STRENDEX_TEST_PG_PORT:-54391}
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

# Roles shaped like a Supabase project, including its default grants of every
# new object to the API roles, which the migration must undo.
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
SQL

echo "== migration (non-superuser owner, permissive default grants)"
q -U migrator -f "$MIGRATION" >/dev/null
echo "applied"

q -U migrator -f "$REPORTS_MIGRATION" >/dev/null
echo "reports migration applied"

echo "== transitions and permissions"
OUT=$(q -U postgres -f "$TESTS" 2>&1) || { echo "$OUT" | grep -E "FAILED|ERROR|LINE" | head -5; exit 1; }
echo "$(echo "$OUT" | grep -c 'ok: ') assertions passed"
[ "$(q -U postgres -c 'SELECT count(*) FROM public.blueprint_orders')" = "0" ] || { echo "rows survived ROLLBACK"; exit 1; }

echo "== reports: ownership, entitlement, attempts, leases, persistence, permissions"
OUT=$(q -U postgres -f "$REPORTS_TESTS" 2>&1) || { echo "$OUT" | grep -E "FAILED|ERROR|LINE" | head -5; exit 1; }
echo "$(echo "$OUT" | grep -c 'ok: ') assertions passed"
[ "$(q -U postgres -c 'SELECT count(*) FROM public.blueprint_reports')" = "0" ] || { echo "report rows survived ROLLBACK"; exit 1; }

FAIL=0
expect() { if [ "$1" = "$2" ]; then echo "ok: $3"; else echo "FAILED: $3 (got '$1', want '$2')"; FAIL=1; fi; }
hash() { printf '%s' "$1" | shasum -a 256 | cut -c1-64; }
open_args() { echo "'$(hash "$1")', '$2', '$(hash "$3")', jsonb_build_object('q', '$3'), 1, false, 500, 'usd', false"; }
open_order() { q -U postgres -c "SET ROLE service_role; SELECT public.blueprint_open_checkout($(open_args "$1" "$2" "$3")) #>> '{order,id}';" | tail -1; }
new_order() { open_order "browser-$1" "$1" "questionnaire-$1"; }
fact() { q -U postgres -c "SET ROLE service_role; SELECT public.blueprint_apply_stripe_fact($1) ->> 'outcome';" | tail -1; }
paid_args() { echo "'$1', 'checkout.session.completed', false, '$2', 'cs_$3', 'checkout_paid', 'cs_$3', 'pi_$3', 500, 'usd', NULL, NULL, NULL"; }
reversal_args() { echo "'$1', 'charge.refunded', false, '$2', 'ch_$3', 'payment_reversal', NULL, 'pi_$3', 500, 'usd', $4, $5, NULL"; }
entitlement() { q -U postgres -c "SELECT state FROM public.blueprint_entitlements WHERE order_id = '$1'"; }

echo "== concurrency: one event delivered 12 times at once"
ID=$(new_order "conc-same-0001")
RESULTS=$( (for _ in $(seq 12); do fact "$(paid_args evt_same "$ID" same)" & done; wait) | sort | uniq -c | tr -s ' ' | sed 's/^ //' | tr '\n' ',')
expect "$RESULTS" "1 applied,11 duplicate," "exactly one delivery applies"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_stripe_events WHERE event_id = 'evt_same'")" "1" "one ledger row"
expect "$(entitlement "$ID")" "eligible" "eligible once"

echo "== concurrency: payment, full refund and dispute racing, 20 rounds"
FINAL=""
for r in $(seq -w 20); do
  ID=$(new_order "race-revoke-$r")
  (fact "$(paid_args "evt_rp_$r" "$ID" "rr$r")" & fact "$(reversal_args "evt_rr_$r" "$ID" "rr$r" 500 false)" & fact "$(reversal_args "evt_rd_$r" "$ID" "rr$r" 0 true)" & wait) >/dev/null
  FINAL="$FINAL$(entitlement "$ID"),"
done
expect "$(echo "$FINAL" | tr ',' '\n' | sed '/^$/d' | sort | uniq -c | tr -s ' ' | sed 's/^ //' | tr '\n' ',')" "20 revoked," "every round ends revoked, whatever the order"

echo "== concurrency: payment and partial refund racing, 20 rounds"
FINAL=""
for r in $(seq -w 20); do
  ID=$(new_order "race-partial-$r")
  (fact "$(paid_args "evt_pp_$r" "$ID" "pp$r")" & fact "$(reversal_args "evt_pr_$r" "$ID" "pp$r" 200 false)" & wait) >/dev/null
  FINAL="$FINAL$(entitlement "$ID"),"
done
expect "$(echo "$FINAL" | tr ',' '\n' | sed '/^$/d' | sort | uniq -c | tr -s ' ' | sed 's/^ //' | tr '\n' ',')" "20 suspended," "every round ends suspended"

echo "== concurrency: 8 different paid events for one order"
ID=$(new_order "conc-distinct-01")
(for i in $(seq 8); do fact "$(paid_args "evt_distinct_$i" "$ID" distinct)" & done; wait) >/dev/null
expect "$(q -U postgres -c "SELECT count(*) || ':' || min(state) FROM public.blueprint_entitlements WHERE order_id = '$ID'")" "1:eligible" "one eligibility row"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_stripe_events WHERE order_id = '$ID'")" "8" "every event recorded once"

echo "== concurrency: 12 tabs of one browser open the same questionnaire"
( for i in $(seq 12); do open_order tabs-browser "tab-key-$i" same-questionnaire & done; wait ) | sort -u > "$DATA/tab-ids"
expect "$(wc -l < "$DATA/tab-ids" | tr -d ' ')" "1" "every tab got the same order"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_orders WHERE browser_token_hash = '$(hash tabs-browser)'")" "1" "one order exists"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_order_snapshots s JOIN public.blueprint_orders o ON o.id = s.order_id WHERE o.browser_token_hash = '$(hash tabs-browser)'")" "1" "one snapshot exists"

echo "== concurrency: one request retried 12 times at once"
( for _ in $(seq 12); do open_order retry-browser retry-key-0001 retry-questionnaire & done; wait ) | sort -u > "$DATA/retry-ids"
expect "$(wc -l < "$DATA/retry-ids" | tr -d ' ')" "1" "every retry got the same order"

echo "== concurrency: 12 browsers, same key and answers"
( for i in $(seq 12); do open_order "other-browser-$i" shared-key-0001 shared-questionnaire & done; wait ) | sort -u > "$DATA/browser-ids"
expect "$(wc -l < "$DATA/browser-ids" | tr -d ' ')" "12" "each browser got its own order"

echo "== concurrency: four cleanup runs at once over 30 abandoned orders"
for i in $(seq -w 30); do ID=$(new_order "abandoned-$i"); fact "'evt_ab_$i', 'checkout.session.expired', false, '$ID', 'cs_ab$i', 'checkout_expired', 'cs_ab$i', NULL, NULL, NULL, NULL, NULL, NULL" >/dev/null; done
q -U postgres -c "ALTER TABLE public.blueprint_orders DISABLE TRIGGER blueprint_orders_guard; UPDATE public.blueprint_orders SET created_at = now() - interval '2 days' WHERE idempotency_key LIKE 'abandoned-%'; ALTER TABLE public.blueprint_orders ENABLE TRIGGER blueprint_orders_guard;" >/dev/null
TOTAL=$( (for _ in 1 2 3 4; do q -U postgres -c "SET ROLE service_role; SELECT public.blueprint_cleanup_abandoned(10) ->> 'snapshots_deleted';" | tail -1 & done; wait) | paste -sd+ - | bc)
REST=$(q -U postgres -c "SET ROLE service_role; SELECT public.blueprint_cleanup_abandoned(1000) ->> 'snapshots_deleted';" | tail -1)
expect "$((TOTAL + REST))" "30" "every abandoned snapshot deleted exactly once"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_orders WHERE idempotency_key LIKE 'abandoned-%' AND snapshot_deleted_at IS NOT NULL")" "30" "and recorded"

echo "== concurrency: a late payment racing cleanup on an expired order"
ID=$(new_order late-race-0001); fact "'evt_lr_exp', 'checkout.session.expired', false, '$ID', 'cs_lr', 'checkout_expired', 'cs_lr', NULL, NULL, NULL, NULL, NULL, NULL" >/dev/null
q -U postgres -c "ALTER TABLE public.blueprint_orders DISABLE TRIGGER blueprint_orders_guard; UPDATE public.blueprint_orders SET created_at = now() - interval '2 days' WHERE id = '$ID'; ALTER TABLE public.blueprint_orders ENABLE TRIGGER blueprint_orders_guard;" >/dev/null
RACE=$( (fact "$(paid_args evt_lr_paid "$ID" lr)" & q -U postgres -c "SET ROLE service_role; SELECT public.blueprint_cleanup_abandoned(1000) ->> 'snapshots_deleted';" | tail -1 & wait) 2>&1 | sort | tr '\n' ' ')
expect "$(q -U postgres -c "SELECT payment_status FROM public.blueprint_orders WHERE id = '$ID'")" "needs_review" "the late payment is held for review, whichever ran first ($RACE)"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_entitlements WHERE order_id = '$ID'")" "0" "and grants nothing"

# Runs SQL in a transaction that keeps its row locks for a moment, so a statement
# started just after it really waits on it.
held() { q -U postgres -c "BEGIN; $1 SELECT pg_sleep(0.6); COMMIT;"; }
age_order() { q -U postgres -c "ALTER TABLE public.blueprint_orders DISABLE TRIGGER blueprint_orders_guard; UPDATE public.blueprint_orders SET created_at = now() - interval '$2' WHERE id = '$1'; ALTER TABLE public.blueprint_orders ENABLE TRIGGER blueprint_orders_guard;" >/dev/null; }

echo "== concurrency: a failed request sets an order aside while another attaches its session"
# "app" attaches as orderRepository.ts does; "unfiltered" leaves out the
# superseded_at filter, so only the trigger stands in the way.
supersede_sql() { echo "SET ROLE service_role; SELECT public.blueprint_supersede_unshown_order('$1', '$(hash "$2")');"; }
attach_sql() { echo "SET ROLE service_role; UPDATE public.blueprint_orders SET stripe_session_id = 'cs_$2', checkout_url = 'https://checkout.stripe.com/$2', session_expires_at = now() + interval '1 hour', updated_at = now() WHERE id = '$1' AND stripe_session_id IS NULL$3;"; }
for variant in app unfiltered; do
  FILTER=""; [ "$variant" = app ] && FILTER=" AND superseded_at IS NULL"
  for first in supersede attach; do
    for r in 1 2 3 4 5; do
      BROWSER="race-$variant-$first-$r"
      ID=$(open_order "$BROWSER" "$BROWSER" race-questionnaire)
      if [ "$first" = supersede ]; then
        ( held "$(supersede_sql "$ID" "$BROWSER")" & sleep 0.2; q -U postgres -c "$(attach_sql "$ID" "$BROWSER" "$FILTER")" || true; wait ) >/dev/null 2>&1
      else
        ( held "$(attach_sql "$ID" "$BROWSER" "$FILTER")" & sleep 0.2; q -U postgres -c "$(supersede_sql "$ID" "$BROWSER")" || true; wait ) >/dev/null 2>&1
      fi
    done
    WHERE="idempotency_key LIKE 'race-$variant-$first-%'"
    if [ "$first" = supersede ]; then
      expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_orders WHERE $WHERE AND superseded_at IS NOT NULL AND stripe_session_id IS NULL AND checkout_url IS NULL AND session_expires_at IS NULL")" "5" "$variant attach waiting on a supersede: set aside, no session attached"
    else
      expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_orders WHERE $WHERE AND superseded_at IS NULL AND checkout_url IS NOT NULL")" "5" "$variant attach first: shown, and the waiting supersede leaves it alone"
    fi
  done
done
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_orders WHERE idempotency_key LIKE 'race-%' AND superseded_at IS NOT NULL AND (stripe_session_id IS NOT NULL OR checkout_url IS NOT NULL OR session_expires_at IS NOT NULL)")" "0" "no superseded order has any session field, in any order"

echo "== concurrency: a late payment racing cleanup on a never-shown order, both orders"
paid_sql() { echo "SET ROLE service_role; SELECT public.blueprint_apply_stripe_fact($(paid_args "$1" "$2" "$3"));"; }
cleanup_sql="SET ROLE service_role; SELECT public.blueprint_cleanup_abandoned(1000);"
for r in 1 2 3; do
  ID=$(new_order "unshown-cleanup-first-$r"); age_order "$ID" "3 hours"
  ( held "$cleanup_sql" & sleep 0.2; fact "$(paid_args "evt_ucf_$r" "$ID" "ucf$r")"; wait ) >/dev/null
  ID=$(new_order "unshown-paid-first-$r"); age_order "$ID" "3 hours"
  ( held "$(paid_sql "evt_upf_$r" "$ID" "upf$r")" & sleep 0.2; q -U postgres -c "$cleanup_sql"; wait ) >/dev/null
done
expect "$(q -U postgres -c "SELECT string_agg(DISTINCT payment_status, ',') FROM public.blueprint_orders WHERE idempotency_key LIKE 'unshown-cleanup-first-%'")" "needs_review" "cleanup first: expired, then the late payment is held for review"
expect "$(q -U postgres -c "SELECT string_agg(DISTINCT payment_status, ',') FROM public.blueprint_orders WHERE idempotency_key LIKE 'unshown-paid-first-%'")" "paid" "payment first: paid, and the waiting cleanup leaves it alone"
q -U postgres -c "ALTER TABLE public.blueprint_orders DISABLE TRIGGER blueprint_orders_guard; UPDATE public.blueprint_orders SET created_at = now() - interval '2 days' WHERE idempotency_key LIKE 'unshown-%'; ALTER TABLE public.blueprint_orders ENABLE TRIGGER blueprint_orders_guard;" >/dev/null
q -U postgres -c "$cleanup_sql" >/dev/null
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_orders o JOIN public.blueprint_order_snapshots s ON s.order_id = o.id WHERE o.idempotency_key LIKE 'unshown-%' AND o.stripe_payment_intent_id IS NOT NULL")" "6" "every late payment is recorded and its snapshot kept, even after 24 hours"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_orders o LEFT JOIN public.blueprint_entitlements e ON e.order_id = o.id WHERE o.idempotency_key LIKE 'unshown-%' AND (e.state IS NOT NULL) <> (o.payment_status = 'paid')")" "0" "only a payment recorded before expiry grants eligibility"

echo "== concurrency: 16 claims of one paid order"
claim_sql() { echo "SET ROLE service_role; SELECT public.blueprint_claim_report('$1', '$(hash "$2")', false, 360) ->> '$3';"; }
paid_order() { local id; id=$(new_order "$1"); fact "$(paid_args "evt_$1" "$id" "$1")" >/dev/null; echo "$id"; }
ID=$(paid_order claims-0001)
RESULTS=$( (for _ in $(seq 16); do q -U postgres -c "$(claim_sql "$ID" browser-claims-0001 outcome)" | tail -1 & done; wait) | sort | uniq -c | tr -s ' ' | sed 's/^ //' | tr '\n' ',')
expect "$RESULTS" "1 claimed,15 refused," "exactly one claim wins"
expect "$(q -U postgres -c "SELECT attempts || ':' || status FROM public.blueprint_reports WHERE order_id = '$ID'")" "1:generating" "one counted attempt"

echo "== concurrency: 16 claims after an interrupted attempt"
q -U postgres -c "UPDATE public.blueprint_reports SET lease_expires_at = now() - interval '1 second' WHERE order_id = '$ID'" >/dev/null
RESULTS=$( (for _ in $(seq 16); do q -U postgres -c "$(claim_sql "$ID" browser-claims-0001 outcome)" | tail -1 & done; wait) | sort | uniq -c | tr -s ' ' | sed 's/^ //' | tr '\n' ',')
expect "$RESULTS" "1 claimed,15 refused," "exactly one recovery wins"
expect "$(q -U postgres -c "SELECT attempts || ':' || last_failure_code FROM public.blueprint_reports WHERE order_id = '$ID'")" "2:interrupted" "the second and last attempt"

echo "== concurrency: the same save delivered 8 times"
TOKEN=$(q -U postgres -c "SELECT claim_token FROM public.blueprint_reports WHERE order_id = '$ID'")
save_sql="SET ROLE service_role; SELECT public.blueprint_complete_report('$ID', '$TOKEN', '{\"report\":{}}', 1, 'm', 'p', gen_random_uuid(), '2.0.0', 1, 1);"
RESULTS=$( (for _ in $(seq 8); do q -U postgres -c "$save_sql" | tail -1 & done; wait) | sort | uniq -c | tr -s ' ' | sed 's/^ //' | tr '\n' ',')
expect "$RESULTS" "7 already_stored,1 stored," "stored once"

echo "== concurrency: a claim waiting on a refund, a dispute, or the payment itself"
for r in 1 2 3; do
  for kind in refund dispute; do
    ID=$(paid_order "claim-$kind-$r")
    ARGS=$([ "$kind" = refund ] && reversal_args "evt_c$kind$r" "$ID" "claim-$kind-$r" 500 false || reversal_args "evt_c$kind$r" "$ID" "claim-$kind-$r" 0 true)
    ( held "SET ROLE service_role; SELECT public.blueprint_apply_stripe_fact($ARGS);" & sleep 0.2; q -U postgres -c "$(claim_sql "$ID" "browser-claim-$kind-$r" state)"; wait ) >/dev/null
  done
  ID=$(new_order "claim-pay-$r")
  ( held "SET ROLE service_role; SELECT public.blueprint_apply_stripe_fact($(paid_args "evt_cp_$r" "$ID" "claim-pay-$r"));" & sleep 0.2; q -U postgres -c "$(claim_sql "$ID" "browser-claim-pay-$r" outcome)"; wait ) >/dev/null
done
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_reports r JOIN public.blueprint_orders o ON o.id = r.order_id WHERE o.idempotency_key LIKE 'claim-refund-%' OR o.idempotency_key LIKE 'claim-dispute-%'")" "0" "a claim that waited on a refund or dispute never starts"
expect "$(q -U postgres -c "SELECT count(*) FROM public.blueprint_reports r JOIN public.blueprint_orders o ON o.id = r.order_id WHERE o.idempotency_key LIKE 'claim-pay-%'")" "3" "a claim that waited on the payment does"

echo "== concurrency: a refund waiting on a claim"
ID=$(paid_order claim-first-1)
( held "$(claim_sql "$ID" browser-claim-first-1 outcome)" & sleep 0.2; fact "$(reversal_args evt_cf "$ID" claim-first-1 500 false)"; wait ) >/dev/null
expect "$(q -U postgres -c "SELECT public.blueprint_report_view('$(hash browser-claim-first-1)', '$ID', false) ->> 'state'")" "revoked" "the attempt may run, and its report will not be delivered"

echo "== rollback statements in the migration headers"
grep -E '^--   DROP ' "$REPORTS_MIGRATION" | sed 's/^--   //' | q -U postgres >/dev/null
grep -E '^--   DROP ' "$MIGRATION" | sed 's/^--   //' | q -U postgres >/dev/null
expect "$(q -U postgres -c "SELECT count(*) FROM pg_class WHERE relname LIKE 'blueprint_%' AND relkind = 'r'")" "0" "rollback removes every table"

[ "$FAIL" = 0 ] && echo "PASS" || { echo "FAIL"; exit 1; }
