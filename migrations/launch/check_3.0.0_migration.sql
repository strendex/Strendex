-- LAUNCH STEP 2b. READ-ONLY: changes nothing. Run after the 3.0.0 migration.
-- One row. Success: verdict starts "OK". The same checks as section 5 of
-- migrations/20261216_01_score_version_3.sql, folded into one answer.
SELECT
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = 'submissions' AND column_name = 'sex')
      THEN 'PROBLEM: the 3.0.0 migration is not applied (no sex column).'
    WHEN (SELECT count(*) FROM pg_constraint c
           WHERE c.convalidated
             AND (c.conrelid::regclass::text, c.conname) IN (
               ('scoring_dataset_versions', 'scoring_dataset_versions_kind_valid'),
               ('scoring_dataset_versions', 'scoring_dataset_versions_female_by_version'),
               ('scoring_dataset_versions', 'scoring_dataset_versions_female_valid'),
               ('submissions', 'submissions_sex_valid'),
               ('submissions', 'submissions_sex_by_version'),
               ('submissions', 'submissions_dataset_kind_valid'),
               ('submissions', 'submissions_canonical_endurance_range'),
               ('submissions', 'endurance_seconds_range'),
               ('blueprint_order_snapshots', 'blueprint_order_snapshots_schema_version_check'))) <> 9
      THEN 'PROBLEM: not all nine 3.0.0 rules are in place and checked.'
    WHEN EXISTS (SELECT 1 FROM public.submissions s WHERE to_jsonb(s) ->> 'sex' IS NOT NULL OR s.score_version = '3.0.0')
      THEN 'PROBLEM: some saved results already hold a sex or use 3.0.0. Nothing should yet.'
    ELSE 'OK: the 3.0.0 migration is in place. Nothing has switched over.'
  END AS verdict,
  (SELECT count(*) FROM public.submissions) AS total_results,
  (SELECT string_agg(coalesce(score_version, 'none') || ': ' || n, ', ' ORDER BY score_version)
     FROM (SELECT score_version, count(*) AS n FROM public.submissions GROUP BY 1) v) AS results_by_score_version;
