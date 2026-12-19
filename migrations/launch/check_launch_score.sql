-- LAUNCH STEPS 4 and 6. READ-ONLY: changes nothing.
-- Shows the newest saved results whose name starts "ZZ Launch check".
--   Step 4 expects a row "ZZ Launch check"     with score_version 2.0.0 and sex empty.
--   Step 6 expects a row "ZZ Launch check 3.0" with score_version 3.0.0 and sex filled in.
SELECT created_at, athlete_name, score_version, sex, hq_score, status, dataset_label
  FROM public.submissions
 WHERE athlete_name LIKE 'ZZ Launch check%'
 ORDER BY created_at DESC
 LIMIT 5;
