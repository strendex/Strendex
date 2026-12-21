-- =============================================================================
-- 20261211_01 — Saved Blueprint links
-- =============================================================================
--
-- Applied to staging (rnifjhxnxopyrueakxpz): present there when checked on
-- 2026-12-18, and used by the end-to-end test purchases. Applied to production
-- on 2026-12-19 (step 5 of docs/launch-runbook.md; its check returned "OK:
-- saved Blueprint links are in place and private"). Requires 20261107_01
-- and 20261125_01. Rehearsed on top of 20261216_01 by tests/sql/run-launch.sh.
--
-- ROLLBACK (run as one transaction, in this order; it removes every browser
-- added by a saved link, and those browsers lose access to the order again.
-- The buying browser keeps its access throughout):
--   BEGIN;
--   -- 1. Put blueprint_report_view and blueprint_claim_report back exactly as
--   --    20261125_01 created them (their grants and comments are kept by
--   --    CREATE OR REPLACE):
--   CREATE OR REPLACE FUNCTION public.blueprint_report_view(
--     p_browser_token_hash text,
--     p_order_id           uuid,
--     p_livemode           boolean
--   )
--   RETURNS jsonb
--   LANGUAGE plpgsql
--   STABLE
--   SECURITY DEFINER
--   SET search_path = ''
--   AS $$
--   DECLARE
--     v_order  public.blueprint_orders%ROWTYPE;
--     v_ent    public.blueprint_entitlements%ROWTYPE;
--     v_report public.blueprint_reports%ROWTYPE;
--     v_state  text;
--   BEGIN
--     IF p_browser_token_hash IS NULL OR p_livemode IS NULL THEN
--       RAISE EXCEPTION 'blueprint_report_view: missing argument';
--     END IF;
--
--     IF p_order_id IS NOT NULL THEN
--       SELECT * INTO v_order FROM public.blueprint_orders
--        WHERE id = p_order_id AND browser_token_hash = p_browser_token_hash AND livemode = p_livemode;
--     ELSE
--       SELECT * INTO v_order FROM public.blueprint_orders
--        WHERE browser_token_hash = p_browser_token_hash AND livemode = p_livemode
--          AND stripe_session_id IS NOT NULL
--        ORDER BY (payment_status = 'paid') DESC, created_at DESC, id
--        LIMIT 1;
--     END IF;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('state', 'not_found');
--     END IF;
--
--     IF v_order.payment_status <> 'paid' THEN
--       v_state := CASE v_order.payment_status
--         WHEN 'awaiting_payment' THEN 'confirming'
--         WHEN 'expired' THEN 'not_paid'
--         ELSE 'review' END;
--       RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id);
--     END IF;
--
--     SELECT * INTO v_ent FROM public.blueprint_entitlements WHERE order_id = v_order.id;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
--     END IF;
--     IF v_ent.state = 'revoked' THEN
--       RETURN jsonb_build_object('state', 'revoked', 'order_id', v_order.id);
--     END IF;
--
--     SELECT * INTO v_report FROM public.blueprint_reports WHERE order_id = v_order.id;
--
--     IF v_report.status = 'complete' THEN
--       IF v_ent.state = 'eligible' OR (
--            v_ent.state = 'suspended' AND v_ent.reason = 'partially_refunded'
--            AND v_order.refunded_amount_cents < v_order.amount_cents AND NOT v_order.disputed) THEN
--         RETURN jsonb_build_object('state', 'complete', 'order_id', v_order.id,
--           'report', v_report.report, 'schema_version', v_report.schema_version);
--       END IF;
--       RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
--     END IF;
--
--     IF v_ent.state <> 'eligible' THEN
--       RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
--     END IF;
--
--     IF v_report.order_id IS NULL THEN
--       v_state := 'ready';
--     ELSIF v_report.status = 'generating' AND v_report.lease_expires_at > now() THEN
--       v_state := 'generating';
--     ELSIF v_report.attempts >= v_report.attempts_allowed THEN
--       v_state := 'exhausted';
--     ELSIF v_report.retry_after > now() THEN
--       v_state := 'cooldown';
--     ELSE
--       v_state := 'retry';
--     END IF;
--
--     RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id,
--       'retry_after_seconds', CASE WHEN v_state = 'cooldown'
--         THEN ceil(extract(epoch FROM v_report.retry_after - now()))::integer END);
--   END;
--   $$;
--
--   CREATE OR REPLACE FUNCTION public.blueprint_claim_report(
--     p_order_id           uuid,
--     p_browser_token_hash text,
--     p_livemode           boolean,
--     p_lease_seconds      integer
--   )
--   RETURNS jsonb
--   LANGUAGE plpgsql
--   SECURITY DEFINER
--   SET search_path = ''
--   AS $$
--   DECLARE
--     v_view     jsonb;
--     v_snapshot public.blueprint_order_snapshots%ROWTYPE;
--     v_token    uuid := gen_random_uuid();
--     v_attempt  integer;
--   BEGIN
--     IF p_order_id IS NULL OR p_browser_token_hash IS NULL OR p_livemode IS NULL
--        OR p_lease_seconds IS NULL OR p_lease_seconds < 301 OR p_lease_seconds > 900 THEN
--       RAISE EXCEPTION 'blueprint_claim_report: invalid argument';
--     END IF;
--
--     -- Serialises claims for one order, and claims against refunds and disputes.
--     PERFORM 1 FROM public.blueprint_orders
--      WHERE id = p_order_id AND browser_token_hash = p_browser_token_hash AND livemode = p_livemode
--      FOR UPDATE;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('outcome', 'refused', 'state', 'not_found');
--     END IF;
--
--     -- Read after the lock, so it sees whatever the lock waited for.
--     v_view := public.blueprint_report_view(p_browser_token_hash, p_order_id, p_livemode);
--     IF v_view ->> 'state' NOT IN ('ready', 'retry') THEN
--       RETURN jsonb_build_object('outcome', 'refused') || (v_view - 'report' - 'schema_version');
--     END IF;
--
--     SELECT * INTO v_snapshot FROM public.blueprint_order_snapshots WHERE order_id = p_order_id;
--     IF NOT FOUND THEN
--       RETURN jsonb_build_object('outcome', 'refused', 'state', 'review', 'order_id', p_order_id);
--     END IF;
--
--     INSERT INTO public.blueprint_reports AS r (order_id, status, attempts, claim_token, lease_expires_at)
--     VALUES (p_order_id, 'generating', 1, v_token, clock_timestamp() + make_interval(secs => p_lease_seconds))
--     ON CONFLICT (order_id) DO UPDATE
--        SET last_failure_code = CASE WHEN r.status = 'generating' THEN 'interrupted' ELSE r.last_failure_code END,
--            status            = 'generating',
--            attempts          = r.attempts + 1,
--            claim_token       = v_token,
--            lease_expires_at  = EXCLUDED.lease_expires_at,
--            retry_after       = NULL,
--            updated_at        = now()
--     RETURNING r.attempts INTO v_attempt;
--
--     RETURN jsonb_build_object('outcome', 'claimed', 'order_id', p_order_id, 'claim_token', v_token,
--       'attempt', v_attempt, 'snapshot', v_snapshot.snapshot, 'snapshot_version', v_snapshot.schema_version);
--   END;
--   $$;
--
--   -- 2. Remove what this migration added:
--   DROP FUNCTION public.blueprint_add_order_browser(uuid, text, boolean);
--   DROP TABLE public.blueprint_order_browsers;
--   COMMIT;
--
-- What it does
--   A saved Blueprint link opens one paid order in any browser. The link
--   carries the order id and a key the server derives from it with
--   HMAC-SHA256 and BLUEPRINT_LINK_SECRET. The key is never stored: the
--   database only learns, after the server has checked the key, which extra
--   browser may open that one order.
--
--   blueprint_order_browsers        extra browsers allowed to open one order.
--                                   One row per (order, browser). Only the
--                                   SHA-256 of the browser's cookie token.
--   blueprint_add_order_browser(...)  adds one browser to one paid order.
--                                   service_role only, called after the key
--                                   has been checked.
--
-- Changes to existing functions (nothing else in them changes)
--   blueprint_report_view(text, uuid, boolean)
--     1. With an order id: the order matches when the browser bought it, as
--        before, OR the browser is listed for that order in
--        blueprint_order_browsers.
--     2. With no order id (the browser's newest order): the same rule, so a
--        browser that opened a saved link finds that order again. It still
--        never finds an order it was not listed for.
--   blueprint_claim_report(uuid, text, boolean, integer)
--     1. The ownership check before the row lock uses the same rule: the
--        buying browser OR a browser listed for that order.
--
--   Only the WHERE clauses that matched browser_token_hash change. Payment,
--   entitlement, states, attempts, leases and the return values are untouched.
--
-- Security model
--   - A listed browser reaches only the order it is listed for: every match is
--     on (order id, browser), and the buyer's other orders are never listed.
--   - RLS on with no policies. No API role, service_role included, holds any
--     privilege on the table: only the functions reach it.
--   - At most {MAX} browsers per order, so a leaked link cannot grow the table
--     without limit. A refund or dispute revokes access for every browser,
--     because the view checks the entitlement as before.
-- =============================================================================

BEGIN;

CREATE TABLE public.blueprint_order_browsers (
  order_id           uuid        NOT NULL REFERENCES public.blueprint_orders (id) ON DELETE CASCADE,
  -- SHA-256 hex of the added browser's cookie token. The token is never stored.
  browser_token_hash text        NOT NULL CHECK (browser_token_hash ~ '^[0-9a-f]{64}$'),
  added_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, browser_token_hash)
);

-- For the view's "newest order" lookup by browser.
CREATE INDEX blueprint_order_browsers_by_browser
  ON public.blueprint_order_browsers (browser_token_hash);

-- -----------------------------------------------------------------------------
-- Adds one browser to one paid order: added | already | not_found | full.
-- The caller has already checked the link's key; this checks the order.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_add_order_browser(
  p_order_id           uuid,
  p_browser_token_hash text,
  p_livemode           boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_buyer text;
BEGIN
  IF p_order_id IS NULL OR p_browser_token_hash IS NULL OR p_livemode IS NULL
     OR p_browser_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'blueprint_add_order_browser: invalid argument';
  END IF;

  -- The order's row lock serialises adds, so the limit below holds.
  SELECT browser_token_hash INTO v_buyer FROM public.blueprint_orders
   WHERE id = p_order_id AND livemode = p_livemode AND payment_status = 'paid'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_buyer = p_browser_token_hash
     OR EXISTS (SELECT 1 FROM public.blueprint_order_browsers
                 WHERE order_id = p_order_id AND browser_token_hash = p_browser_token_hash) THEN
    RETURN 'already';
  END IF;
  IF (SELECT count(*) FROM public.blueprint_order_browsers WHERE order_id = p_order_id) >= 20 THEN
    RETURN 'full';
  END IF;

  INSERT INTO public.blueprint_order_browsers (order_id, browser_token_hash)
  VALUES (p_order_id, p_browser_token_hash);
  RETURN 'added';
END;
$$;

-- -----------------------------------------------------------------------------
-- blueprint_report_view: as in 20261125_01, except the two ownership matches.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.blueprint_report_view(
  p_browser_token_hash text,
  p_order_id           uuid,
  p_livemode           boolean
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order  public.blueprint_orders%ROWTYPE;
  v_ent    public.blueprint_entitlements%ROWTYPE;
  v_report public.blueprint_reports%ROWTYPE;
  v_state  text;
BEGIN
  IF p_browser_token_hash IS NULL OR p_livemode IS NULL THEN
    RAISE EXCEPTION 'blueprint_report_view: missing argument';
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.blueprint_orders
     WHERE id = p_order_id AND livemode = p_livemode
       AND (browser_token_hash = p_browser_token_hash
            OR EXISTS (SELECT 1 FROM public.blueprint_order_browsers b
                        WHERE b.order_id = p_order_id AND b.browser_token_hash = p_browser_token_hash));
  ELSE
    SELECT * INTO v_order FROM public.blueprint_orders
     WHERE livemode = p_livemode
       AND (browser_token_hash = p_browser_token_hash
            OR id IN (SELECT b.order_id FROM public.blueprint_order_browsers b
                       WHERE b.browser_token_hash = p_browser_token_hash))
       AND stripe_session_id IS NOT NULL
     ORDER BY (payment_status = 'paid') DESC, created_at DESC, id
     LIMIT 1;
  END IF;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  IF v_order.payment_status <> 'paid' THEN
    v_state := CASE v_order.payment_status
      WHEN 'awaiting_payment' THEN 'confirming'
      WHEN 'expired' THEN 'not_paid'
      ELSE 'review' END;
    RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id);
  END IF;

  SELECT * INTO v_ent FROM public.blueprint_entitlements WHERE order_id = v_order.id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
  END IF;
  IF v_ent.state = 'revoked' THEN
    RETURN jsonb_build_object('state', 'revoked', 'order_id', v_order.id);
  END IF;

  SELECT * INTO v_report FROM public.blueprint_reports WHERE order_id = v_order.id;

  IF v_report.status = 'complete' THEN
    IF v_ent.state = 'eligible' OR (
         v_ent.state = 'suspended' AND v_ent.reason = 'partially_refunded'
         AND v_order.refunded_amount_cents < v_order.amount_cents AND NOT v_order.disputed) THEN
      RETURN jsonb_build_object('state', 'complete', 'order_id', v_order.id,
        'report', v_report.report, 'schema_version', v_report.schema_version);
    END IF;
    RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
  END IF;

  IF v_ent.state <> 'eligible' THEN
    RETURN jsonb_build_object('state', 'review', 'order_id', v_order.id);
  END IF;

  IF v_report.order_id IS NULL THEN
    v_state := 'ready';
  ELSIF v_report.status = 'generating' AND v_report.lease_expires_at > now() THEN
    v_state := 'generating';
  ELSIF v_report.attempts >= v_report.attempts_allowed THEN
    v_state := 'exhausted';
  ELSIF v_report.retry_after > now() THEN
    v_state := 'cooldown';
  ELSE
    v_state := 'retry';
  END IF;

  RETURN jsonb_build_object('state', v_state, 'order_id', v_order.id,
    'retry_after_seconds', CASE WHEN v_state = 'cooldown'
      THEN ceil(extract(epoch FROM v_report.retry_after - now()))::integer END);
END;
$$;

-- -----------------------------------------------------------------------------
-- blueprint_claim_report: as in 20261125_01, except the ownership match.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.blueprint_claim_report(
  p_order_id           uuid,
  p_browser_token_hash text,
  p_livemode           boolean,
  p_lease_seconds      integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_view     jsonb;
  v_snapshot public.blueprint_order_snapshots%ROWTYPE;
  v_token    uuid := gen_random_uuid();
  v_attempt  integer;
BEGIN
  IF p_order_id IS NULL OR p_browser_token_hash IS NULL OR p_livemode IS NULL
     OR p_lease_seconds IS NULL OR p_lease_seconds < 301 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'blueprint_claim_report: invalid argument';
  END IF;

  -- Serialises claims for one order, and claims against refunds and disputes.
  PERFORM 1 FROM public.blueprint_orders
   WHERE id = p_order_id AND livemode = p_livemode
     AND (browser_token_hash = p_browser_token_hash
          OR EXISTS (SELECT 1 FROM public.blueprint_order_browsers b
                      WHERE b.order_id = p_order_id AND b.browser_token_hash = p_browser_token_hash))
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'refused', 'state', 'not_found');
  END IF;

  -- Read after the lock, so it sees whatever the lock waited for.
  v_view := public.blueprint_report_view(p_browser_token_hash, p_order_id, p_livemode);
  IF v_view ->> 'state' NOT IN ('ready', 'retry') THEN
    RETURN jsonb_build_object('outcome', 'refused') || (v_view - 'report' - 'schema_version');
  END IF;

  SELECT * INTO v_snapshot FROM public.blueprint_order_snapshots WHERE order_id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'refused', 'state', 'review', 'order_id', p_order_id);
  END IF;

  INSERT INTO public.blueprint_reports AS r (order_id, status, attempts, claim_token, lease_expires_at)
  VALUES (p_order_id, 'generating', 1, v_token, clock_timestamp() + make_interval(secs => p_lease_seconds))
  ON CONFLICT (order_id) DO UPDATE
     SET last_failure_code = CASE WHEN r.status = 'generating' THEN 'interrupted' ELSE r.last_failure_code END,
         status            = 'generating',
         attempts          = r.attempts + 1,
         claim_token       = v_token,
         lease_expires_at  = EXCLUDED.lease_expires_at,
         retry_after       = NULL,
         updated_at        = now()
  RETURNING r.attempts INTO v_attempt;

  RETURN jsonb_build_object('outcome', 'claimed', 'order_id', p_order_id, 'claim_token', v_token,
    'attempt', v_attempt, 'snapshot', v_snapshot.snapshot, 'snapshot_version', v_snapshot.schema_version);
END;
$$;

COMMENT ON TABLE public.blueprint_order_browsers IS
  'Extra browsers (cookie token SHA-256 only) allowed to open one paid Blueprint order through a saved link. Reached only through functions.';
COMMENT ON FUNCTION public.blueprint_add_order_browser(uuid, text, boolean) IS
  'Adds one browser to one paid order after the server has checked the saved link key. service_role only.';

-- -----------------------------------------------------------------------------
-- Access control
-- -----------------------------------------------------------------------------
ALTER TABLE public.blueprint_order_browsers ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.blueprint_order_browsers FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_add_order_browser(uuid, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_add_order_browser(uuid, text, boolean) TO service_role;

-- Abort the whole migration if the result is not what the comments above claim.
DO $$
DECLARE
  v_role text;
  v_privilege text;
  v_function text;
  v_callable constant text[] := ARRAY[
    'public.blueprint_add_order_browser(uuid, text, boolean)',
    'public.blueprint_report_view(text, uuid, boolean)',
    'public.blueprint_claim_report(uuid, text, boolean, integer)'];
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(v_role, 'public.blueprint_order_browsers', v_privilege) THEN
        RAISE EXCEPTION 'ABORT: % holds % on blueprint_order_browsers', v_role, v_privilege;
      END IF;
    END LOOP;
    FOREACH v_function IN ARRAY v_callable LOOP
      IF has_function_privilege(v_role, v_function, 'EXECUTE') <> (v_role = 'service_role') THEN
        RAISE EXCEPTION 'ABORT: wrong EXECUTE for % on %', v_role, v_function;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

COMMIT;
