-- Undo 20261221_02. Deletes every recorded buyer email and delivery state.
-- Paid orders and their Blueprints are not touched. Run before undoing 20261221_01.
BEGIN;
DROP FUNCTION public.blueprint_paid_orders_for_email(text, boolean, integer);
DROP FUNCTION public.blueprint_delivery_retry_candidates(integer);
DROP FUNCTION public.blueprint_finish_delivery_email(uuid, boolean, text, text);
DROP FUNCTION public.blueprint_claim_delivery_email(uuid, text, boolean);
DROP TABLE public.blueprint_order_emails;
DROP FUNCTION public.blueprint_delivery_lease();
COMMIT;
