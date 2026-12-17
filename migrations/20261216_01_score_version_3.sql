-- =============================================================================
-- 20261216_01 — Make room for score version 3.0.0        (FORWARD MIGRATION)
-- =============================================================================
--
-- Applied to staging (rnifjhxnxopyrueakxpz) on 2026-12-17. NOT applied to
-- production: the owner runs it there. Tested on a throwaway local Postgres: tests/sql/run-score-v3.sh.
--
-- Nothing switches over when this runs. The site keeps scoring with 2.0.0, and
-- every stored result, dataset and order stays exactly as it is.
--
-- WHAT 3.0.0 NEEDS
--   * Sex, because it ranks within sex. Rows saved before it stay NULL.
--   * Two more reference arrays, for women. The existing two hold men's values
--     in a 3.0.0 dataset.
--   * Run times stored as 5K seconds (600-6600), not half-marathon seconds.
--   * A dataset kind that says the group is a model built from public data.
--   * Blueprint order snapshots with sex in them (schema version 2).
--
-- WHAT CHANGES
--   scoring_dataset_versions   kind also allows 'modelled_public'; columns
--                              strength_reference_female and
--                              endurance_reference_female; their checks; the
--                              guard function also protects them once frozen.
--   submissions                column sex; dataset_kind also allows
--                              'modelled_public'; the two run-seconds checks
--                              depend on score_version (2.0.0's are unchanged).
--   score_result_insert        also stores sex when it is sent.
--   blueprint_order_snapshots  schema_version may be 1 or 2.
--
-- APPLY ORDER
--   This file first. The code now live works before and after it. Then, when
--   3.0.0 is approved to go live:
--     1. scripts/createModelledDatasetVersion.ts creates the draft dataset.
--     2. Activate it (2.0.0's dataset can stay active at the same time: only
--        one dataset PER score version may be active):
--          UPDATE public.scoring_dataset_versions
--             SET frozen = true, lifecycle = 'active'
--           WHERE score_version = '3.0.0' AND lifecycle = 'draft'
--             AND dataset_hash = '<hash the script printed>';
--     3. Deploy the code that sets SCORE_VERSION to 3.0.0.
--     4. Once that is verified, retire the old dataset. It is kept, not deleted,
--        because old results and paid Blueprints are rebuilt from it:
--          UPDATE public.scoring_dataset_versions
--             SET lifecycle = 'retired'
--           WHERE score_version = '2.0.0' AND label = '2026-10 provisional legacy'
--             AND lifecycle = 'active';
--
-- PRIVACY
--   sex is personal data. Section 0 stops if the public roles can read
--   submissions (they lost that in 20260929_03).
--
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Preconditions. Read-only. Any surprise stops the migration.
-- -----------------------------------------------------------------------------

DO $pre$
DECLARE
  v record;
  v_def text;
BEGIN
  FOR v IN
    SELECT * FROM (VALUES
      ('public.scoring_dataset_versions', 'scoring_dataset_versions_kind_valid', 'legacy_mixed_provisional'),
      ('public.submissions', 'submissions_dataset_kind_valid', 'legacy_mixed_provisional'),
      ('public.submissions', 'submissions_canonical_endurance_range', 'canonical_endurance_seconds >= \(?3151[^0-9].*canonical_endurance_seconds <= \(?28800[^0-9]'),
      ('public.submissions', 'endurance_seconds_range', 'endurance_seconds >= \(?2400[^0-9].*endurance_seconds <= \(?28800[^0-9]'),
      ('public.blueprint_order_snapshots', 'blueprint_order_snapshots_schema_version_check', 'schema_version = 1\)')
    ) AS t(tbl, name, expected)
  LOOP
    SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
    WHERE conname = v.name AND conrelid = to_regclass(v.tbl) AND contype = 'c';
    IF v_def IS NULL THEN
      RAISE EXCEPTION 'ABORT: CHECK % not found on %. It may exist under another name. Inspect before running.', v.name, v.tbl;
    END IF;
    IF v_def !~ v.expected OR v_def ~ 'modelled_public' THEN
      RAISE EXCEPTION 'ABORT: % is not the expected definition. Live definition: %', v.name, v_def;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND ((table_name = 'submissions' AND column_name = 'sex')
        OR (table_name = 'scoring_dataset_versions' AND column_name LIKE '%\_reference\_female'))
  ) THEN
    RAISE EXCEPTION 'ABORT: a column this migration adds already exists. Inspect it rather than adopting it.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.submissions WHERE score_version = '3.0.0')
     OR EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0') THEN
    RAISE EXCEPTION 'ABORT: rows for score version 3.0.0 already exist.';
  END IF;

  IF to_regprocedure('public.score_result_insert(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'ABORT: score_result_insert(jsonb) not found.';
  END IF;

  IF has_table_privilege('anon', 'public.submissions', 'SELECT')
     OR has_table_privilege('authenticated', 'public.submissions', 'SELECT') THEN
    RAISE EXCEPTION 'ABORT: a public role can read submissions, so sex would be public. Apply 20260929_03 first.';
  END IF;
END $pre$;

-- -----------------------------------------------------------------------------
-- 1. Reference datasets
-- -----------------------------------------------------------------------------

ALTER TABLE public.scoring_dataset_versions
  ADD COLUMN strength_reference_female  double precision[],
  ADD COLUMN endurance_reference_female double precision[];

ALTER TABLE public.scoring_dataset_versions
  DROP CONSTRAINT scoring_dataset_versions_kind_valid;
ALTER TABLE public.scoring_dataset_versions
  ADD CONSTRAINT scoring_dataset_versions_kind_valid
  CHECK (kind IN ('observed', 'legacy_mixed_provisional', 'modelled_public'));

-- Split by sex in 3.0.0, never in 2.0.0. cardinality, not array_length: it is 0
-- for an empty array, where array_length is NULL and would pass.
ALTER TABLE public.scoring_dataset_versions
  ADD CONSTRAINT scoring_dataset_versions_female_by_version CHECK (
    CASE
      WHEN score_version = '2.0.0' THEN
        strength_reference_female IS NULL AND endurance_reference_female IS NULL
      WHEN score_version = '3.0.0' THEN
        strength_reference_female IS NOT NULL AND endurance_reference_female IS NOT NULL
      ELSE (strength_reference_female IS NULL) = (endurance_reference_female IS NULL)
    END
  ),
  ADD CONSTRAINT scoring_dataset_versions_female_valid CHECK (
    strength_reference_female IS NULL
    OR (
      cardinality(strength_reference_female) = eligible_sample_size
      AND cardinality(endurance_reference_female) = eligible_sample_size
      AND array_position(strength_reference_female, NULL) IS NULL
      AND array_position(endurance_reference_female, NULL) IS NULL
      AND 0 <= ALL (strength_reference_female) AND 100 >= ALL (strength_reference_female)
      AND 0 <= ALL (endurance_reference_female) AND 100 >= ALL (endurance_reference_female)
    )
  );

-- The text of 20260802_01 with the two new columns added to the frozen list.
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
       OR NEW.strength_reference_female  IS DISTINCT FROM OLD.strength_reference_female
       OR NEW.endurance_reference_female IS DISTINCT FROM OLD.endurance_reference_female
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

COMMENT ON COLUMN public.scoring_dataset_versions.strength_reference_female IS
  'Women''s values when results are ranked within sex (3.0.0); strength_reference then holds men''s. NULL for 2.0.0, which had one group.';
COMMENT ON COLUMN public.scoring_dataset_versions.kind IS
  'observed = governed approved public results. legacy_mixed_provisional = pre-governance rows of unknown real/simulated origin; must be disclosed, never presented as verified. modelled_public = built from public competition results and published studies (scripts/scoring-dataset); not a list of Strendex users and never presented as one.';
COMMENT ON COLUMN public.scoring_dataset_versions.dataset_hash IS
  'SHA-256 of buildDatasetHashPayload() in lib/scoring/core/hashing.ts: score version, dataset kind, eligible sample size, and every reference array sorted ascending. Re-verified on every load.';

-- -----------------------------------------------------------------------------
-- 2. Results
-- -----------------------------------------------------------------------------

ALTER TABLE public.submissions ADD COLUMN sex text;

ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_sex_valid
  CHECK (sex IS NULL OR sex IN ('male', 'female')) NOT VALID,
  ADD CONSTRAINT submissions_sex_by_version
  CHECK (score_version IS DISTINCT FROM '3.0.0' OR sex IS NOT NULL) NOT VALID;

ALTER TABLE public.submissions DROP CONSTRAINT submissions_dataset_kind_valid;
ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_dataset_kind_valid CHECK (
    dataset_kind IS NULL
    OR dataset_kind IN ('observed', 'legacy_mixed_provisional', 'modelled_public')
  ) NOT VALID;

-- Both columns receive the same number. 3.0.0 stores 5K seconds; the range is
-- the endurance scale itself (FIVE_K_SECONDS_V3 in lib/scoring/core/v3/endurance.ts).
ALTER TABLE public.submissions DROP CONSTRAINT submissions_canonical_endurance_range;
ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_canonical_endurance_range CHECK (
    canonical_endurance_seconds IS NULL
    OR CASE
         WHEN score_version = '3.0.0' THEN canonical_endurance_seconds BETWEEN 600 AND 6600
         ELSE canonical_endurance_seconds BETWEEN 3151 AND 28800
       END
  ) NOT VALID;

ALTER TABLE public.submissions DROP CONSTRAINT endurance_seconds_range;
ALTER TABLE public.submissions
  ADD CONSTRAINT endurance_seconds_range CHECK (
    endurance_seconds IS NULL
    OR CASE
         WHEN score_version = '3.0.0' THEN endurance_seconds BETWEEN 600 AND 6600
         ELSE endurance_seconds BETWEEN 2400 AND 28800
       END
  ) NOT VALID;

ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_sex_valid;
ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_sex_by_version;
ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_dataset_kind_valid;
ALTER TABLE public.submissions VALIDATE CONSTRAINT submissions_canonical_endurance_range;
ALTER TABLE public.submissions VALIDATE CONSTRAINT endurance_seconds_range;

COMMENT ON COLUMN public.submissions.sex IS
  'male or female, as the athlete entered it, so they are ranked within sex. Required from score version 3.0.0. NULL on every earlier row: it was never asked, and is never guessed.';
COMMENT ON COLUMN public.submissions.canonical_endurance_seconds IS
  'The run converted by the server to one distance: half-marathon seconds in 2.0.0 (3151-28800), 5K seconds in 3.0.0 (600-6600). Never compare the two.';
COMMENT ON COLUMN public.submissions.endurance_seconds IS
  'The same number as canonical_endurance_seconds, not the entered time. Unit depends on score_version.';

-- -----------------------------------------------------------------------------
-- 3. Saving a result. The text of 20260924_02 plus sex. CREATE OR REPLACE keeps
--    the existing grants; they are repeated so the state is explicit.
-- -----------------------------------------------------------------------------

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
      sex,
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
      p_payload->>'sex',             -- NULL for a version that does not ask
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

REVOKE ALL ON FUNCTION public.score_result_insert(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.score_result_insert(jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.score_result_insert(jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Blueprint orders: a snapshot that carries sex is schema version 2. Stored
--    snapshots stay version 1 and stay readable.
-- -----------------------------------------------------------------------------

ALTER TABLE public.blueprint_order_snapshots
  DROP CONSTRAINT blueprint_order_snapshots_schema_version_check;
ALTER TABLE public.blueprint_order_snapshots
  ADD CONSTRAINT blueprint_order_snapshots_schema_version_check
  CHECK (
    schema_version = CASE WHEN snapshot #> '{benchmark,sex}' IS NULL THEN 1 ELSE 2 END
  );

COMMIT;

-- =============================================================================
-- 5. READ-ONLY CHECK — run after applying
-- =============================================================================
-- SELECT conrelid::regclass, conname, convalidated, pg_get_constraintdef(oid)
--   FROM pg_constraint
--  WHERE conname IN ('scoring_dataset_versions_kind_valid', 'scoring_dataset_versions_female_by_version',
--        'scoring_dataset_versions_female_valid', 'submissions_sex_valid', 'submissions_sex_by_version',
--        'submissions_dataset_kind_valid', 'submissions_canonical_endurance_range', 'endurance_seconds_range',
--        'blueprint_order_snapshots_schema_version_check')
--  ORDER BY 1, 2;
-- Expect nine rows, all convalidated = true.
--
-- SELECT score_version, count(*), count(sex) FROM public.submissions GROUP BY 1;
-- Expect the same counts as before, and 0 in the last column.

-- =============================================================================
-- 6. ROLLBACK
-- =============================================================================
-- Only while no 3.0.0 dataset, result or order exists: the first statement stops
-- it otherwise. After 3.0.0 has been used, set SCORE_VERSION back to 2.0.0 in
-- the code and leave this migration in place; nothing needs undoing.
/*
BEGIN;
DO $rb$ BEGIN
  IF EXISTS (SELECT 1 FROM public.submissions WHERE score_version = '3.0.0' OR sex IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0')
     OR EXISTS (SELECT 1 FROM public.blueprint_order_snapshots WHERE schema_version <> 1) THEN
    RAISE EXCEPTION 'ABORT: score version 3.0.0 has been used. Keep this migration.';
  END IF;
END $rb$;

ALTER TABLE public.blueprint_order_snapshots DROP CONSTRAINT blueprint_order_snapshots_schema_version_check;
ALTER TABLE public.blueprint_order_snapshots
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
COMMIT;

-- Then, in this order:
--   1. Re-run migrations/20260924_02_score_result_insert_originals.sql as it is (restores the save function).
--   2. Re-run only the scoring_dataset_versions_guard() function from 20260802_01.
--   3. Drop the columns:
--      ALTER TABLE public.submissions DROP COLUMN sex;
--      ALTER TABLE public.scoring_dataset_versions
--        DROP COLUMN strength_reference_female, DROP COLUMN endurance_reference_female;
*/
