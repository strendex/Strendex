-- Run after applying 20261221_01 and 20261221_02, on staging and then
-- production. Read-only. Every row should say ok = true.
SELECT 'tables exist' AS check,
       count(*) = 5 AS ok
  FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('email_contacts', 'email_signups', 'email_marketing_events',
                      'email_result_links', 'blueprint_order_emails')
UNION ALL
SELECT 'row level security on every new table',
       bool_and(relrowsecurity)
  FROM pg_class
 WHERE relnamespace = 'public'::regnamespace
   AND relname IN ('email_contacts', 'email_signups', 'email_marketing_events',
                   'email_result_links', 'blueprint_order_emails')
UNION ALL
SELECT 'no API role can read or write the tables directly',
       NOT EXISTS (
         SELECT 1 FROM information_schema.role_table_grants
          WHERE table_schema = 'public'
            AND table_name IN ('email_contacts', 'email_signups', 'email_marketing_events',
                               'email_result_links', 'blueprint_order_emails')
            AND grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC'))
UNION ALL
SELECT 'anon and authenticated cannot call any new function',
       NOT EXISTS (
         SELECT 1 FROM pg_proc p
          WHERE p.pronamespace = 'public'::regnamespace
            AND (p.proname LIKE 'email\_%' OR p.proname LIKE 'blueprint\_%delivery%'
                 OR p.proname = 'blueprint_paid_orders_for_email')
            AND (has_function_privilege('anon', p.oid, 'EXECUTE')
                 OR has_function_privilege('authenticated', p.oid, 'EXECUTE')))
UNION ALL
SELECT 'email_forget is owner only',
       NOT has_function_privilege('service_role', 'public.email_forget(text)', 'EXECUTE')
UNION ALL
SELECT 'the server can call what it needs',
       has_function_privilege('service_role', 'public.email_record_result_signup(text,text,text,boolean,text,text)', 'EXECUTE')
       AND has_function_privilege('service_role', 'public.blueprint_claim_delivery_email(uuid,text,boolean)', 'EXECUTE')
       AND has_function_privilege('service_role', 'public.email_open_result_link(uuid)', 'EXECUTE');
