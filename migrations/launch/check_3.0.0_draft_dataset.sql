-- LAUNCH STEP 3b. READ-ONLY: changes nothing. Run after creating the draft.
-- One row. Success: verdict starts "OK".
SELECT
  CASE
    WHEN (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0') <> 1
      THEN 'PROBLEM: expected exactly one 3.0.0 dataset, found '
           || (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0') || '.'
    WHEN NOT EXISTS (
      SELECT 1 FROM public.scoring_dataset_versions
       WHERE score_version = '3.0.0' AND lifecycle = 'draft' AND NOT frozen
         AND label = '2026-12 public data model'
         AND dataset_hash = '21aca01ff4b7d534dadb00519c548877186bcc8dc5be26e386deece7533bd3d9'
         AND eligible_sample_size = 20000
         AND md5(strength_reference::text) = '63e4bcd90c94068a69d831cfd5ba12f9'
         AND md5(endurance_reference::text) = '9707ee98a0f837d024e84007f4e62d9f'
         AND md5(strength_reference_female::text) = '2e4506e6325d82734bc28fba982ba762'
         AND md5(endurance_reference_female::text) = 'b5d055ddf1ebba14481fb21774d55ad8')
      THEN 'PROBLEM: the 3.0.0 dataset is not the expected draft (wrong state or wrong numbers).'
    WHEN (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active' AND frozen) <> 1
      THEN 'PROBLEM: the 2.0.0 dataset is not active. The live site needs it.'
    ELSE 'OK: the 3.0.0 draft is correct and not active. 2.0.0 is still active.'
  END AS verdict,
  (SELECT string_agg(score_version || ' ' || lifecycle || CASE WHEN frozen THEN ' frozen' ELSE '' END || ' (' || label || ')', ' | ' ORDER BY score_version, created_at)
     FROM public.scoring_dataset_versions) AS all_datasets;
