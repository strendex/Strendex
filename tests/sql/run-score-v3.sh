#!/usr/bin/env bash
# Tests migration 20261216_01 (score version 3.0.0) and its undo in a throwaway local
# Postgres, on top of the real earlier migrations. Never connects to Supabase:
# the server it creates listens only on 127.0.0.1 and is deleted on exit.
#
#   tests/sql/run-score-v3.sh
#
# Needs initdb, pg_ctl, pg_dump and psql on PATH (Postgres 15 or later).

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
NEW="$ROOT/migrations/20261216_01_score_version_3.sql"
UNDO="$ROOT/migrations/undo/20261216_01_score_version_3_undo.sql"
PORT=${STRENDEX_TEST_PG_PORT:-54392}
DATA=$(mktemp -d "${TMPDIR:-/tmp}/strendex-pg.XXXXXX")
export LC_ALL=${LC_ALL:-en_US.UTF-8} LANG=${LANG:-en_US.UTF-8}
unset PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD PGSERVICE

cleanup() {
  pg_ctl -D "$DATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$DATA"
}
trap cleanup EXIT

q() { psql -X -q -At -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PORT" -U postgres -d postgres "$@"; }

initdb -D "$DATA" -U postgres --auth=trust -E UTF8 >/dev/null
pg_ctl -D "$DATA" -l "$DATA/server.log" -w -t 20 \
  -o "-c listen_addresses=127.0.0.1 -c port=$PORT -c unix_socket_directories=''" start >/dev/null

# The submissions table as it was before the first migration in this repo: the
# columns, names and rules those migrations say they expect to find.
q <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE TABLE public.submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  athlete_name text, bodyweight double precision, bench double precision, squat double precision,
  deadlift double precision, endurance_seconds integer, total_lift double precision, strength_ratio double precision,
  strength_index double precision, endurance_index double precision, strength_percentile double precision,
  endurance_percentile double precision, hq_score double precision, rank text, archetype text,
  status text NOT NULL DEFAULT 'pending',
  CONSTRAINT endurance_seconds_range CHECK (endurance_seconds IS NULL OR (endurance_seconds >= 2400 AND endurance_seconds <= 18000)),
  CONSTRAINT submissions_status_by_score CHECK (hq_score IS NULL OR (hq_score >= 90 AND status = 'pending') OR (hq_score < 90 AND status = 'approved')),
  CONSTRAINT submissions_hq_score_canonical_check CHECK (hq_score = greatest(0, least(100, round(0.5 * coalesce(strength_percentile, 0) + 0.5 * coalesce(endurance_percentile, 0)))))
);
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.submissions TO anon, authenticated, service_role;
CREATE FUNCTION public.set_canonical_hq_score() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER trg_set_canonical_hq_score BEFORE INSERT OR UPDATE OF strength_percentile, endurance_percentile
  ON public.submissions FOR EACH ROW EXECUTE FUNCTION public.set_canonical_hq_score();
SQL

echo "== earlier migrations"
for f in 20260604 20260802_01 20260802_02 20260802_03 20260924_01 20260924_02 20260924_03 20260924_04 20260928_01 \
         20260929_01 20260929_02 20260929_04 20261107_01 20261125_01 20261211_01; do
  OUT=$(q -f "$ROOT"/migrations/$f*.sql 2>&1) || { echo "$f: $OUT" | grep -E "ERROR" | head -3; exit 1; }
done
echo "applied"

FAIL=0
expect() { if [ "$1" = "$2" ]; then echo "ok: $3"; else echo "FAILED: $3 (got '$1', want '$2')"; FAIL=1; fi; }
# "ok", or the name of the rule (or the message) that refused the statement.
try() { local out; if out=$(q -c "$1" 2>&1); then echo ok; else echo "$out" | grep -oE 'constraint "[a-z0-9_]+"|ABORT: [^.]*|is frozen' | head -1 | sed -E 's/constraint "(.*)"/\1/'; fi; }

echo "== it refuses to run while the public can read submissions"
expect "$(q -f "$NEW" 2>&1 | grep -oE 'ABORT: a public role can read submissions' | head -1)" "ABORT: a public role can read submissions" "stops before adding sex"
expect "$(q -c "SELECT count(*) FROM information_schema.columns WHERE table_name = 'submissions' AND column_name = 'sex'")" "0" "and changes nothing"
q -c "SET strendex.confirm_rankings_server_rendered = 'yes'" -f "$ROOT"/migrations/20260929_03*.sql >/dev/null

# A 2.0.0 dataset, result and order from before this migration.
REF="(SELECT array_agg(i::float8) FROM generate_series(1, 40) i)"
dataset() { # id version kind female-strength female-endurance hash-character
  echo "INSERT INTO public.scoring_dataset_versions (id, label, score_version, kind, strength_reference, endurance_reference, eligible_sample_size, dataset_hash, confidence$4) VALUES ('$1', 'set $6', '$2', '$3', $REF, $REF, 40, repeat('$6', 64), 'provisional'$5)"
}
OLD_SET=11111111-1111-4111-8111-111111111111
NEW_SET=33333333-3333-4333-8333-333333333333
save() { # key version dataset kind seconds sex-json
  echo "SELECT public.score_result_insert(jsonb_build_object('idempotency_key', '$1', 'request_fingerprint', repeat('a', 64), 'public_result_id', 'res_$1_000000000000', 'athlete_name', 'Test', 'bodyweight', 80, 'bench', 80, 'squat', 110, 'deadlift', 140, 'total_lift', 330, 'strength_ratio', 4.13, 'strength_index', 50, 'endurance_index', 50, 'strength_percentile', 50, 'endurance_percentile', 50, 'hq_score', 50, 'tier', 'INTERMEDIATE', 'archetype', 'BALANCED HYBRID', 'status', 'approved', 'visibility', 'private', 'provenance', 'self_reported', 'verification_status', 'unverified', 'score_version', '$2', 'dataset_version_id', '$3', 'dataset_label', 'set', 'dataset_kind', '$4', 'dataset_sample_size', 40, 'dataset_confidence', 'provisional', 'original_unit_system', 'kg', 'original_run_distance', '5k', 'original_run_seconds', 1500, 'original_bodyweight', 80, 'original_bench', 80, 'original_squat', 110, 'original_deadlift', 140, 'canonical_endurance_seconds', $5, 'endurance_seconds', $5) || '$6'::jsonb)"
}
ORDER() { # number schema-version snapshot
  echo "WITH o AS (INSERT INTO public.blueprint_orders (browser_token_hash, idempotency_key, request_fingerprint, livemode, amount_cents, currency) VALUES (repeat('$1', 64), 'order-$1-key', repeat('$1', 64), false, 500, 'usd') RETURNING id) INSERT INTO public.blueprint_order_snapshots (order_id, schema_version, snapshot) SELECT id, $2, '$3' FROM o"
}
q -c "$(dataset $OLD_SET 2.0.0 legacy_mixed_provisional '' '' 1)"
q -c "UPDATE public.scoring_dataset_versions SET frozen = true, lifecycle = 'active' WHERE id = '$OLD_SET'"
q -c "$(save before-key 2.0.0 $OLD_SET legacy_mixed_provisional 6900 '{}')" >/dev/null
ORDER_TRY=$(try "$(ORDER 1 1 '{"benchmark":{"bodyweightKg":80}}')")
expect "$ORDER_TRY" "ok" "a 2.0.0 order exists before the migration"
BEFORE=$(q -c "SELECT md5(string_agg(s::text, '|')) FROM public.submissions s")
BEFORE_SET=$(q -c "SELECT md5(string_agg(d::text, '|')) FROM public.scoring_dataset_versions d")

echo "== undo, before the 3.0.0 dataset is active"
FC=", strength_reference_female, endurance_reference_female"
# One request holding the whole file, as the Supabase SQL Editor sends it.
undo() { q -c "$(cat "$UNDO")" 2>&1 || true; }
# Everything pg_dump knows, minus the random token newer versions print.
whole() { pg_dump -h 127.0.0.1 -p "$PORT" -U postgres -d postgres | grep -vE '^.(un)?restrict ' | md5sum_; }
md5sum_() { python3 -c 'import hashlib, sys; print(hashlib.md5(sys.stdin.buffer.read()).hexdigest())'; }
expect "$(undo | grep -o 'STOPPED, nothing was changed: the 3.0.0 migration is not in this database')" "STOPPED, nothing was changed: the 3.0.0 migration is not in this database" "refuses when there is nothing to undo"
UNTOUCHED=$(whole)
q -f "$NEW" >/dev/null
q -c "$(dataset $NEW_SET 3.0.0 modelled_public "$FC" ", $REF, $REF" 3)"
MIGRATED=$(whole)
# A missing line must be caught by the file's own check, and change nothing.
expect "$(q -c "$(grep -v 'v_replayed := true;' "$UNDO")" 2>&1 | grep -o 'a restored function is not identical')" "a restored function is not identical" "a damaged copy of the file is refused"
expect "$(whole)" "$MIGRATED" "and changes nothing"
undo | grep UNDONE || true
expect "$(whole)" "$UNTOUCHED" "with a draft: every row, rule, function, permission and note is back exactly"
q -f "$NEW" >/dev/null
expect "$(undo | grep -oE 'and [0-9]+ draft')" "and 0 draft" "without a draft: works too"
expect "$(whole)" "$UNTOUCHED" "and everything is back exactly"

echo "== migration 20261216_01"
q -f "$NEW" >/dev/null
echo "applied"
expect "$(q -f "$NEW" 2>&1 | grep -c 'ABORT')" "1" "a second run stops"

echo "== everything from before is untouched, and 2.0.0 still works"
expect "$(q -c "SELECT md5(string_agg(left(s::text, length(s::text) - 2) || ')', '|')) FROM public.submissions s")" "$BEFORE" "the old result is the same, with sex empty"
expect "$(q -c "SELECT md5(string_agg(left(d::text, length(d::text) - 3) || ')', '|')) FROM public.scoring_dataset_versions d")" "$BEFORE_SET" "the old dataset is the same"
expect "$(try "$(save after-key-2 2.0.0 $OLD_SET legacy_mixed_provisional 6900 '{}')")" "ok" "a 2.0.0 result still saves"
expect "$(try "$(save range-key-2 2.0.0 $OLD_SET legacy_mixed_provisional 1500 '{}')")" "endurance_seconds_range" "5K seconds are refused on a 2.0.0 result"

echo "== 3.0.0 datasets"
expect "$(try "$(dataset $NEW_SET 3.0.0 modelled_public '' '' 3)")" "scoring_dataset_versions_female_by_version" "a 3.0.0 dataset needs women's values"
expect "$(try "$(dataset $NEW_SET 2.0.0 observed "$FC" ", $REF, $REF" 3)")" "scoring_dataset_versions_female_by_version" "a 2.0.0 dataset may not have them"
expect "$(try "$(dataset $NEW_SET 3.0.0 modelled_public "$FC" ", $REF, '{}'" 3)")" "scoring_dataset_versions_female_valid" "an empty array is refused"
expect "$(try "$(dataset $NEW_SET 3.0.0 modelled_public "$FC" ", $REF, array_fill(101::float8, ARRAY[40])" 3)")" "scoring_dataset_versions_female_valid" "values stay inside 0-100"
expect "$(try "$(dataset $NEW_SET 3.0.0 modelled_public "$FC" ", $REF, $REF" 3)")" "ok" "a complete one saves"
expect "$(try "UPDATE public.scoring_dataset_versions SET frozen = true, lifecycle = 'active' WHERE id = '$NEW_SET'")" "ok" "it activates beside the 2.0.0 one"
expect "$(q -c "SELECT count(*) FROM public.scoring_dataset_versions WHERE lifecycle = 'active'")" "2" "both versions have an active dataset"
expect "$(try "UPDATE public.scoring_dataset_versions SET strength_reference_female = array_fill(5::float8, ARRAY[40]) WHERE id = '$NEW_SET'")" "is frozen" "women's values cannot change once frozen"

echo "== 3.0.0 results"
expect "$(try "$(save new-key-01 3.0.0 $NEW_SET modelled_public 1500 '{}')")" "submissions_sex_by_version" "sex is required"
expect "$(try "$(save new-key-02 3.0.0 $NEW_SET modelled_public 1500 '{"sex":"other"}')")" "submissions_sex_valid" "only male or female"
expect "$(try "$(save new-key-03 3.0.0 $NEW_SET modelled_public 6900 '{"sex":"female"}')")" "endurance_seconds_range" "half-marathon seconds are refused"
expect "$(try "$(save new-key-04 3.0.0 $NEW_SET modelled_public 1500 '{"sex":"female"}')")" "ok" "a complete one saves"
expect "$(q -c "SELECT sex FROM public.submissions WHERE idempotency_key = 'new-key-04'")" "female" "sex is stored"
expect "$(q -c "$(save new-key-04 3.0.0 $NEW_SET modelled_public 1500 '{"sex":"female"}') ->> 'replayed'")" "true" "a retry returns the same result"
expect "$(q -c "SELECT has_function_privilege('anon', 'public.score_result_insert(jsonb)', 'EXECUTE') OR has_table_privilege('anon', 'public.submissions', 'SELECT')")" "f" "the public can neither save nor read"

echo "== orders"
expect "$(try "$(ORDER 2 1 '{"benchmark":{"bodyweightKg":80}}')")" "ok" "a snapshot without sex is version 1"
expect "$(try "$(ORDER 3 2 '{"benchmark":{"sex":"male"}}')")" "ok" "a snapshot with sex is version 2"
expect "$(try "$(ORDER 4 1 '{"benchmark":{"sex":"male"}}')")" "blueprint_order_snapshots_schema_version_check" "sex in a version 1 snapshot is refused"

echo "== undo, once 3.0.0 is active"
NOW=$(whole)
expect "$(undo | grep -o 'the 3.0.0 dataset is ACTIVE')" "the 3.0.0 dataset is ACTIVE" "refuses"
expect "$(whole)" "$NOW" "and changes nothing"
q -c "UPDATE public.scoring_dataset_versions SET lifecycle = 'retired' WHERE id = '$NEW_SET'"
expect "$(undo | grep -o 'already been frozen or retired')" "already been frozen or retired" "refuses after it is retired"
q -c "SET session_replication_role = replica; DELETE FROM public.scoring_dataset_versions WHERE id = '$NEW_SET'"
expect "$(undo | grep -oE '[0-9]+ saved result')" "1 saved result" "refuses while a 3.0.0 result exists"
q -c "SET session_replication_role = replica; DELETE FROM public.submissions WHERE score_version = '3.0.0'"
expect "$(undo | grep -oE '[0-9]+ Blueprint order')" "1 Blueprint order" "refuses while a 3.0.0 order exists"

[ "$FAIL" = 0 ] && echo "PASS" || { echo "FAIL"; exit 1; }
