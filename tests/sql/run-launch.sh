#!/usr/bin/env bash
# Rehearses docs/launch-runbook.md steps 2, 3 and 5 with the exact files the
# runbook pastes, in launch order, in a throwaway local Postgres on top of the
# real earlier migrations. Never connects to Supabase: the server it creates
# listens only on 127.0.0.1 and is deleted on exit.
#
#   tests/sql/run-launch.sh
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
         20260929_01 20260929_02 20260929_04 20261107_01 20261125_01; do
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


L="$ROOT/migrations/launch"
LINKS="$ROOT/migrations/20261211_01_blueprint_order_links.sql"
# The SQL Editor sends a pasted file as one request.
editor() { q -c "$(cat "$1")" 2>&1 || true; }
verdict() { editor "$1" | head -1 | cut -d'|' -f1 | cut -c1-3; }

echo "== step 3a before step 2 is refused"
expect "$(q -f "$L/create_3.0.0_draft_dataset.sql" 2>&1 | grep -o 'the 3.0.0 migration (20261216_01) is not applied yet')" "the 3.0.0 migration (20261216_01) is not applied yet" "draft refused before the migration"
expect "$(q -c "SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0'")" "0" "and nothing was created"

echo "== step 2: migration, then its check"
expect "$(verdict "$L/check_3.0.0_migration.sql")" "PRO" "the check says PROBLEM before the migration"
editor "$NEW" >/dev/null
expect "$(verdict "$L/check_3.0.0_migration.sql")" "OK:" "the check says OK after it"

echo "== step 3a: create the draft with scripts/launch/create-draft-dataset.sh"
# The script as written, except: its login folder is a local one, its psql is the
# one on PATH, and the production-target check (which would refuse 127.0.0.1) is skipped.
FAKE="$DATA/fake-backups"; mkdir -p "$FAKE"
printf '[strendexprod]\nhost=127.0.0.1\nport=%s\ndbname=postgres\nuser=postgres\n' "$PORT" > "$FAKE/.pg_service.conf"
: > "$FAKE/.pgpass"; chmod 600 "$FAKE/.pgpass" "$FAKE/.pg_service.conf"
sed -e "s|^DIR=.*|DIR=$FAKE|" -e "s|^PGB=.*|PGB=$(dirname "$(command -v psql)")|" \
    -e "s|^SQL=.*|SQL=$L/create_3.0.0_draft_dataset.sql|" \
    -e "s|^python3 - .*<<'PY'.*|cat >/dev/null <<'PY'|" \
    "$ROOT/scripts/launch/create-draft-dataset.sh" > "$DATA/create.sh"
expect "$(bash "$DATA/create.sh" 2>&1 | tail -1)" "DRAFT CREATED" "draft created"
expect "$(bash "$DATA/create.sh" 2>&1 | tail -3 | tr '\n' ' ')" "STOPPED, nothing was changed: a 3.0.0 dataset already exists. Do not run this again: go to step 3b (check it). Nothing was changed. FAILED " "the script refuses a second run and says FAILED"
# The real script refuses a login that is not production.
expect "$(HOME="$DATA/fakehome" bash -c 'mkdir -p "$HOME/strendex-backups" && cp "$0"/.pg_service.conf "$0"/.pgpass "$HOME/strendex-backups/" && bash "$1"' "$FAKE" "$ROOT/scripts/launch/create-draft-dataset.sh" 2>&1 | tail -2 | tr '\n' ' ')" "The saved login does not point at production. FAILED " "the real script refuses a non-production login"
expect "$(q -f "$L/create_3.0.0_draft_dataset.sql" 2>&1 | grep -o 'a 3.0.0 dataset already exists')" "a 3.0.0 dataset already exists" "a second run is refused"
expect "$(q -c "SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0'")" "1" "still one draft"
expect "$(q -c "SELECT md5(strength_reference::text) || md5(endurance_reference::text) || md5(strength_reference_female::text) || md5(endurance_reference_female::text) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0'")" "63e4bcd90c94068a69d831cfd5ba12f99707ee98a0f837d024e84007f4e62d9f2e4506e6325d82734bc28fba982ba762b5d055ddf1ebba14481fb21774d55ad8" "the numbers are exactly staging's"

echo "== step 3b: check"
expect "$(verdict "$L/check_3.0.0_draft_dataset.sql")" "OK:" "the draft check says OK"

echo "== undo still works while 3.0.0 is a draft (then redo 2 and 3a)"
expect "$(editor "$UNDO" | grep -c UNDONE)" "1" "undo with a draft"
editor "$NEW" >/dev/null
q -f "$L/create_3.0.0_draft_dataset.sql" >/dev/null

echo "== step 3c: activate"
expect "$(editor "$L/activate_3.0.0_dataset.sql" | grep -c ACTIVATED)" "1" "activated"
expect "$(q -c "SELECT string_agg(score_version, ',' ORDER BY score_version) FROM public.scoring_dataset_versions WHERE lifecycle = 'active'")" "2.0.0,3.0.0" "2.0.0 and 3.0.0 both active"
expect "$(editor "$L/activate_3.0.0_dataset.sql" | grep -o '3.0.0 is already active')" "3.0.0 is already active" "a second run is refused"
expect "$(verdict "$L/check_3.0.0_draft_dataset.sql")" "PRO" "the draft check now says PROBLEM (it is no longer a draft)"
expect "$(editor "$UNDO" | grep -o 'the 3.0.0 dataset is ACTIVE')" "the 3.0.0 dataset is ACTIVE" "undo now refuses"

echo "== step 4: a 2.0.0 result still saves"
expect "$(try "$(save launch-key-2 2.0.0 $OLD_SET legacy_mixed_provisional 6900 '{}')")" "ok" "2.0.0 save"

echo "== step 5: saved links, then their check"
expect "$(verdict "$L/check_order_links.sql")" "PRO" "the check says PROBLEM before"
expect "$(editor "$LINKS" | grep -c ERROR)" "0" "20261211_01 applies on top of 3.0.0"
expect "$(verdict "$L/check_order_links.sql")" "OK:" "the check says OK after"

echo "== step 6: a 3.0.0 result saves with sex"
NEWID=$(q -c "SELECT id FROM public.scoring_dataset_versions WHERE score_version = '3.0.0'")
expect "$(try "$(save launch-key-3 3.0.0 $NEWID modelled_public 1500 '{"sex":"female"}')")" "ok" "3.0.0 save"
q -c "UPDATE public.submissions SET athlete_name = 'ZZ Launch check 3.0' WHERE idempotency_key = 'launch-key-3'" >/dev/null
expect "$(editor "$L/check_launch_score.sql" | head -1 | cut -d'|' -f2-4)" "ZZ Launch check 3.0|3.0.0|female" "the launch-score check shows it"

[ "$FAIL" = 0 ] && echo "ALL LAUNCH CHECKS PASSED" || { echo "SOME LAUNCH CHECKS FAILED"; exit 1; }
