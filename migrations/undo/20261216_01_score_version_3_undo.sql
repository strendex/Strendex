-- =============================================================================
-- UNDO of 20261216_01 (score version 3.0.0)
-- =============================================================================
--
-- WHEN TO USE IT
--   The migration finished, but the 3.0.0 dataset has NOT been activated.
--   A 3.0.0 draft dataset may exist; this deletes it.
--
-- WHEN NOT TO
--   * The migration failed partway: there is nothing to undo, it rolled itself back.
--   * The 3.0.0 dataset is active: this refuses. Roll the site back on Vercel and
--     leave the database alone; 2.0.0 works with the migration in place.
--
-- HOW
--   Paste the WHOLE file into the Supabase SQL Editor and run it once. It is one
--   transaction: it either does everything or changes nothing.
--   * Success: one row, starting "UNDONE", saying what was done.
--   * Refusal: an error starting "STOPPED, nothing was changed", saying why.
--
-- The two functions below are copied unchanged from 20260924_02 and 20260802_01,
-- and checked against production's fingerprints before anything is committed.
-- Tested by tests/sql/run-score-v3.sh.
-- =============================================================================

BEGIN;

-- Waits at most 10 seconds for running requests, then stops rather than hang.
SET LOCAL lock_timeout = '10s';

DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'submissions' AND column_name = 'sex'
  ) THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the 3.0.0 migration is not in this database, so there is nothing to undo.';
  END IF;
END $check$;

-- Nothing may be saved or activated between the checks and the end.
LOCK TABLE public.submissions, public.scoring_dataset_versions, public.blueprint_order_snapshots
  IN ACCESS EXCLUSIVE MODE;

DO $check$
DECLARE
  n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'active') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the 3.0.0 dataset is ACTIVE. Keep the migration. If the new site has a problem, roll the site back on Vercel instead.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND (lifecycle <> 'draft' OR frozen)) THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: a 3.0.0 dataset has already been frozen or retired. Keep the migration.';
  END IF;
  SELECT count(*) INTO n FROM public.submissions WHERE score_version = '3.0.0' OR sex IS NOT NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: % saved result(s) already use 3.0.0 or hold a sex. Keep the migration.', n;
  END IF;
  SELECT count(*) INTO n FROM public.blueprint_order_snapshots WHERE schema_version <> 1;
  IF n > 0 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: % Blueprint order(s) already use the 3.0.0 format. Keep the migration.', n;
  END IF;

  DELETE FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'draft';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('strendex.undo_drafts_deleted', n::text, false);
END $check$;

-- Rules, as they were.
ALTER TABLE public.blueprint_order_snapshots
  DROP CONSTRAINT blueprint_order_snapshots_schema_version_check,
  ADD CONSTRAINT blueprint_order_snapshots_schema_version_check CHECK (schema_version = 1);

ALTER TABLE public.submissions
  DROP CONSTRAINT endurance_seconds_range,
  DROP CONSTRAINT submissions_canonical_endurance_range,
  DROP CONSTRAINT submissions_dataset_kind_valid,
  DROP CONSTRAINT submissions_sex_by_version,
  DROP CONSTRAINT submissions_sex_valid;
ALTER TABLE public.submissions
  ADD CONSTRAINT endurance_seconds_range
    CHECK (endurance_seconds IS NULL OR (endurance_seconds >= 2400 AND endurance_seconds <= 28800)),
  ADD CONSTRAINT submissions_canonical_endurance_range
    CHECK (canonical_endurance_seconds IS NULL OR (canonical_endurance_seconds >= 3151 AND canonical_endurance_seconds <= 28800)),
  ADD CONSTRAINT submissions_dataset_kind_valid
    CHECK (dataset_kind IS NULL OR dataset_kind IN ('observed', 'legacy_mixed_provisional'));

ALTER TABLE public.scoring_dataset_versions
  DROP CONSTRAINT scoring_dataset_versions_female_valid,
  DROP CONSTRAINT scoring_dataset_versions_female_by_version,
  DROP CONSTRAINT scoring_dataset_versions_kind_valid;
ALTER TABLE public.scoring_dataset_versions
  ADD CONSTRAINT scoring_dataset_versions_kind_valid CHECK (kind IN ('observed', 'legacy_mixed_provisional'));

-- Saving a result: the function from 20260924_02. CREATE OR REPLACE keeps its grants.
CREATE OR REPLACE FUNCTION public.score_result_insert(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key         text := p_payload->>'idempotency_key';
  v_fingerprint text := p_payload->>'request_fingerprint';
  v_row         public.submissions%ROWTYPE;
  v_attempt     integer := 0;
  v_replayed    boolean := false;
BEGIN
  IF v_key IS NULL OR char_length(v_key) < 8 THEN
    RAISE EXCEPTION 'idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  IF v_fingerprint IS NULL OR v_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'request_fingerprint must be 64 lowercase hex characters'
      USING ERRCODE = '22023';
  END IF;

  -- Bounded loop: under READ COMMITTED a concurrent, not-yet-committed insert
  -- makes DO NOTHING skip AND the follow-up SELECT miss. Retry a few times
  -- rather than returning a false "not found".
  LOOP
    v_attempt := v_attempt + 1;

    INSERT INTO public.submissions (
      athlete_name,
      bodyweight,
      bench,
      squat,
      deadlift,
      endurance_seconds,
      total_lift,
      strength_ratio,
      strength_index,
      endurance_index,
      strength_percentile,
      endurance_percentile,
      hq_score,
      rank,
      tier,
      archetype,
      status,
      public_result_id,
      score_version,
      dataset_version_id,
      calculated_at,
      idempotency_key,
      visibility,
      provenance,
      verification_status,
      original_unit_system,
      original_run_distance,
      original_run_seconds,
      original_bodyweight,
      original_bench,
      original_squat,
      original_deadlift,
      canonical_endurance_seconds,
      dataset_sample_size,
      dataset_confidence,
      dataset_label,
      dataset_kind,
      request_fingerprint
    )
    VALUES (
      p_payload->>'athlete_name',
      (p_payload->>'bodyweight')::double precision,
      (p_payload->>'bench')::double precision,
      (p_payload->>'squat')::double precision,
      (p_payload->>'deadlift')::double precision,
      (p_payload->>'endurance_seconds')::integer,
      (p_payload->>'total_lift')::double precision,
      (p_payload->>'strength_ratio')::double precision,
      (p_payload->>'strength_index')::double precision,
      (p_payload->>'endurance_index')::double precision,
      (p_payload->>'strength_percentile')::double precision,
      (p_payload->>'endurance_percentile')::double precision,
      (p_payload->>'hq_score')::double precision,
      p_payload->>'tier',            -- legacy `rank` column holds the tier string
      p_payload->>'tier',
      p_payload->>'archetype',
      p_payload->>'status',
      p_payload->>'public_result_id',
      p_payload->>'score_version',
      (p_payload->>'dataset_version_id')::uuid,
      COALESCE((p_payload->>'calculated_at')::timestamptz, now()),
      v_key,
      p_payload->>'visibility',
      p_payload->>'provenance',
      p_payload->>'verification_status',
      p_payload->>'original_unit_system',
      p_payload->>'original_run_distance',
      (p_payload->>'original_run_seconds')::integer,
      -- Stored in original_unit_system, NOT converted. double precision is
      -- binary64, so the validated JavaScript number survives the round trip
      -- unchanged; no rounding happens on either side of this cast.
      (p_payload->>'original_bodyweight')::double precision,
      (p_payload->>'original_bench')::double precision,
      (p_payload->>'original_squat')::double precision,
      (p_payload->>'original_deadlift')::double precision,
      (p_payload->>'canonical_endurance_seconds')::integer,
      (p_payload->>'dataset_sample_size')::integer,
      p_payload->>'dataset_confidence',
      p_payload->>'dataset_label',
      p_payload->>'dataset_kind',
      v_fingerprint
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING * INTO v_row;

    IF FOUND THEN
      EXIT;
    END IF;

    -- The key already exists (or a concurrent insert has not committed yet).
    SELECT * INTO v_row
    FROM public.submissions
    WHERE idempotency_key = v_key;

    IF FOUND THEN
      -- A retry must describe the SAME submission. If it does not, the caller
      -- reused someone's key for different inputs: refuse, and leave the stored
      -- row exactly as it is. No UPDATE happens anywhere in this function.
      IF v_row.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
        RAISE EXCEPTION
          'STRENDEX_IDEMPOTENCY_CONFLICT: idempotency key reused with different request inputs'
          USING ERRCODE = 'P0409';
      END IF;

      v_replayed := true;
      EXIT;
    END IF;

    IF v_attempt >= 3 THEN
      RAISE EXCEPTION 'score_result_insert could not persist or locate the result'
        USING ERRCODE = 'P0002';
    END IF;

    PERFORM pg_sleep(0.05);
  END LOOP;

  RETURN jsonb_build_object(
    'replayed',                    v_replayed,
    'public_result_id',            v_row.public_result_id,
    'created_at',                  v_row.created_at,
    'calculated_at',               v_row.calculated_at,
    'athlete_name',                v_row.athlete_name,
    'hq_score',                    v_row.hq_score,
    'strength_index',              v_row.strength_index,
    'endurance_index',             v_row.endurance_index,
    'strength_percentile',         v_row.strength_percentile,
    'endurance_percentile',        v_row.endurance_percentile,
    'tier',                        v_row.tier,
    'archetype',                   v_row.archetype,
    'status',                      v_row.status,
    'visibility',                  v_row.visibility,
    'provenance',                  v_row.provenance,
    'verification_status',         v_row.verification_status,
    'score_version',               v_row.score_version,
    'dataset_version_id',          v_row.dataset_version_id,
    'dataset_sample_size',         v_row.dataset_sample_size,
    'dataset_confidence',          v_row.dataset_confidence,
    'dataset_label',               v_row.dataset_label,
    'dataset_kind',                v_row.dataset_kind,
    'canonical_endurance_seconds', v_row.canonical_endurance_seconds,
    -- Returned from the SAVED row so the caller verifies what Postgres actually
    -- stored rather than what it tried to write. On a replay these are the
    -- ORIGINAL row's values. parsePersistedResult reads them back; they
    -- deliberately never reach CanonicalResultView or a browser.
    'original_unit_system',        v_row.original_unit_system,
    'original_bodyweight',         v_row.original_bodyweight,
    'original_bench',              v_row.original_bench,
    'original_squat',              v_row.original_squat,
    'original_deadlift',           v_row.original_deadlift
  );
END;
$$;

-- Protecting frozen datasets: the function from 20260802_01.
CREATE OR REPLACE FUNCTION public.scoring_dataset_versions_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.frozen OR OLD.lifecycle <> 'draft' THEN
      RAISE EXCEPTION 'scoring dataset version % is immutable and cannot be deleted', OLD.id
        USING ERRCODE = '2F004';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.frozen THEN
    IF NEW.id                  IS DISTINCT FROM OLD.id
       OR NEW.label            IS DISTINCT FROM OLD.label
       OR NEW.kind             IS DISTINCT FROM OLD.kind
       OR NEW.score_version    IS DISTINCT FROM OLD.score_version
       OR NEW.strength_reference  IS DISTINCT FROM OLD.strength_reference
       OR NEW.endurance_reference IS DISTINCT FROM OLD.endurance_reference
       OR NEW.eligible_sample_size IS DISTINCT FROM OLD.eligible_sample_size
       OR NEW.source_counts    IS DISTINCT FROM OLD.source_counts
       OR NEW.dataset_hash     IS DISTINCT FROM OLD.dataset_hash
       OR NEW.confidence       IS DISTINCT FROM OLD.confidence
       OR NEW.created_at       IS DISTINCT FROM OLD.created_at
       OR NEW.frozen           IS DISTINCT FROM OLD.frozen
    THEN
      RAISE EXCEPTION 'scoring dataset version % is frozen; only lifecycle transitions are allowed', OLD.id
        USING ERRCODE = '2F004';
    END IF;
  END IF;

  -- Lifecycle may only move forward: draft -> active -> retired.
  IF OLD.lifecycle = 'retired' AND NEW.lifecycle <> 'retired' THEN
    RAISE EXCEPTION 'retired scoring dataset version % cannot be reactivated', OLD.id
      USING ERRCODE = '2F004';
  END IF;
  IF OLD.lifecycle = 'active' AND NEW.lifecycle = 'draft' THEN
    RAISE EXCEPTION 'active scoring dataset version % cannot return to draft', OLD.id
      USING ERRCODE = '2F004';
  END IF;

  IF NEW.lifecycle = 'active' AND NEW.activated_at IS NULL THEN
    NEW.activated_at := now();
  END IF;
  IF NEW.lifecycle = 'retired' AND NEW.retired_at IS NULL THEN
    NEW.retired_at := now();
  END IF;

  RETURN NEW;
END;
$$;

-- Columns. Both functions above no longer mention them.
ALTER TABLE public.submissions DROP COLUMN sex;
ALTER TABLE public.scoring_dataset_versions
  DROP COLUMN strength_reference_female,
  DROP COLUMN endurance_reference_female;

-- Column notes, as they were.
COMMENT ON COLUMN public.scoring_dataset_versions.kind IS
  'observed = governed approved public v2 results. legacy_mixed_provisional = pre-governance rows of unknown real/simulated origin; transitional bootstrap only, must be disclosed to users, never presented as verified.';
COMMENT ON COLUMN public.scoring_dataset_versions.dataset_hash IS
  'SHA-256 of buildDatasetHashPayload() in lib/scoring/core/hashing.ts: score version, dataset kind, eligible sample size, and both reference arrays sorted ascending. Re-verified on every load.';
COMMENT ON COLUMN public.submissions.canonical_endurance_seconds IS
  'Half-marathon-equivalent seconds (Riegel, exponent 1.06), server-computed from original_run_seconds and original_run_distance. Range 3151-28800 mirrors SUBMISSION_CANONICAL_ENDURANCE_SECONDS since 20260928_01. Dataset eligibility (4200-28800) is a separate, application-side bound.';
COMMENT ON COLUMN public.submissions.endurance_seconds IS
  'CANONICAL half-marathon-equivalent seconds, not the raw entered time. Written from canonical_endurance_seconds by score_result_insert. Range widened to 4200-28800 territory by 20260924_04; the 2400 floor is legacy and below the application minimum.';

-- Check the result before keeping it.
DO $verify$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.score_result_insert(jsonb)'::regprocedure) <> 'faa30f31c75a2bd63a68d19f778150ff'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.scoring_dataset_versions_guard()'::regprocedure) <> 'f0cdb3075ee33142fe3a1489e2319a2e' THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: a restored function is not identical to the original. Was the file pasted whole?';
  END IF;
  IF has_function_privilege('anon', 'public.score_result_insert(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.score_result_insert(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the permissions on score_result_insert are not as expected.';
  END IF;
END $verify$;

COMMIT;

SELECT format(
  'UNDONE. The 3.0.0 migration is fully reversed: 3 columns, 4 new rules and %s draft dataset(s) removed; 5 rules and 2 functions put back. No result was changed or deleted: %s submissions. Active 2.0.0 datasets: %s.',
  current_setting('strendex.undo_drafts_deleted'),
  (SELECT count(*) FROM public.submissions),
  (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active')
) AS result;
