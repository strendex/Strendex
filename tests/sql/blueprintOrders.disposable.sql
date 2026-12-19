-- =============================================================================
-- DISPOSABLE DATABASE ONLY. Never run this against Supabase, staging or production.
-- Exercises migration 20261107_01 in a real Postgres. Run it as a superuser,
-- after the migration, with tests/sql/run-disposable.sh. It writes rows, ends
-- with ROLLBACK, and raises at the first failure.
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

CREATE FUNCTION test_helpers.hash(p text) RETURNS text LANGUAGE sql AS $$
  SELECT encode(sha256(convert_to(p, 'UTF8')), 'hex');
$$;

-- Opens a checkout for a named browser and questionnaire, as the API does.
CREATE FUNCTION test_helpers.open(p_browser text, p_key text, p_questionnaire text, p_allow_repeat boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_open_checkout(test_helpers.hash(p_browser), p_key, test_helpers.hash(p_questionnaire),
    jsonb_build_object('questionnaire', p_questionnaire), 1, false, 500, 'usd', p_allow_repeat);
$$;

CREATE FUNCTION test_helpers.new_order(p_key text) RETURNS uuid LANGUAGE sql AS $$
  SELECT (test_helpers.open('browser-' || p_key, p_key, 'questionnaire-' || p_key) -> 'order' ->> 'id')::uuid;
$$;

CREATE FUNCTION test_helpers.id_of(p_key text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.blueprint_orders WHERE idempotency_key = p_key;
$$;

CREATE FUNCTION test_helpers.payment(p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT payment_status FROM public.blueprint_orders WHERE idempotency_key = p_key;
$$;

CREATE FUNCTION test_helpers.entitlement(p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT e.state FROM public.blueprint_entitlements e
  JOIN public.blueprint_orders o ON o.id = e.order_id WHERE o.idempotency_key = p_key;
$$;

CREATE FUNCTION test_helpers.paid(
  p_event text, p_key text, p_amount integer DEFAULT 500, p_currency text DEFAULT 'usd',
  p_live boolean DEFAULT false, p_session text DEFAULT NULL, p_pi text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_apply_stripe_fact(
    p_event, 'checkout.session.completed', p_live, test_helpers.id_of(p_key),
    COALESCE(p_session, 'cs_' || p_key), 'checkout_paid',
    COALESCE(p_session, 'cs_' || p_key), COALESCE(p_pi, 'pi_' || p_key),
    p_amount, p_currency, NULL, NULL, NULL);
$$;

CREATE FUNCTION test_helpers.reversal(
  p_event text, p_key text, p_refunded integer, p_disputed boolean,
  p_pi text DEFAULT NULL, p_currency text DEFAULT 'usd'
) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_apply_stripe_fact(
    p_event, 'charge.refunded', false, test_helpers.id_of(p_key), 'ch_' || p_key, 'payment_reversal',
    NULL, COALESCE(p_pi, 'pi_' || p_key), 500, p_currency, p_refunded, p_disputed, NULL);
$$;

CREATE FUNCTION test_helpers.expired(p_event text, p_key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_apply_stripe_fact(
    p_event, 'checkout.session.expired', false, test_helpers.id_of(p_key), 'cs_' || p_key,
    'checkout_expired', 'cs_' || p_key, NULL, NULL, NULL, NULL, NULL, NULL);
$$;

CREATE FUNCTION test_helpers.review(p_event text, p_key text, p_reason text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_apply_stripe_fact(
    p_event, 'checkout.session.completed', false, test_helpers.id_of(p_key), 'cs_' || p_key,
    'checkout_review', 'cs_' || p_key, NULL, NULL, NULL, NULL, NULL, p_reason);
$$;

GRANT USAGE ON SCHEMA test_helpers TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA test_helpers TO service_role;

-- Everything automatic runs as the role the webhook uses.
SET LOCAL ROLE service_role;

SELECT test_helpers.new_order(k) FROM unnest(ARRAY[
  'k-paid-0001', 'k-full-refund', 'k-partial-01', 'k-dispute-01', 'k-refund-first', 'k-partial-first',
  'k-dispute-first', 'k-expired-01', 'k-cheap-0001', 'k-euro-0001', 'k-livemode-1', 'k-session-01',
  'k-intent-001', 'k-review-001', 'k-attach-001'
]) AS k;

-- Payment and duplicates
SELECT test_helpers.check(test_helpers.paid('evt_p1', 'k-paid-0001') ->> 'outcome' = 'applied', 'paid is applied');
SELECT test_helpers.check(test_helpers.payment('k-paid-0001') = 'paid' AND test_helpers.entitlement('k-paid-0001') = 'eligible', 'paid makes the order eligible');
SELECT test_helpers.check(test_helpers.paid('evt_p1', 'k-paid-0001') ->> 'outcome' = 'duplicate', 'same event id is a duplicate');
SELECT test_helpers.check(test_helpers.paid('evt_p1_again', 'k-paid-0001') ->> 'outcome' = 'ignored', 'a second paid event changes nothing');
SELECT test_helpers.check((SELECT count(*) = 2 FROM public.blueprint_stripe_events WHERE order_id = test_helpers.id_of('k-paid-0001')), 'ledger holds each event once');
SELECT test_helpers.check((SELECT stripe_object_id = 'cs_k-paid-0001' FROM public.blueprint_stripe_events WHERE event_id = 'evt_p1'), 'ledger records the Stripe object');

-- Full refund, then a failed refund: stays revoked
SELECT test_helpers.paid('evt_fr1', 'k-full-refund');
SELECT test_helpers.check(test_helpers.reversal('evt_fr2', 'k-full-refund', 500, false) ->> 'entitlement' = 'revoked', 'full refund revokes');
SELECT test_helpers.check(test_helpers.reversal('evt_fr3', 'k-full-refund', 0, false) ->> 'entitlement' = 'revoked', 'a failed refund does not restore');
SELECT test_helpers.check((SELECT refunded_amount_cents = 500 FROM public.blueprint_orders WHERE idempotency_key = 'k-full-refund'), 'the refunded amount is never lowered');
SELECT test_helpers.check(test_helpers.paid('evt_fr4', 'k-full-refund') ->> 'entitlement' = 'revoked', 'a later payment event does not restore');
SELECT test_helpers.check(test_helpers.payment('k-full-refund') = 'paid', 'the payment record stays paid beside the refund');

-- Partial refund suspends; a later full refund revokes
SELECT test_helpers.paid('evt_pr1', 'k-partial-01');
SELECT test_helpers.check(test_helpers.reversal('evt_pr2', 'k-partial-01', 200, false) = '{"outcome": "review_required", "entitlement": "suspended", "payment_status": "paid"}'::jsonb, 'partial refund suspends and asks for review');
SELECT test_helpers.check((SELECT reason = 'partially_refunded' FROM public.blueprint_entitlements WHERE order_id = test_helpers.id_of('k-partial-01')), 'suspension says why');
SELECT test_helpers.check(test_helpers.reversal('evt_pr3', 'k-partial-01', 500, false) ->> 'entitlement' = 'revoked', 'then a full refund revokes');

-- Dispute, then won
SELECT test_helpers.paid('evt_d1', 'k-dispute-01');
SELECT test_helpers.check(test_helpers.reversal('evt_d2', 'k-dispute-01', 0, true) ->> 'entitlement' = 'revoked', 'a dispute revokes');
SELECT test_helpers.check(test_helpers.reversal('evt_d3', 'k-dispute-01', 0, false) ->> 'entitlement' = 'revoked', 'a won dispute does not restore');
SELECT test_helpers.check((SELECT disputed FROM public.blueprint_orders WHERE idempotency_key = 'k-dispute-01'), 'the dispute is never erased');

-- Reversals that arrive before the payment is confirmed
SELECT test_helpers.check(test_helpers.reversal('evt_rf1', 'k-refund-first', 500, false) ->> 'outcome' = 'applied', 'an early refund is recorded');
SELECT test_helpers.check(test_helpers.entitlement('k-refund-first') IS NULL, 'no eligibility before payment');
SELECT test_helpers.check(test_helpers.paid('evt_rf2', 'k-refund-first') ->> 'entitlement' = 'revoked', 'payment after an early full refund is revoked');
SELECT test_helpers.reversal('evt_pf1', 'k-partial-first', 100, false);
SELECT test_helpers.check(test_helpers.paid('evt_pf2', 'k-partial-first') ->> 'entitlement' = 'suspended', 'payment after an early partial refund is suspended');
SELECT test_helpers.reversal('evt_df1', 'k-dispute-first', 0, true);
SELECT test_helpers.check(test_helpers.paid('evt_df2', 'k-dispute-first') ->> 'entitlement' = 'revoked', 'payment after an early dispute is revoked');

-- Expiry, then a payment Stripe could not have taken
SELECT test_helpers.check(test_helpers.expired('evt_e1', 'k-expired-01') ->> 'payment_status' = 'expired', 'expiry is recorded');
SELECT test_helpers.check(test_helpers.paid('evt_e2', 'k-expired-01') ->> 'payment_status' = 'needs_review', 'payment after expiry needs review');
SELECT test_helpers.check(test_helpers.entitlement('k-expired-01') IS NULL, 'and grants nothing');

-- Anything that does not match the order goes to review
SELECT test_helpers.check(test_helpers.paid('evt_c1', 'k-cheap-0001', 499) ->> 'payment_status' = 'needs_review', 'wrong amount needs review');
SELECT test_helpers.check(test_helpers.paid('evt_u1', 'k-euro-0001', 500, 'eur') ->> 'payment_status' = 'needs_review', 'wrong currency needs review');
SELECT test_helpers.check(test_helpers.paid('evt_l1', 'k-livemode-1', 500, 'usd', true) ->> 'payment_status' = 'needs_review', 'wrong mode needs review');
SELECT test_helpers.check(test_helpers.entitlement('k-cheap-0001') IS NULL AND test_helpers.entitlement('k-euro-0001') IS NULL, 'mismatches grant nothing');
SELECT test_helpers.check(test_helpers.paid('evt_c2', 'k-cheap-0001') ->> 'payment_status' = 'needs_review', 'review is not cleared by a later good event');

SELECT test_helpers.paid('evt_s1', 'k-session-01');
SELECT test_helpers.check(test_helpers.paid('evt_s2', 'k-session-01', 500, 'usd', false, 'cs_other') ->> 'entitlement' = 'suspended', 'a different session suspends a paid order');
SELECT test_helpers.check(test_helpers.paid('evt_s3', 'k-session-01') ->> 'entitlement' = 'suspended', 'a later good event does not lift a suspension');
SELECT test_helpers.paid('evt_i1', 'k-intent-001');
SELECT test_helpers.check(test_helpers.reversal('evt_i2', 'k-intent-001', 0, false, 'pi_other') ->> 'entitlement' = 'suspended', 'a different PaymentIntent suspends');
SELECT test_helpers.check((SELECT stripe_payment_intent_id = 'pi_k-intent-001' FROM public.blueprint_orders WHERE idempotency_key = 'k-intent-001'), 'the original PaymentIntent is kept');
SELECT test_helpers.check(test_helpers.review('evt_r1', 'k-review-001', 'unexpected_payment_status') ->> 'payment_status' = 'needs_review', 'an unexpected checkout state needs review');

-- Unknown orders and bad input
SELECT test_helpers.check(public.blueprint_apply_stripe_fact('evt_unknown', 'x', false, '00000000-0000-4000-8000-000000000000', 'cs_u', 'checkout_paid', 'cs_u', 'pi_u', 500, 'usd', NULL, NULL, NULL) ->> 'outcome' = 'unknown_order', 'an unknown order is reported');
SELECT test_helpers.check((SELECT count(*) = 0 FROM public.blueprint_stripe_events WHERE event_id = 'evt_unknown'), 'and not recorded, so a retry can still apply');

DO $$
DECLARE
  v_sql text;
BEGIN
  -- Each attempt runs in its own block so a refusal does not end the test.
  FOREACH v_sql IN ARRAY ARRAY[
    $q$UPDATE public.blueprint_orders SET payment_status = 'paid'$q$,
    $q$UPDATE public.blueprint_orders SET paid_at = now()$q$,
    $q$UPDATE public.blueprint_orders SET refunded_amount_cents = 0$q$,
    $q$UPDATE public.blueprint_orders SET disputed = false$q$,
    $q$UPDATE public.blueprint_orders SET amount_cents = 1$q$,
    $q$UPDATE public.blueprint_orders SET stripe_payment_intent_id = 'pi_forged'$q$,
    $q$INSERT INTO public.blueprint_orders (browser_token_hash, idempotency_key, request_fingerprint, livemode, amount_cents, currency) VALUES (repeat('a', 64), 'k-bypass-0001', repeat('b', 64), false, 500, 'usd')$q$,
    $q$UPDATE public.blueprint_orders SET browser_token_hash = repeat('c', 64)$q$,
    $q$UPDATE public.blueprint_orders SET request_fingerprint = repeat('c', 64)$q$,
    $q$UPDATE public.blueprint_orders SET superseded_at = now()$q$,
    $q$INSERT INTO public.blueprint_order_snapshots (order_id, schema_version, snapshot) SELECT id, 1, '{}' FROM public.blueprint_orders LIMIT 1$q$,
    $q$UPDATE public.blueprint_order_snapshots SET snapshot = '{"forged": true}'$q$,
    $q$DELETE FROM public.blueprint_order_snapshots$q$,
    $q$INSERT INTO public.blueprint_entitlements (order_id, state) SELECT id, 'eligible' FROM public.blueprint_orders LIMIT 1$q$,
    $q$UPDATE public.blueprint_entitlements SET state = 'eligible'$q$,
    $q$INSERT INTO public.blueprint_stripe_events (event_id, event_type, livemode, order_id, stripe_object_id, fact_kind, outcome) SELECT 'evt_forged', 'x', false, id, 'x', 'x', 'applied' FROM public.blueprint_orders LIMIT 1$q$,
    $q$DELETE FROM public.blueprint_orders$q$,
    $q$DELETE FROM public.blueprint_entitlements$q$,
    $q$DELETE FROM public.blueprint_stripe_events$q$,
    $q$TRUNCATE public.blueprint_orders CASCADE$q$,
    $q$SELECT public.blueprint_resolve_entitlement(id, 'eligible', 'not allowed from the API') FROM public.blueprint_orders LIMIT 1$q$
  ] LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'FAILED: service_role was allowed: %', v_sql USING ERRCODE = 'P0001';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'ok: service_role refused: %', left(v_sql, 70);
    END;
  END LOOP;

  FOREACH v_sql IN ARRAY ARRAY[
    $q$SELECT public.blueprint_open_checkout(repeat('d', 64), 'k-price-0001', repeat('e', 64), '{}', 1, false, 100, 'usd', false)$q$,
    $q$SELECT public.blueprint_open_checkout(repeat('d', 64), 'k-price-0002', repeat('f', 64), '{}', 1, false, 500, 'eur', false)$q$,
    $q$SELECT public.blueprint_open_checkout('not-a-hash', 'k-price-0003', repeat('f', 64), '{}', 1, false, 500, 'usd', false)$q$,
    $q$SELECT public.blueprint_open_checkout(repeat('d', 64), 'k-price-0004', repeat('f', 64), '[]', 1, false, 500, 'usd', false)$q$,
    $q$SELECT public.blueprint_open_checkout(repeat('d', 64), 'k-price-0005', repeat('f', 64), '{}', 2, false, 500, 'usd', false)$q$
  ] LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'FAILED: an invalid order was stored: %', v_sql USING ERRCODE = 'P0001';
    EXCEPTION WHEN check_violation THEN
      RAISE NOTICE 'ok: invalid order refused: %', left(v_sql, 90);
    END;
  END LOOP;

  BEGIN
    UPDATE public.blueprint_orders SET stripe_session_id = 'cs_replacement' WHERE idempotency_key = 'k-paid-0001';
    RAISE EXCEPTION 'FAILED: a session was replaced' USING ERRCODE = 'P0001';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok: a Checkout Session cannot be replaced';
  END;

  BEGIN
    PERFORM public.blueprint_apply_stripe_fact('evt_bad', 'x', false, (SELECT id FROM public.blueprint_orders LIMIT 1), 'x', 'grant_everything', NULL, NULL, NULL, NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'FAILED: an invalid kind was accepted' USING ERRCODE = 'P0001';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok: an invalid kind is refused';
  END;
END;
$$;

-- Browser binding and one open checkout per questionnaire
SELECT test_helpers.check(test_helpers.open('browser-1', 'key-b1-0001', 'q1') ->> 'outcome' = 'created', 'a browser opens a checkout');
SELECT test_helpers.check((test_helpers.open('browser-1', 'key-b1-0001', 'q1') #>> '{order,id}') = (SELECT id::text FROM public.blueprint_orders WHERE browser_token_hash = test_helpers.hash('browser-1') AND idempotency_key = 'key-b1-0001'), 'the same key replays the same order');
SELECT test_helpers.check(test_helpers.open('browser-1', 'key-b1-0002', 'q1') ->> 'outcome' = 'existing_open', 'another tab gets the existing open order');
SELECT test_helpers.check((SELECT count(*) = 1 FROM public.blueprint_orders WHERE browser_token_hash = test_helpers.hash('browser-1')), 'still one order for that questionnaire');
SELECT test_helpers.check(test_helpers.open('browser-2', 'key-b1-0001', 'q1') ->> 'outcome' = 'created', 'another browser with the same key gets its own order');
SELECT test_helpers.check((test_helpers.open('browser-2', 'key-b1-0001', 'q1') #>> '{order,id}') <> (test_helpers.open('browser-1', 'key-b1-0001', 'q1') #>> '{order,id}'), 'and never the first browser''s');
SELECT test_helpers.check(test_helpers.open('browser-1', 'key-b1-0001', 'q2') ->> 'outcome' = 'key_conflict', 'a key reused for other answers is refused');
SELECT test_helpers.check(test_helpers.open('browser-1', 'key-b1-0003', 'q2') ->> 'outcome' = 'created', 'different answers are a different order');
SELECT test_helpers.check(NOT (test_helpers.open('browser-1', 'key-b1-0001', 'q1') -> 'order' ? 'browser_token_hash'), 'the token hash is never returned');
SELECT test_helpers.check((SELECT snapshot = '{"questionnaire": "q1"}' FROM public.blueprint_order_snapshots s JOIN public.blueprint_orders o ON o.id = s.order_id WHERE o.browser_token_hash = test_helpers.hash('browser-1') AND o.idempotency_key = 'key-b1-0001'), 'the snapshot is stored with the order');

-- Already purchased
SELECT public.blueprint_apply_stripe_fact('evt_b1_paid', 'checkout.session.completed', false,
  (SELECT id FROM public.blueprint_orders WHERE browser_token_hash = test_helpers.hash('browser-1') AND idempotency_key = 'key-b1-0001'),
  'cs_b1', 'checkout_paid', 'cs_b1', 'pi_b1', 500, 'usd', NULL, NULL, NULL);
SELECT test_helpers.check(test_helpers.open('browser-1', 'key-b1-0004', 'q1') ->> 'outcome' = 'already_purchased', 'a bought questionnaire is not sold again by accident');
SELECT test_helpers.check(test_helpers.open('browser-1', 'key-b1-0005', 'q1', true) ->> 'outcome' = 'created', 'but can be when the buyer says so');
SELECT test_helpers.check(test_helpers.open('browser-2', 'key-b2-0009', 'q1') ->> 'outcome' = 'existing_open', 'another browser''s purchase does not block or reveal anything');

-- Setting aside an order nobody was shown
SELECT test_helpers.open('browser-3', 'key-b3-0001', 'q3');
SELECT test_helpers.check(NOT public.blueprint_supersede_unshown_order(test_helpers.id_of('key-b3-0001'), test_helpers.hash('browser-4')), 'only the owning browser can set an order aside');
SELECT test_helpers.check(public.blueprint_supersede_unshown_order(test_helpers.id_of('key-b3-0001'), test_helpers.hash('browser-3')), 'the owning browser can');
SELECT test_helpers.check(test_helpers.open('browser-3', 'key-b3-0002', 'q3') ->> 'outcome' = 'created', 'and then gets a fresh order');
UPDATE public.blueprint_orders SET stripe_session_id = 'cs_shown', checkout_url = 'https://checkout.stripe.com/shown', session_expires_at = now() + interval '1 hour'
 WHERE idempotency_key = 'key-b3-0002';
SELECT test_helpers.check(NOT public.blueprint_supersede_unshown_order(test_helpers.id_of('key-b3-0002'), test_helpers.hash('browser-3')), 'an order whose checkout was shown cannot be set aside');
SELECT test_helpers.check(test_helpers.open('browser-3', 'key-b3-0003', 'q3') ->> 'outcome' = 'existing_open', 'so the shown checkout is returned instead');

-- A superseded order never gets a Checkout Session, even from a request that was
-- still waiting on Stripe when the order was set aside
SELECT test_helpers.open('browser-5', 'key-b5-0001', 'q5');
SELECT test_helpers.check(public.blueprint_supersede_unshown_order(test_helpers.id_of('key-b5-0001'), test_helpers.hash('browser-5')), 'a failed request sets its unshown order aside');
WITH attached AS (
  UPDATE public.blueprint_orders
     SET stripe_session_id = 'cs_late', checkout_url = 'https://checkout.stripe.com/late', session_expires_at = now() + interval '1 hour', updated_at = now()
   WHERE id = test_helpers.id_of('key-b5-0001') AND stripe_session_id IS NULL AND superseded_at IS NULL
  RETURNING id
)
SELECT test_helpers.check((SELECT count(*) = 0 FROM attached), 'the application''s attach finds nothing to attach to');
DO $$
DECLARE
  v_sql text;
BEGIN
  FOREACH v_sql IN ARRAY ARRAY[
    $q$UPDATE public.blueprint_orders SET stripe_session_id = 'cs_late' WHERE idempotency_key = 'key-b5-0001'$q$,
    $q$UPDATE public.blueprint_orders SET checkout_url = 'https://checkout.stripe.com/late' WHERE idempotency_key = 'key-b5-0001'$q$,
    $q$UPDATE public.blueprint_orders SET session_expires_at = now() WHERE idempotency_key = 'key-b5-0001'$q$,
    $q$UPDATE public.blueprint_orders SET stripe_session_id = 'cs_late', checkout_url = 'https://checkout.stripe.com/late', session_expires_at = now() WHERE idempotency_key = 'key-b5-0001'$q$
  ] LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'FAILED: a superseded order got a session field: %', v_sql USING ERRCODE = 'P0001';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
      RAISE NOTICE 'ok: superseded order refused: %', left(v_sql, 90);
    END;
  END LOOP;
END;
$$;
SELECT test_helpers.check((SELECT stripe_session_id IS NULL AND checkout_url IS NULL AND session_expires_at IS NULL FROM public.blueprint_orders WHERE idempotency_key = 'key-b5-0001'), 'the superseded order still has no session');
-- Stripe's facts about such an order are still recorded, without its session fields
SELECT test_helpers.check(test_helpers.expired('evt_b5_exp', 'key-b5-0001') ->> 'outcome' = 'applied', 'the expiry of an unshown session is recorded');
SELECT test_helpers.check((SELECT payment_status = 'expired' AND stripe_session_id IS NULL FROM public.blueprint_orders WHERE idempotency_key = 'key-b5-0001'), 'as expired, with the session fields untouched');
SELECT test_helpers.open('browser-5', 'key-b5-0002', 'q6');
SELECT public.blueprint_supersede_unshown_order(test_helpers.id_of('key-b5-0002'), test_helpers.hash('browser-5'));
SELECT test_helpers.check(test_helpers.paid('evt_b5_paid', 'key-b5-0002') ->> 'payment_status' = 'needs_review', 'a payment for an unshown session needs review');
SELECT test_helpers.check((SELECT review_reason = 'paid_unattached_session' AND stripe_session_id IS NULL FROM public.blueprint_orders WHERE idempotency_key = 'key-b5-0002'), 'and says why, without attaching the session');
SELECT test_helpers.check(test_helpers.entitlement('key-b5-0002') IS NULL, 'and grants nothing');

-- What the application does need still works
UPDATE public.blueprint_orders
   SET stripe_session_id = 'cs_attach', checkout_url = 'https://checkout.stripe.com/x', session_expires_at = now(), updated_at = now()
 WHERE idempotency_key = 'k-attach-001';
SELECT test_helpers.check(test_helpers.payment('k-attach-001') = 'awaiting_payment', 'attaching a session leaves payment alone');

RESET ROLE;

-- The guards hold even for the owner
DO $$
DECLARE
  v_sql text;
BEGIN
  FOREACH v_sql IN ARRAY ARRAY[
    $q$UPDATE public.blueprint_entitlements SET state = 'eligible' WHERE order_id = (SELECT id FROM public.blueprint_orders WHERE idempotency_key = 'k-dispute-01')$q$,
    $q$UPDATE public.blueprint_entitlements SET state = 'eligible' WHERE order_id = (SELECT id FROM public.blueprint_orders WHERE idempotency_key = 'k-partial-first')$q$,
    $q$UPDATE public.blueprint_orders SET refunded_amount_cents = 0 WHERE idempotency_key = 'k-full-refund'$q$,
    $q$UPDATE public.blueprint_orders SET disputed = false WHERE idempotency_key = 'k-dispute-01'$q$,
    $q$UPDATE public.blueprint_orders SET payment_status = 'expired' WHERE idempotency_key = 'k-paid-0001'$q$,
    $q$UPDATE public.blueprint_orders SET payment_status = 'paid' WHERE idempotency_key = 'k-expired-01'$q$
  ] LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'FAILED: the owner bypassed a guard: %', v_sql USING ERRCODE = 'P0001';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
      RAISE NOTICE 'ok: guard held: %', left(v_sql, 70);
    END;
  END LOOP;

  BEGIN
    INSERT INTO public.blueprint_orders (browser_token_hash, idempotency_key, request_fingerprint, livemode, amount_cents, currency)
    SELECT browser_token_hash, 'k-second-open', request_fingerprint, false, 500, 'usd'
      FROM public.blueprint_orders WHERE idempotency_key = 'key-b3-0002';
    RAISE EXCEPTION 'FAILED: a second open order for one questionnaire was stored' USING ERRCODE = 'P0001';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'ok: one open order per browser and questionnaire is enforced';
  END;

  BEGIN
    INSERT INTO public.blueprint_orders (browser_token_hash, idempotency_key, request_fingerprint, livemode, amount_cents, currency, payment_status)
    VALUES (repeat('a', 64), 'k-unproven-01', repeat('b', 64), false, 500, 'usd', 'paid');
    RAISE EXCEPTION 'FAILED: an unproven payment was stored' USING ERRCODE = 'P0001';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'ok: an unproven payment is refused';
  END;
END;
$$;

-- Snapshots never change, and are kept while anything could still need them
DO $$
DECLARE
  v_sql text;
BEGIN
  FOREACH v_sql IN ARRAY ARRAY[
    $q$UPDATE public.blueprint_order_snapshots SET snapshot = '{"changed": true}' WHERE order_id = test_helpers.id_of('k-paid-0001')$q$,
    $q$DELETE FROM public.blueprint_order_snapshots WHERE order_id = test_helpers.id_of('k-paid-0001')$q$,
    $q$DELETE FROM public.blueprint_order_snapshots WHERE order_id = test_helpers.id_of('k-attach-001')$q$,
    $q$DELETE FROM public.blueprint_order_snapshots WHERE order_id = test_helpers.id_of('k-expired-01')$q$,
    $q$UPDATE public.blueprint_orders SET created_at = now() - interval '2 days' WHERE idempotency_key = 'k-paid-0001'$q$,
    $q$UPDATE public.blueprint_orders SET idempotency_key = 'k-stolen-0001' WHERE idempotency_key = 'k-paid-0001'$q$
  ] LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'FAILED: the owner bypassed a snapshot guard: %', v_sql USING ERRCODE = 'P0001';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
      RAISE NOTICE 'ok: snapshot guard held: %', left(v_sql, 80);
    END;
  END LOOP;
END;
$$;

-- Cleanup. Time travel needs the order guard off for a moment; the owner only.
SELECT test_helpers.new_order(k) FROM unnest(ARRAY[
  'c-expired-old', 'c-expired-new', 'c-awaiting-old', 'c-paid-old', 'c-review-old', 'c-unattached', 'c-refunded-old',
  'c-unattached-1h', 'c-unattached-3h', 'c-url-only-3h', 'c-unattached-late', 'c-shown-old'
]) AS k;
UPDATE public.blueprint_orders SET checkout_url = 'https://checkout.stripe.com/url-only' WHERE idempotency_key = 'c-url-only-3h';
UPDATE public.blueprint_orders SET stripe_session_id = 'cs_c-shown-old', checkout_url = 'https://checkout.stripe.com/s', session_expires_at = now()
 WHERE idempotency_key = 'c-shown-old';
SELECT test_helpers.expired('evt_cleanup_1', 'c-expired-old');
SELECT test_helpers.expired('evt_cleanup_2', 'c-expired-new');
UPDATE public.blueprint_orders SET stripe_session_id = 'cs_c-awaiting-old', checkout_url = 'https://checkout.stripe.com/c', session_expires_at = now()
 WHERE idempotency_key = 'c-awaiting-old';
SELECT test_helpers.paid('evt_cleanup_3', 'c-paid-old');
SELECT test_helpers.review('evt_cleanup_4', 'c-review-old', 'unexpected_payment_status');
SELECT test_helpers.reversal('evt_cleanup_5', 'c-refunded-old', 500, false);
SELECT test_helpers.expired('evt_cleanup_6', 'c-refunded-old');
ALTER TABLE public.blueprint_orders DISABLE TRIGGER blueprint_orders_guard;
UPDATE public.blueprint_orders SET created_at = now() - interval '25 hours'
 WHERE idempotency_key IN ('c-expired-old', 'c-awaiting-old', 'c-paid-old', 'c-review-old', 'c-refunded-old');
UPDATE public.blueprint_orders SET created_at = now() - interval '23 hours' WHERE idempotency_key = 'c-expired-new';
UPDATE public.blueprint_orders SET created_at = now() - interval '25 hours' WHERE idempotency_key = 'c-unattached';
UPDATE public.blueprint_orders SET created_at = now() - interval '1 hour' WHERE idempotency_key = 'c-unattached-1h';
UPDATE public.blueprint_orders SET created_at = now() - interval '3 hours'
 WHERE idempotency_key IN ('c-unattached-3h', 'c-url-only-3h', 'c-unattached-late');
UPDATE public.blueprint_orders SET created_at = now() - interval '70 minutes' WHERE idempotency_key = 'c-shown-old';
ALTER TABLE public.blueprint_orders ENABLE TRIGGER blueprint_orders_guard;

SET LOCAL ROLE service_role;
SELECT test_helpers.check(public.blueprint_cleanup_abandoned(100) = '{"expired_unattached": 3, "snapshots_deleted": 2}'::jsonb, 'cleanup expires three never-shown orders and deletes two snapshots');
SELECT test_helpers.check(public.blueprint_cleanup_abandoned(100) = '{"expired_unattached": 0, "snapshots_deleted": 0}'::jsonb, 'cleanup is idempotent');
SELECT test_helpers.check(test_helpers.payment('c-unattached-3h') = 'expired' AND test_helpers.payment('c-unattached-late') = 'expired', 'a never-shown order is expired after two hours');
SELECT test_helpers.check(test_helpers.payment('c-unattached-1h') = 'awaiting_payment', 'but not after one');
SELECT test_helpers.check(test_helpers.payment('c-url-only-3h') = 'awaiting_payment', 'an order with a stored checkout URL is never expired as unshown');
SELECT test_helpers.check(test_helpers.paid('evt_cleanup_8', 'c-unattached-late') ->> 'payment_status' = 'needs_review', 'a payment after that expiry goes to review');
-- A shown checkout past its payable window is superseded by a new order, and a
-- late payment for it is still recorded
SELECT test_helpers.check(test_helpers.open('browser-c-shown-old', 'c-shown-new', 'questionnaire-c-shown-old') ->> 'outcome' = 'created', 'a new order replaces a shown checkout after 65 minutes');
SELECT test_helpers.check(test_helpers.paid('evt_cleanup_9', 'c-shown-old') ->> 'entitlement' = 'eligible', 'a late payment for the superseded, shown checkout is still recorded');
RESET ROLE;

SELECT test_helpers.check((SELECT count(*) = 0 FROM public.blueprint_order_snapshots WHERE order_id IN (test_helpers.id_of('c-expired-old'), test_helpers.id_of('c-unattached'))), 'abandoned snapshots are gone');
SELECT test_helpers.check((SELECT count(*) = 10 FROM public.blueprint_order_snapshots WHERE order_id IN (
  test_helpers.id_of('c-expired-new'), test_helpers.id_of('c-awaiting-old'), test_helpers.id_of('c-paid-old'),
  test_helpers.id_of('c-review-old'), test_helpers.id_of('c-refunded-old'), test_helpers.id_of('c-unattached-1h'),
  test_helpers.id_of('c-unattached-3h'), test_helpers.id_of('c-url-only-3h'), test_helpers.id_of('c-unattached-late'),
  test_helpers.id_of('c-shown-old'))), 'recent, open, paid, unresolved, refunded and under-24-hour snapshots are kept');
SELECT test_helpers.check((SELECT count(*) = 2 FROM public.blueprint_orders WHERE snapshot_deleted_at IS NOT NULL), 'each deletion is recorded on its order');

-- A day later the expired, never-shown order is deleted; the one paid late is not
ALTER TABLE public.blueprint_orders DISABLE TRIGGER blueprint_orders_guard;
UPDATE public.blueprint_orders SET created_at = now() - interval '25 hours'
 WHERE idempotency_key IN ('c-unattached-3h', 'c-unattached-late', 'c-url-only-3h');
ALTER TABLE public.blueprint_orders ENABLE TRIGGER blueprint_orders_guard;
SET LOCAL ROLE service_role;
SELECT test_helpers.check(public.blueprint_cleanup_abandoned(100) = '{"expired_unattached": 0, "snapshots_deleted": 1}'::jsonb, 'after 24 hours the never-shown order''s snapshot is deleted');
RESET ROLE;
SELECT test_helpers.check((SELECT count(*) = 0 FROM public.blueprint_order_snapshots WHERE order_id = test_helpers.id_of('c-unattached-3h')), 'it is gone');
SELECT test_helpers.check((SELECT count(*) = 2 FROM public.blueprint_order_snapshots WHERE order_id IN (test_helpers.id_of('c-unattached-late'), test_helpers.id_of('c-url-only-3h'))), 'the late-paid and possibly shown snapshots are kept');

SELECT test_helpers.check((SELECT count(*) = 13 FROM public.blueprint_orders WHERE idempotency_key LIKE 'c-%'), 'no order row is deleted');
SELECT test_helpers.check((SELECT count(*) = 1 FROM public.blueprint_stripe_events WHERE event_id = 'evt_cleanup_1'), 'the audit ledger is kept');
SELECT test_helpers.check(test_helpers.paid('evt_cleanup_7', 'c-expired-old') ->> 'payment_status' = 'needs_review', 'a payment Stripe could not have taken after cleanup still goes to review');

DO $$
BEGIN
  BEGIN
    PERFORM public.blueprint_cleanup_abandoned(0);
    RAISE EXCEPTION 'FAILED: an unbounded cleanup was accepted' USING ERRCODE = 'P0001';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok: cleanup needs a sane limit';
  END;
END;
$$;

-- Manual review
DO $$
BEGIN
  BEGIN
    PERFORM public.blueprint_resolve_entitlement(test_helpers.id_of('k-dispute-01'), 'eligible', 'short');
    RAISE EXCEPTION 'FAILED: a resolution without a real note was accepted' USING ERRCODE = 'P0001';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok: a resolution needs a note';
  END;
  BEGIN
    PERFORM public.blueprint_resolve_entitlement(test_helpers.id_of('k-review-001'), 'eligible', 'no payment was ever recorded here');
    RAISE EXCEPTION 'FAILED: an unpaid order was made eligible' USING ERRCODE = 'P0001';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok: an order without a matching payment cannot be made eligible';
  END;
END;
$$;

SELECT public.blueprint_resolve_entitlement(test_helpers.id_of('k-dispute-01'), 'eligible', 'Dispute won; reviewed by the owner.');
SELECT test_helpers.check(test_helpers.entitlement('k-dispute-01') = 'eligible', 'a person can restore eligibility');
SELECT test_helpers.check((SELECT resolution_note IS NOT NULL AND resolved_at IS NOT NULL FROM public.blueprint_entitlements WHERE order_id = test_helpers.id_of('k-dispute-01')), 'and the resolution is recorded');
SELECT public.blueprint_resolve_entitlement(test_helpers.id_of('k-expired-01'), 'eligible', 'Late payment confirmed in Stripe by the owner.');
SELECT test_helpers.check(test_helpers.payment('k-expired-01') = 'paid' AND test_helpers.entitlement('k-expired-01') = 'eligible', 'a reviewed late payment can be accepted');
SELECT test_helpers.check(current_setting('strendex.blueprint_manual_resolution', true) = 'off', 'manual mode ends with the function');

DO $$
BEGIN
  UPDATE public.blueprint_entitlements SET state = 'eligible' WHERE order_id = test_helpers.id_of('k-full-refund');
  RAISE EXCEPTION 'FAILED: manual mode leaked past the function' USING ERRCODE = 'P0001';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
  RAISE NOTICE 'ok: guards are back on after a manual resolution';
END;
$$;

SELECT test_helpers.check(test_helpers.reversal('evt_d4', 'k-dispute-01', 0, true) ->> 'entitlement' = 'eligible', 'replaying a known dispute does not undo a resolution');
SELECT test_helpers.check(test_helpers.paid('evt_d5', 'k-dispute-01') ->> 'entitlement' = 'eligible', 'nor does replaying the payment');
SELECT test_helpers.check((SELECT public.blueprint_apply_stripe_fact('evt_d6', 'charge.dispute.created', false, test_helpers.id_of('k-dispute-01'), 'dp_second', 'payment_reversal', NULL, 'pi_k-dispute-01', 500, 'usd', 0, true, NULL)) ->> 'entitlement' = 'revoked', 'a new dispute after a resolution revokes again');
SELECT public.blueprint_resolve_entitlement(test_helpers.id_of('k-partial-01'), 'eligible', 'Partial refund was a goodwill gesture.');
SELECT test_helpers.check(test_helpers.reversal('evt_pr4', 'k-partial-01', 500, false) ->> 'entitlement' = 'eligible', 'a replayed refund amount does not undo a resolution');
SELECT test_helpers.check(test_helpers.reversal('evt_pr5', 'k-partial-01', 501, false) ->> 'entitlement' = 'revoked', 'a larger refund after a resolution tightens again');

-- Public roles get nothing
DO $$
DECLARE
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    EXECUTE format('SET LOCAL ROLE %I', v_role);
    BEGIN
      PERFORM 1 FROM public.blueprint_orders LIMIT 1;
      RAISE EXCEPTION 'FAILED: % could read orders', v_role USING ERRCODE = 'P0001';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: % refused orders', v_role;
    END;
    BEGIN
      PERFORM 1 FROM public.blueprint_entitlements LIMIT 1;
      RAISE EXCEPTION 'FAILED: % could read entitlements', v_role USING ERRCODE = 'P0001';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: % refused entitlements', v_role;
    END;
    BEGIN
      PERFORM public.blueprint_apply_stripe_fact('evt_x', 'x', false, '00000000-0000-4000-8000-000000000000', 'x', 'checkout_paid', 'cs', 'pi', 500, 'usd', NULL, NULL, NULL);
      RAISE EXCEPTION 'FAILED: % could record a fact', v_role USING ERRCODE = 'P0001';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: % refused the fact function', v_role;
    END;
    BEGIN
      PERFORM public.blueprint_resolve_entitlement('00000000-0000-4000-8000-000000000000', 'eligible', 'not allowed at all');
      RAISE EXCEPTION 'FAILED: % could resolve', v_role USING ERRCODE = 'P0001';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: % refused manual resolution', v_role;
    END;
    RESET ROLE;
  END LOOP;
END;
$$;

ROLLBACK;
