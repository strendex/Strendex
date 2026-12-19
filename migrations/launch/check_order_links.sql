-- LAUNCH STEP 5b. READ-ONLY: changes nothing. Run after 20261211_01.
-- One row. Success: verdict starts "OK".
SELECT
  CASE
    WHEN to_regclass('public.blueprint_order_browsers') IS NULL
      THEN 'PROBLEM: the saved-links table is missing: 20261211_01 is not applied.'
    WHEN to_regprocedure('public.blueprint_add_order_browser(uuid, text, boolean)') IS NULL
      THEN 'PROBLEM: the saved-links function is missing.'
    WHEN has_table_privilege('anon', 'public.blueprint_order_browsers', 'SELECT')
      OR has_function_privilege('anon', 'public.blueprint_add_order_browser(uuid, text, boolean)', 'EXECUTE')
      THEN 'PROBLEM: the public role can reach the saved-links table or function.'
    ELSE 'OK: saved Blueprint links are in place and private.'
  END AS verdict;
