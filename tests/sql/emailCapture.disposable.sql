-- =============================================================================
-- DISPOSABLE DATABASE ONLY. Never run this against Supabase, staging or production.
-- Exercises migrations 20261221_01 and 20261221_02 in a real Postgres, with
-- tests/sql/run-email.sh. Writes rows, ends with ROLLBACK, raises at the first
-- failure.
-- =============================================================================

\set ON_ERROR_STOP on

BEGIN;

CREATE SCHEMA test_helpers;

CREATE FUNCTION test_helpers.check(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_label; END IF;
  RAISE NOTICE 'ok: %', p_label;
END;
$$;
GRANT USAGE ON SCHEMA test_helpers TO service_role, anon;
GRANT EXECUTE ON FUNCTION test_helpers.check(boolean, text) TO service_role, anon;

CREATE FUNCTION test_helpers.result(p_id text, p_score numeric, p_at timestamptz) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.submissions (public_result_id, athlete_name, hq_score, tier, calculated_at)
  VALUES (p_id, 'Test', p_score, 'ADVANCED', p_at);
$$;

CREATE FUNCTION test_helpers.paid_order(p_key text, p_live boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
BEGIN
  v_id := (public.blueprint_open_checkout(encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), p_key,
           encode(sha256(convert_to('q' || p_key, 'UTF8')), 'hex'), jsonb_build_object('q', p_key),
           1, p_live, 500, 'usd', false) -> 'order' ->> 'id')::uuid;
  PERFORM public.blueprint_apply_stripe_fact('evt_' || p_key, 'checkout.session.completed', p_live, v_id,
    'cs_' || p_key, 'checkout_paid', 'cs_' || p_key, 'pi_' || p_key, 500, 'usd', NULL, NULL, NULL);
  RETURN v_id;
END;
$$;

-- ---- Results signups and consent ---------------------------------------------
SELECT test_helpers.result('res_aaaaaaaaaaaaaaaaaaaaaaaa', 71, now() - interval '2 days');
SELECT test_helpers.result('res_bbbbbbbbbbbbbbbbbbbbbbbb', 74, now() - interval '1 day');

SET ROLE service_role;

SELECT test_helpers.check(
  public.email_record_result_signup('a@example.com', 'res_zzzzzzzzzzzzzzzzzzzzzzzz', '/tool', false, 'w', 'v1') ->> 'outcome' = 'unknown_result',
  'an unknown result records nothing');

CREATE TEMP TABLE r1 AS SELECT public.email_record_result_signup(
  'a@example.com', 'res_aaaaaaaaaaaaaaaaaaaaaaaa', '/tool', false,
  'Send me training insights and Strendex updates.', '2026-12-21.v1') AS j;
SELECT test_helpers.check((SELECT j ->> 'outcome' FROM r1) = 'recorded', 'unticked signup recorded');
SELECT test_helpers.check((SELECT j ->> 'marketing' FROM r1) = 'none', 'unticked: no marketing state');

RESET ROLE;
SELECT test_helpers.check(
  (SELECT marketing_ticked = false AND marketing_wording = 'Send me training insights and Strendex updates.'
          AND source_page = '/tool' AND wording_version = '2026-12-21.v1' AND created_at IS NOT NULL
     FROM public.email_signups WHERE id = (SELECT (j ->> 'signup_id')::uuid FROM r1)),
  'consent record has the wording, version, source and time even when unticked');
SELECT test_helpers.check(
  (SELECT count(*) FROM public.email_marketing_events) = 0, 'unticked: no marketing event');
SET ROLE service_role;

CREATE TEMP TABLE r2 AS SELECT public.email_record_result_signup(
  'a@example.com', 'res_bbbbbbbbbbbbbbbbbbbbbbbb', '/tool', true, 'Send me training insights and Strendex updates.', '2026-12-21.v1') AS j;
SELECT test_helpers.check((SELECT j ->> 'marketing' FROM r2) = 'pending', 'ticked: pending until confirmed');
SELECT test_helpers.check((SELECT j ->> 'contact_id' FROM r2) = (SELECT j ->> 'contact_id' FROM r1), 'one contact per email');

-- Same result again: same link, new consent record.
CREATE TEMP TABLE r3 AS SELECT public.email_record_result_signup(
  'a@example.com', 'res_bbbbbbbbbbbbbbbbbbbbbbbb', '/tool', true, 'w', 'v1') AS j;
SELECT test_helpers.check((SELECT j ->> 'link_id' FROM r3) = (SELECT j ->> 'link_id' FROM r2), 'one link per email and result');

SELECT test_helpers.check(
  jsonb_array_length(public.email_result_links_for('a@example.com', 10) -> 'links') = 2
  AND (public.email_result_links_for('a@example.com', 10) -> 'links' -> 0 ->> 'link_id') = (SELECT j ->> 'link_id' FROM r2),
  'find returns every linked result, newest first');
SELECT test_helpers.check(
  public.email_result_links_for('nobody@example.com', 10) ->> 'contact_id' IS NULL
  AND jsonb_array_length(public.email_result_links_for('nobody@example.com', 10) -> 'links') = 0,
  'find for an unknown email returns nothing');

SELECT test_helpers.check(
  public.email_open_result_link((SELECT (j ->> 'link_id')::uuid FROM r1)) ->> 'public_result_id' = 'res_aaaaaaaaaaaaaaaaaaaaaaaa',
  'a link opens its own result');
SELECT test_helpers.check(public.email_open_result_link(gen_random_uuid()) IS NULL, 'an unknown link opens nothing');

-- Confirm, unsubscribe, no resubscribe by an old confirm link.
SELECT test_helpers.check(
  public.email_record_marketing_event((SELECT (j ->> 'contact_id')::uuid FROM r1), 'confirmed', 'confirm_link') ->> 'marketing' = 'subscribed',
  'confirm link subscribes a pending request');
SELECT test_helpers.check(
  public.email_record_marketing_event((SELECT (j ->> 'contact_id')::uuid FROM r1), 'unsubscribed', 'preferences_page') ->> 'marketing' = 'unsubscribed',
  'unsubscribe');
SELECT test_helpers.check(
  public.email_record_marketing_event((SELECT (j ->> 'contact_id')::uuid FROM r1), 'confirmed', 'confirm_link') ->> 'outcome' = 'unchanged',
  'an old confirm link does not resubscribe');
SELECT test_helpers.check(
  public.email_record_marketing_event((SELECT (j ->> 'contact_id')::uuid FROM r1), 'unsubscribed', 'one_click_header') ->> 'outcome' = 'unchanged',
  'unsubscribing twice changes nothing');

-- Permissions: the server cannot touch the tables directly.
DO $$ BEGIN
  PERFORM 1 FROM public.email_contacts;
  RAISE EXCEPTION 'FAILED: service_role read email_contacts';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: service_role cannot read email_contacts';
END $$;
DO $$ BEGIN
  PERFORM public.email_forget('a@example.com');
  RAISE EXCEPTION 'FAILED: service_role ran email_forget';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: email_forget is owner only';
END $$;

SET ROLE anon;
DO $$ BEGIN
  PERFORM public.email_result_links_for('a@example.com', 10);
  RAISE EXCEPTION 'FAILED: anon called email_result_links_for';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: anon cannot look up emails';
END $$;
RESET ROLE;

-- Consent records cannot be edited, even by the owner.
DO $$ BEGIN
  UPDATE public.email_signups SET marketing_ticked = true;
  RAISE EXCEPTION 'FAILED: a signup was edited';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
  RAISE NOTICE 'ok: consent records cannot be edited';
END $$;

-- ---- Blueprint delivery ------------------------------------------------------
CREATE TEMP TABLE o AS SELECT test_helpers.paid_order('order-one-0001') AS id;
CREATE TEMP TABLE unpaid AS SELECT (public.blueprint_open_checkout(repeat('c', 64), 'unpaid-key-01', repeat('d', 64),
  '{}'::jsonb, 1, false, 500, 'usd', false) -> 'order' ->> 'id')::uuid AS id;
GRANT SELECT ON o, unpaid, r1 TO service_role;

SET ROLE service_role;
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM unpaid), 'buyer@example.com', false) ->> 'outcome' = 'not_eligible',
  'an unpaid order gets no email');
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o), 'buyer@example.com', true) ->> 'outcome' = 'not_eligible',
  'a test order is not claimed in live mode');
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o), NULL, false) ->> 'outcome' = 'no_email',
  'no email recorded, none given');
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o), 'buyer@example.com', false) ->> 'email' = 'buyer@example.com',
  'first claim sends to the buyer');
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o), 'buyer@example.com', false) ->> 'outcome' = 'in_progress',
  'a second claim during a live send waits');
SELECT test_helpers.check(public.blueprint_finish_delivery_email((SELECT id FROM o), true, 'msg_1', NULL), 'send recorded');
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o), 'buyer@example.com', false) ->> 'outcome' = 'already_sent',
  'never sent twice');
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o), 'other@example.com', false) ->> 'outcome' = 'already_sent',
  'a different email for the same order is not sent either');
SELECT test_helpers.check(NOT public.blueprint_finish_delivery_email((SELECT id FROM o), false, NULL, 'late_failure'),
  'a late failure cannot undo a success');

SELECT test_helpers.check(
  jsonb_array_length(public.blueprint_paid_orders_for_email('buyer@example.com', false, 10) -> 'orders') = 1
  AND jsonb_array_length(public.blueprint_paid_orders_for_email('other@example.com', false, 10) -> 'orders') = 0
  AND jsonb_array_length(public.blueprint_paid_orders_for_email('buyer@example.com', true, 10) -> 'orders') = 0,
  'lost plan: only the recorded email, only this mode');
RESET ROLE;

-- A failed send is retried; after 5 attempts it stops.
CREATE TEMP TABLE o2 AS SELECT test_helpers.paid_order('order-two-0002') AS id;
SELECT public.blueprint_claim_delivery_email((SELECT id FROM o2), 'retry@example.com', false);
SELECT public.blueprint_finish_delivery_email((SELECT id FROM o2), false, NULL, 'provider_5xx');
SELECT test_helpers.check((SELECT id FROM o2) IN (SELECT public.blueprint_delivery_retry_candidates(10)), 'failed send is a retry candidate');
SELECT test_helpers.check((SELECT id FROM o) NOT IN (SELECT public.blueprint_delivery_retry_candidates(10)), 'a sent email is never a candidate');
DO $$ BEGIN
  FOR i IN 1..4 LOOP
    PERFORM public.blueprint_claim_delivery_email((SELECT id FROM o2), NULL, false);
    PERFORM public.blueprint_finish_delivery_email((SELECT id FROM o2), false, NULL, 'provider_5xx');
  END LOOP;
END $$;
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o2), NULL, false) ->> 'outcome' = 'exhausted', 'stops after 5 attempts');

-- Refunded after the email row exists: no more sends.
CREATE TEMP TABLE o3 AS SELECT test_helpers.paid_order('order-three-03') AS id;
SELECT public.blueprint_apply_stripe_fact('evt_refund_3', 'charge.refunded', false, (SELECT id FROM o3), 'ch_3',
  'payment_reversal', NULL, 'pi_order-three-03', 500, 'usd', 500, false, NULL);
SELECT test_helpers.check(
  public.blueprint_claim_delivery_email((SELECT id FROM o3), 'r@example.com', false) ->> 'outcome' = 'not_eligible',
  'a refunded order gets no email');

-- ---- Deletion and retention --------------------------------------------------
SELECT test_helpers.check(public.email_forget(' A@Example.com ') = 1, 'email_forget finds the address, any case');
SELECT test_helpers.check(
  (SELECT count(*) FROM public.email_signups) = 0 AND (SELECT count(*) FROM public.email_result_links) = 0
  AND (SELECT count(*) FROM public.email_marketing_events) = 0,
  'deleting the contact deletes its consent records and links');
SELECT test_helpers.check((SELECT count(*) FROM public.submissions) = 2, 'results themselves stay');

INSERT INTO public.email_contacts (email, created_at, last_emailed_at)
VALUES ('old@example.com', now() - interval '800 days', now() - interval '760 days');
SELECT test_helpers.check(public.email_cleanup_stale(now() - interval '730 days', 100) = 1, 'stale contacts deleted after 24 months');
DO $$ BEGIN
  PERFORM public.email_cleanup_stale(now() - interval '1 day', 100);
  RAISE EXCEPTION 'FAILED: cleanup accepted a recent cutoff';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
  RAISE NOTICE 'ok: cleanup refuses a cutoff under 720 days';
END $$;

-- Deleting a result deletes its emailed links.
SELECT public.email_record_result_signup('c@example.com', 'res_aaaaaaaaaaaaaaaaaaaaaaaa', '/tool', false, 'w', 'v1');
DELETE FROM public.submissions WHERE public_result_id = 'res_aaaaaaaaaaaaaaaaaaaaaaaa';
SELECT test_helpers.check((SELECT count(*) FROM public.email_result_links) = 0, 'deleting a result deletes its links');
SELECT test_helpers.check((SELECT count(*) FROM public.email_signups) = 1, 'and keeps the consent record');

ROLLBACK;
