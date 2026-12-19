#!/usr/bin/env bash
# LAUNCH STEP 3a (docs/launch-runbook.md): create the DRAFT 3.0.0 dataset in
# PRODUCTION from migrations/launch/create_3.0.0_draft_dataset.sql.
#
#   bash ~/strendex-blueprint/scripts/launch/create-draft-dataset.sh
#
# Uses the same saved production login as the backup
# (~/strendex-backups/.pg_service.conf + .pgpass). Prints no secret.
# The SQL file is one transaction with its own checks: it creates exactly the
# staging dataset or nothing. The last line says DRAFT CREATED or FAILED.
set -euo pipefail
umask 077

PGB=/opt/homebrew/opt/postgresql@17/bin
DIR="$HOME/strendex-backups"
REF=rgnwrlivldzqeaxhhvet
SQL="$(cd "$(dirname "$0")/../.." && pwd)/migrations/launch/create_3.0.0_draft_dataset.sql"
SHA=e1aacc8a1ede59dda3a1adf3e915f2ec3651765763462fad069f3b58abd0d910
export PGSERVICEFILE="$DIR/.pg_service.conf" PGPASSFILE="$DIR/.pgpass" PGSERVICE=strendexprod
unset PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD PGOPTIONS DATABASE_URL

fail() { echo "$1"; echo "FAILED"; exit 1; }

[ -f "$SQL" ] || fail "Cannot find $SQL"
[ "$(shasum -a 256 "$SQL" | awk '{print $1}')" = "$SHA" ] || fail "The SQL file is not the reviewed one (its fingerprint changed)."
[ -f "$PGSERVICEFILE" ] && [ -f "$PGPASSFILE" ] || fail "Production login not saved. Run the backup first (step 1)."

python3 - "$PGSERVICEFILE" "$REF" <<'PY' || fail "The saved login does not point at production."
import configparser, sys
cfg = configparser.ConfigParser(); cfg.read(sys.argv[1]); s = cfg["strendexprod"]; ref = sys.argv[2]
host, user, port = s.get("host", ""), s.get("user", ""), s.get("port", "")
ok = (host == f"db.{ref}.supabase.co" and user == "postgres") or (host.endswith(".pooler.supabase.com") and user == f"postgres.{ref}")
if not ok or port != "5432" or "rnifjhxnxopyrueakxpz" in host + user:
    sys.exit(3)
print(f"Target checked: PRODUCTION ({ref})")
PY

echo "Creating the draft (about 30 seconds)..."
if OUT=$("$PGB/psql" -X -w -v ON_ERROR_STOP=1 -At -F ' | ' -f "$SQL" 2>&1); then
  printf '%s\n' "$OUT" | grep -E '^CREATED DRAFT' || fail "The SQL finished but printed no CREATED DRAFT row."
  echo "DRAFT CREATED"
else
  printf '%s\n' "$OUT" | grep -E 'ERROR|STOPPED' | sed -E 's/^.*ERROR: +//' | head -3
  fail "Nothing was changed."
fi
