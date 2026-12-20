-- Undo 20261221_01. Deletes every stored email address, consent record and
-- emailed results link (the links stop working). Calculator results are not
-- touched. Undo 20261221_02 first if it was applied.
BEGIN;
DROP FUNCTION public.email_forget(text);
DROP FUNCTION public.email_cleanup_stale(timestamptz, integer);
DROP FUNCTION public.email_touch_contact(uuid);
DROP FUNCTION public.email_contact_state(uuid);
DROP FUNCTION public.email_record_marketing_event(uuid, text, text);
DROP FUNCTION public.email_open_result_link(uuid);
DROP FUNCTION public.email_result_links_for(text, integer);
DROP FUNCTION public.email_record_result_signup(text, text, text, boolean, text, text);
DROP TABLE public.email_result_links;
DROP TABLE public.email_marketing_events;
DROP TABLE public.email_signups;
DROP FUNCTION public.email_marketing_state(uuid);
DROP FUNCTION public.email_consent_guard();
DROP TABLE public.email_contacts;
COMMIT;
