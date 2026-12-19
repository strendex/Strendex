-- =============================================================================
-- Activate the 3.0.0 scoring dataset                  (LAUNCH STEP 3c)
-- =============================================================================
-- Freezes the 3.0.0 draft and makes it active. The 2.0.0 dataset STAYS active:
-- the live site keeps scoring with 2.0.0 until the new code is merged (step 6).
--
-- AFTER THIS, the migration undo file refuses to run. Rollback from here on is
-- Vercel Instant Rollback only (see the runbook).
--
-- One transaction: it does everything or nothing.
--   Success: one row starting "ACTIVATED".
--   Refusal: an error starting "STOPPED, nothing was changed", saying why.
-- =============================================================================

BEGIN;

DO $check$
BEGIN
  IF (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active' AND frozen) <> 1 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the 2.0.0 dataset is not active. Do not continue: ask for help.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'active') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: 3.0.0 is already active. Nothing to do: go to step 4.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.scoring_dataset_versions
     WHERE score_version = '3.0.0' AND lifecycle = 'draft' AND NOT frozen
       AND dataset_hash = '21aca01ff4b7d534dadb00519c548877186bcc8dc5be26e386deece7533bd3d9'
       AND md5(strength_reference::text) = '63e4bcd90c94068a69d831cfd5ba12f9'
       AND md5(endurance_reference::text) = '9707ee98a0f837d024e84007f4e62d9f'
       AND md5(strength_reference_female::text) = '2e4506e6325d82734bc28fba982ba762'
       AND md5(endurance_reference_female::text) = 'b5d055ddf1ebba14481fb21774d55ad8') THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: the expected 3.0.0 draft is not there. Go back to step 3a/3b.';
  END IF;
END $check$;

UPDATE public.scoring_dataset_versions
   SET frozen = true, lifecycle = 'active'
 WHERE score_version = '3.0.0' AND lifecycle = 'draft'
   AND dataset_hash = '21aca01ff4b7d534dadb00519c548877186bcc8dc5be26e386deece7533bd3d9';

DO $check$
BEGIN
  IF (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '3.0.0' AND lifecycle = 'active' AND frozen) <> 1
     OR (SELECT count(*) FROM public.scoring_dataset_versions WHERE score_version = '2.0.0' AND lifecycle = 'active' AND frozen) <> 1 THEN
    RAISE EXCEPTION 'STOPPED, nothing was changed: after the update, 3.0.0 and 2.0.0 were not both active.';
  END IF;
END $check$;

COMMIT;

SELECT 'ACTIVATED' AS result,
       (SELECT string_agg(score_version || ' ' || lifecycle || ' (' || label || ')', ' | ' ORDER BY score_version)
          FROM public.scoring_dataset_versions WHERE lifecycle = 'active') AS active_datasets;
