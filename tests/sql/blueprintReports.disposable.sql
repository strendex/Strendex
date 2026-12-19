-- =============================================================================
-- DISPOSABLE DATABASE ONLY. Never run this against Supabase, staging or production.
-- Exercises migration 20261125_01 in a real Postgres. Run as a superuser, after
-- both migrations, with tests/sql/run-disposable.sh. It writes rows, ends with
-- ROLLBACK, and raises at the first failure.
-- =============================================================================

\set ON_ERROR_STOP on

BEGIN;

CREATE SCHEMA t;

CREATE FUNCTION t.check(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_label; END IF;
  RAISE NOTICE 'ok: %', p_label;
END;
$$;

CREATE FUNCTION t.raises(p_sql text, p_like text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    PERFORM t.check(SQLERRM LIKE p_like, p_label || ' [' || SQLERRM || ']');
    RETURN;
  END;
  RAISE EXCEPTION 'FAILED: % (nothing was raised)', p_label;
END;
$$;

CREATE FUNCTION t.hash(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;

CREATE FUNCTION t.open(k text) RETURNS uuid LANGUAGE sql AS $$
  SELECT (public.blueprint_open_checkout(t.hash('b-' || k), 'report-key-' || k, t.hash('q-' || k),
    jsonb_build_object('questionnaire', k), 1, false, 500, 'usd', false) #>> '{order,id}')::uuid;
$$;
CREATE FUNCTION t.id(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.blueprint_orders WHERE idempotency_key = 'report-key-' || k $$;
CREATE FUNCTION t.pay(k text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_apply_stripe_fact('evt-pay-' || k, 'checkout.session.completed', false, t.id(k), 'cs_' || k,
    'checkout_paid', 'cs_' || k, 'pi_' || k, 500, 'usd', NULL, NULL, NULL);
$$;
CREATE FUNCTION t.reverse(k text, cents integer, disputed boolean) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_apply_stripe_fact('evt-rev-' || k || cents || disputed, 'charge.refunded', false, t.id(k), 'ch_' || k,
    'payment_reversal', NULL, 'pi_' || k, 500, 'usd', cents, disputed, NULL);
$$;
CREATE FUNCTION t.paid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT t.open(k); SELECT t.pay(k); SELECT t.id(k) $$;
-- plpgsql, so it is never inlined: each call reads what earlier ones wrote.
CREATE FUNCTION t.view(k text, browser text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN RETURN public.blueprint_report_view(t.hash('b-' || COALESCE(browser, k)), t.id(k), false); END;
$$;
CREATE FUNCTION t.state(k text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN RETURN t.view(k) ->> 'state'; END; $$;
CREATE FUNCTION t.claim(k text, browser text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.blueprint_claim_report(t.id(k), t.hash('b-' || COALESCE(browser, k)), false, 360);
$$;
CREATE FUNCTION t.token(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT claim_token FROM public.blueprint_reports WHERE order_id = t.id(k) $$;
CREATE FUNCTION t.complete(k text, token uuid, report jsonb DEFAULT '{"report":{}}') RETURNS text LANGUAGE sql AS $$
  SELECT public.blueprint_complete_report(t.id(k), token, report, 1, 'model', 'ar-v11', gen_random_uuid(), '2.0.0', 100, 200);
$$;
CREATE FUNCTION t.fail(k text, token uuid, counted boolean, wait integer DEFAULT 0) RETURNS text LANGUAGE sql AS $$
  SELECT public.blueprint_fail_report(t.id(k), token, 'report_invalid', counted, wait, 10, 20);
$$;
CREATE FUNCTION t.row(k text) RETURNS public.blueprint_reports LANGUAGE plpgsql AS $$
DECLARE r public.blueprint_reports; BEGIN SELECT * INTO r FROM public.blueprint_reports WHERE order_id = t.id(k); RETURN r; END;
$$;
-- The work died: its lease ran out.
CREATE FUNCTION t.lapse(k text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.blueprint_reports SET lease_expires_at = now() - interval '1 second', retry_after = NULL WHERE order_id = t.id(k);
$$;

-- ---------------------------------------------------------------------------
-- Ownership
SELECT t.paid('own');
SELECT t.check(t.state('own') = 'ready', 'a paid, eligible order is ready');
SELECT t.check(t.view('own', 'someone-else') = '{"state":"not_found"}', 'another browser sees nothing, not even the order');
SELECT t.check(public.blueprint_report_view(t.hash('b-own'), gen_random_uuid(), false) = '{"state":"not_found"}', 'an unknown order looks the same');
SELECT t.check(public.blueprint_report_view(t.hash('b-own'), t.id('own'), true) = '{"state":"not_found"}', 'a test order is invisible to live mode');
SELECT t.check(t.claim('own', 'someone-else') = '{"outcome":"refused","state":"not_found"}', 'another browser cannot claim it');
SELECT t.check(public.blueprint_claim_report(t.id('own'), t.hash('b-own'), true, 360) ->> 'state' = 'not_found', 'live mode cannot claim it');
SELECT t.check((SELECT count(*) FROM public.blueprint_reports) = 0, 'and nothing was written');
SELECT t.raises($q$SELECT public.blueprint_claim_report(t.id('own'), t.hash('b-own'), false, 300)$q$, '%invalid argument%', 'a lease must outlive the 300 s function');

-- The newest paid order without an id
SELECT t.check(public.blueprint_report_view(t.hash('b-own'), NULL, false) ->> 'order_id' = t.id('own')::text, 'with no id, the browser''s own paid order');
SELECT t.check(public.blueprint_report_view(t.hash('b-nobody'), NULL, false) ->> 'state' = 'not_found', 'and nothing for a browser without one');
SELECT t.check((SELECT public.blueprint_open_checkout(t.hash('b-own'), 'report-key-own-second', t.hash('q-second'), '{"q":2}', 1, false, 500, 'usd', false) ->> 'outcome') = 'created', 'a later unpaid checkout');
ALTER TABLE public.blueprint_orders DISABLE TRIGGER blueprint_orders_guard;
UPDATE public.blueprint_orders SET stripe_session_id = 'cs_second', created_at = now() + interval '1 minute' WHERE idempotency_key = 'report-key-own-second';
ALTER TABLE public.blueprint_orders ENABLE TRIGGER blueprint_orders_guard;
SELECT t.check(public.blueprint_report_view(t.hash('b-own'), NULL, false) ->> 'order_id' = t.id('own')::text, 'does not hide the paid one');

-- ---------------------------------------------------------------------------
-- Payment and entitlement
SELECT t.open('unpaid');
SELECT t.check(t.state('unpaid') = 'confirming' AND t.claim('unpaid') ->> 'state' = 'confirming', 'unpaid: confirming, not claimable');
SELECT t.open('expired');
SELECT public.blueprint_apply_stripe_fact('evt-exp', 'checkout.session.expired', false, t.id('expired'), 'cs_e', 'checkout_expired', 'cs_e', NULL, NULL, NULL, NULL, NULL, NULL);
SELECT t.check(t.state('expired') = 'not_paid' AND t.claim('expired') ->> 'outcome' = 'refused', 'expired: not claimable');
SELECT t.open('odd');
SELECT public.blueprint_apply_stripe_fact('evt-odd', 'checkout.session.completed', false, t.id('odd'), 'cs_o', 'checkout_review', 'cs_o', 'pi_o', NULL, NULL, NULL, NULL, 'unexpected_mode');
SELECT t.check(t.state('odd') = 'review' AND t.claim('odd') ->> 'outcome' = 'refused', 'needs_review: not claimable');
SELECT t.paid('part'); SELECT t.reverse('part', 200, false);
SELECT t.check(t.state('part') = 'review' AND t.claim('part') ->> 'outcome' = 'refused', 'partially refunded, no report: no new generation');
SELECT t.paid('full'); SELECT t.reverse('full', 500, false);
SELECT t.check(t.state('full') = 'revoked' AND t.claim('full') ->> 'outcome' = 'refused', 'fully refunded: no generation');
SELECT t.paid('disp'); SELECT t.reverse('disp', 0, true);
SELECT t.check(t.state('disp') = 'revoked' AND t.claim('disp') ->> 'outcome' = 'refused', 'disputed: no generation');
SELECT t.check((SELECT count(*) FROM public.blueprint_reports) = 0, 'no refused claim left a row');

-- ---------------------------------------------------------------------------
-- A claim, its snapshot, its lease
SELECT t.check((c ->> 'outcome' = 'claimed') AND (c ->> 'attempt')::int = 1 AND c -> 'snapshot' = '{"questionnaire":"own"}' AND (c ->> 'snapshot_version')::int = 1,
  'a claim returns this order''s own snapshot') FROM t.claim('own') AS c;
SELECT t.check(t.state('own') = 'generating', 'generating while the lease holds');
SELECT t.check(t.claim('own') ->> 'state' = 'generating' AND (t.row('own')).attempts = 1, 'a second claim is refused and counts nothing');
SELECT t.check((t.row('own')).lease_expires_at > now() + interval '355 seconds', 'the lease is as long as asked');
SELECT t.check(t.complete('own', gen_random_uuid()) = 'lost_claim' AND t.fail('own', gen_random_uuid(), false) = 'lost_claim', 'a wrong token writes nothing');
SELECT t.check(t.complete('own', NULL) = 'lost_claim', 'nor a missing one');
SELECT t.check(t.complete('own', t.token('own')) = 'stored', 'the claim''s own token stores the report');
SELECT t.check(t.view('own') -> 'report' = '{"report":{}}' AND t.state('own') = 'complete', 'and it is delivered');
SELECT t.check(t.complete('own', t.token('own'), '{"other":1}') = 'already_stored', 'a repeated save is recognised');
SELECT t.check(t.view('own') -> 'report' = '{"report":{}}', 'and changes nothing');
SELECT t.check(t.fail('own', t.token('own'), true) = 'lost_claim', 'a late failure changes nothing');
SELECT t.check(t.claim('own') = jsonb_build_object('outcome', 'refused', 'state', 'complete', 'order_id', t.id('own')), 'a finished order is never claimed again, and the refusal carries no report');
SELECT t.check(t.view('own', 'someone-else') = '{"state":"not_found"}', 'a finished report is still invisible to another browser');

-- ---------------------------------------------------------------------------
-- Persistence
SELECT t.raises($q$UPDATE public.blueprint_reports SET report = '{}' WHERE order_id = t.id('own')$q$, '%finished report cannot change%', 'even the owner cannot change a finished report');
SELECT t.raises($q$DELETE FROM public.blueprint_reports WHERE order_id = t.id('own')$q$, '%cannot be deleted%', 'or delete it');
SELECT t.raises($q$DELETE FROM public.blueprint_orders WHERE id = t.id('own')$q$, '%', 'or delete its order');
SELECT t.check((r).model = 'model' AND (r).score_version = '2.0.0' AND (r).input_tokens = 100 AND (r).output_tokens = 200 AND (r).completed_at IS NOT NULL, 'provenance and usage are stored') FROM t.row('own') r;

-- Reversals after delivery
SELECT t.reverse('own', 200, false);
SELECT t.check(t.state('own') = 'complete' AND t.view('own') ? 'report', 'a partial refund keeps a finished report');
SELECT t.reverse('own', 500, false);
SELECT t.check(t.view('own') = jsonb_build_object('state', 'revoked', 'order_id', t.id('own')), 'a full refund ends access, and nothing of the report is returned');
SELECT t.paid('late'); SELECT t.claim('late'); SELECT t.complete('late', t.token('late')); SELECT t.reverse('late', 0, true);
SELECT t.check(t.view('late') = jsonb_build_object('state', 'revoked', 'order_id', t.id('late')), 'so does a dispute');
SELECT public.blueprint_resolve_entitlement(t.id('late'), 'suspended', 'Dispute won, still checking.');
SELECT t.check(t.state('late') = 'review' AND NOT t.view('late') ? 'report', 'a suspension that is not a partial refund withholds it');
SELECT public.blueprint_resolve_entitlement(t.id('late'), 'eligible', 'Dispute won, checked in Stripe.');
SELECT t.check(t.state('late') = 'complete', 'only a person can restore it');

SELECT t.paid('held'); SELECT t.claim('held'); SELECT t.complete('held', t.token('held'));
SELECT public.blueprint_resolve_entitlement(t.id('held'), 'suspended', 'Held while we check something.');
SELECT t.check(t.state('held') = 'review' AND NOT t.view('held') ? 'report', 'a manual suspension with no refund or dispute withholds it too');

-- A refund while the report is being written
SELECT t.paid('mid'); SELECT t.claim('mid'); SELECT t.reverse('mid', 500, false);
SELECT t.check(t.state('mid') = 'revoked', 'refunded mid-attempt: revoked at once');
SELECT t.check(t.complete('mid', t.token('mid')) = 'stored' AND t.state('mid') = 'revoked', 'the report is kept but not delivered');
SELECT t.paid('midp'); SELECT t.claim('midp'); SELECT t.reverse('midp', 200, false); SELECT t.complete('midp', t.token('midp'));
SELECT t.check(t.state('midp') = 'complete', 'partially refunded mid-attempt: the finished report is delivered');

-- ---------------------------------------------------------------------------
-- Failure, attempts and release
SELECT t.paid('fail'); SELECT t.claim('fail');
SELECT t.check(t.fail('fail', t.token('fail'), true) = 'recorded' AND t.state('fail') = 'retry', 'a counted failure allows a retry');
SELECT t.check((t.row('fail')).attempts = 1 AND (t.row('fail')).last_failure_code = 'report_invalid' AND (t.row('fail')).output_tokens = 20, 'attempt, code and cost are recorded');
SELECT t.check(t.complete('fail', t.token('fail')) = 'lost_claim', 'a failed attempt cannot finish afterwards');
SELECT t.check((t.claim('fail') ->> 'attempt')::int = 2, 'the second attempt');
SELECT t.fail('fail', t.token('fail'), true);
SELECT t.check(t.state('fail') = 'exhausted' AND t.claim('fail') ->> 'state' = 'exhausted', 'no third attempt');
SELECT t.check((SELECT state FROM public.blueprint_entitlements WHERE order_id = t.id('fail')) = 'eligible'
  AND (SELECT payment_status FROM public.blueprint_orders WHERE id = t.id('fail')) = 'paid', 'the purchase is untouched');
SELECT t.raises($q$UPDATE public.blueprint_reports SET attempts_allowed = 9 WHERE order_id = t.id('fail')$q$, '%only by release%', 'the limit cannot simply be raised');
SELECT t.raises($q$SELECT public.blueprint_release_report(t.id('fail'), 'short')$q$, '%at least 10 characters%', 'a release needs a reason');
SELECT t.check((public.blueprint_release_report(t.id('fail'), 'Prompt fixed, retry allowed.') ->> 'attempts_allowed')::int = 3 AND t.state('fail') = 'retry', 'a person can allow one more');
SELECT t.check((public.blueprint_release_report(t.id('fail'), 'Pressed twice by mistake.') ->> 'attempts_allowed')::int = 3, 'releasing twice still allows one');
SELECT t.raises($q$UPDATE public.blueprint_reports SET attempts_allowed = 9 WHERE order_id = t.id('fail')$q$, '%only by release%', 'and the limit is locked again afterwards');
SELECT t.claim('fail'); SELECT t.raises($q$SELECT public.blueprint_release_report(t.id('fail'), 'While one is running.')$q$, '%still running%', 'not while an attempt runs');
SELECT t.complete('fail', t.token('fail')); SELECT t.raises($q$SELECT public.blueprint_release_report(t.id('fail'), 'After it has finished.')$q$, '%already finished%', 'or after it finished');
SELECT t.check((t.row('fail')).input_tokens = 120 AND (t.row('fail')).output_tokens = 240, 'usage sums over every attempt');

-- Not counted, with a wait
SELECT t.paid('wait'); SELECT t.claim('wait'); SELECT t.fail('wait', t.token('wait'), false, 600);
SELECT t.check((t.row('wait')).attempts = 0 AND t.state('wait') = 'cooldown' AND (t.view('wait') ->> 'retry_after_seconds')::int BETWEEN 590 AND 600, 'an uncounted failure gives the attempt back and waits');
SELECT t.check(t.claim('wait') ->> 'state' = 'cooldown' AND (t.claim('wait') ->> 'retry_after_seconds')::int > 0, 'not claimable during the wait');
SELECT t.raises($q$SELECT public.blueprint_fail_report(t.id('wait'), t.token('wait'), 'x', true, 90001, 0, 0)$q$, '%invalid argument%', 'a wait is bounded');

-- Interruption
SELECT t.paid('lost'); SELECT t.claim('lost');
CREATE TEMP TABLE first_claim AS SELECT t.token('lost') AS token;
SELECT t.lapse('lost');
SELECT t.check(t.state('lost') = 'retry', 'a lapsed lease is not generating, with no job running');
SELECT t.check((t.claim('lost') ->> 'attempt')::int = 2 AND (t.row('lost')).last_failure_code = 'interrupted', 'it can be claimed again, and the interruption is recorded');
SELECT t.check(t.complete('lost', (SELECT token FROM first_claim)) = 'lost_claim' AND t.fail('lost', (SELECT token FROM first_claim), false) = 'lost_claim'
  AND t.state('lost') = 'generating', 'the replaced writer changes nothing');
SELECT t.lapse('lost');
SELECT t.check(t.state('lost') = 'exhausted', 'two interruptions end it, rather than generating for ever');
SELECT t.check(t.complete('lost', t.token('lost')) = 'stored' AND t.state('lost') = 'complete', 'a late writer that was never replaced may still store its paid-for report');

-- ---------------------------------------------------------------------------
-- Shape
SELECT t.paid('big'); SELECT t.claim('big');
SELECT t.raises($q$SELECT t.complete('big', t.token('big'), jsonb_build_object('x', repeat('a', 140000)))$q$, '%check constraint%', 'an oversized report is refused');
SELECT t.raises($q$SELECT t.complete('big', t.token('big'), '[]')$q$, '%check constraint%', 'a report is an object');
SELECT t.raises($q$SELECT t.complete('big', t.token('big'), NULL)$q$, '%check constraint%', 'complete needs a report');
SELECT t.raises($q$SELECT public.blueprint_fail_report(t.id('big'), t.token('big'), 'Free text from a model', true, 0, 0, 0)$q$, '%check constraint%', 'failure codes are codes');

-- ---------------------------------------------------------------------------
-- Permissions: what the deployed key can and cannot do
CREATE TEMP TABLE ids AS SELECT t.paid('role') AS id, t.hash('b-role') AS browser;
GRANT USAGE ON SCHEMA t TO service_role, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO service_role, anon, authenticated;
GRANT SELECT ON ids TO service_role, anon, authenticated;
SET LOCAL ROLE service_role;
SELECT t.check((SELECT public.blueprint_report_view(browser, id, false) ->> 'state' FROM ids) = 'ready', 'service_role can view');
SELECT t.check((SELECT public.blueprint_claim_report(id, browser, false, 360) ->> 'outcome' FROM ids) = 'claimed', 'and claim');
SELECT t.raises('SELECT * FROM public.blueprint_reports', '%permission denied%', 'service_role cannot read the table');
SELECT t.raises($q$INSERT INTO public.blueprint_reports (order_id, status, claim_token, lease_expires_at) VALUES (gen_random_uuid(), 'generating', gen_random_uuid(), now())$q$, '%permission denied%', 'or insert');
SELECT t.raises('UPDATE public.blueprint_reports SET attempts = 0', '%permission denied%', 'or update');
SELECT t.raises('DELETE FROM public.blueprint_reports', '%permission denied%', 'or delete');
SELECT t.raises($q$SELECT public.blueprint_release_report(id, 'Granting myself more.') FROM ids$q$, '%permission denied%', 'or release attempts');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT t.raises($q$SELECT public.blueprint_report_view(browser, id, false) FROM ids$q$, '%permission denied%', 'anon cannot view');
SELECT t.raises($q$SELECT public.blueprint_claim_report(id, browser, false, 360) FROM ids$q$, '%permission denied%', 'anon cannot claim');
SELECT t.raises('SELECT * FROM public.blueprint_reports', '%permission denied%', 'anon cannot read');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT t.raises($q$SELECT public.blueprint_report_view(browser, id, false) FROM ids$q$, '%permission denied%', 'authenticated cannot view');
SELECT t.raises('SELECT * FROM public.blueprint_reports', '%permission denied%', 'authenticated cannot read');
RESET ROLE;

ROLLBACK;
