-- =============================================================================
-- 20261125_01 — Performance Blueprint reports
-- =============================================================================
--
-- Applied to production (rgnwrlivldzqeaxhhvet): every table, column,
-- constraint, index, trigger, function and grant it creates was present there,
-- with the definitions in this file, when checked on 2026-12-18. It was pasted
-- into the SQL editor, so Supabase's migration list does not show it.
-- Requires 20261107_01. ADDITIVE ONLY: one new table, its trigger and new
-- functions. It touches no existing object.
--
-- What it creates
--   blueprint_reports             one row per order once generation has been
--                                 started: attempts, the current claim, and the
--                                 finished report.
--   blueprint_report_view(...)    what the buying browser may see of its order.
--   blueprint_claim_report(...)   the only way to start an attempt.
--   blueprint_complete_report(...)  stores the finished report, once.
--   blueprint_fail_report(...)    records a failed attempt.
--   blueprint_release_report(...) allows one more attempt. Owner only.
--
-- Ownership and entitlement
--   view and claim take the SHA-256 of the buying browser's cookie token and
--   match it in the same statement that finds the order, so an order id alone
--   reaches nothing. Another browser's order and an unknown order look the same.
--   An attempt needs a paid order whose entitlement is `eligible`.
--   A finished report is shown while the entitlement is `eligible`, or while it
--   is suspended ONLY because of a partial refund. A full refund or a dispute
--   revokes the entitlement, and the report is then not returned.
--
-- Attempts
--   One model call per claim. Two counted attempts per order. The claim counts
--   the attempt before anything is sent, so a crash cannot hide one;
--   blueprint_fail_report uncounts it only when the caller says nothing can have
--   been billed. The claim takes the order's row lock first, the lock
--   blueprint_apply_stripe_fact also takes first, so a refund and a claim are
--   always ordered.
--
-- Leases and fencing
--   This is not a queue: nothing here starts or resumes work. A claim holds a
--   lease longer than the application's execution limit. If the work dies, the
--   lease runs out and the view stops saying `generating` by itself: no job has
--   to run. A claim's token fences its writes, so a late writer whose claim was
--   replaced changes nothing. A late writer whose claim was NOT replaced may
--   still store its report.
--
-- Persistence
--   A finished report never changes, and no row is deleted, enforced by trigger
--   for every writer. A retention policy will need its own migration.
--
-- Security model
--   - RLS on with no policies. No API role, service_role included, holds any
--     privilege on the table: only the functions reach it.
--   - service_role can call view, claim, complete and fail. Whoever holds that
--     key can therefore assert a result, so it must stay server-only.
--
-- ROLLBACK (only while no real report exists; review the data first):
--   DROP FUNCTION public.blueprint_release_report(uuid, text);
--   DROP FUNCTION public.blueprint_fail_report(uuid, uuid, text, boolean, integer, integer, integer);
--   DROP FUNCTION public.blueprint_complete_report(uuid, uuid, jsonb, integer, text, text, uuid, text, integer, integer);
--   DROP FUNCTION public.blueprint_claim_report(uuid, text, boolean, integer);
--   DROP FUNCTION public.blueprint_report_view(text, uuid, boolean);
--   DROP TABLE public.blueprint_reports;
--   DROP FUNCTION public.blueprint_report_guard();
-- =============================================================================

BEGIN;

CREATE TABLE public.blueprint_reports (
  order_id           uuid        PRIMARY KEY REFERENCES public.blueprint_orders (id) ON DELETE RESTRICT,
  status             text        NOT NULL CHECK (status IN ('generating', 'failed', 'complete')),
  attempts           integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  attempts_allowed   integer     NOT NULL DEFAULT 2 CHECK (attempts_allowed BETWEEN 2 AND 20),
  -- The current attempt's fencing token; kept on a finished row so its own
  -- repeated save is recognised.
  claim_token        uuid        NOT NULL,
  lease_expires_at   timestamptz NOT NULL,
  -- Not before this time, after a failure worth waiting out.
  retry_after        timestamptz,
  -- A fixed code, never provider text or anything the athlete entered.
  last_failure_code  text        CHECK (last_failure_code ~ '^[a-z0-9_]{1,64}$'),
  release_note       text,
  released_at        timestamptz,
  -- Summed over every attempt that reported usage, finished or not.
  input_tokens       integer     NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens      integer     NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  report             jsonb       CHECK (report IS NULL OR (jsonb_typeof(report) = 'object' AND octet_length(report::text) <= 131072)),
  schema_version     integer     CHECK (schema_version = 1),
  model              text,
  prompt_version     text,
  dataset_version_id uuid,
  score_version      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  CONSTRAINT blueprint_reports_complete_has_everything CHECK (
    (status = 'complete') = (report IS NOT NULL)
    AND (status <> 'complete' OR (
      schema_version IS NOT NULL AND model IS NOT NULL AND prompt_version IS NOT NULL
      AND dataset_version_id IS NOT NULL AND score_version IS NOT NULL AND completed_at IS NOT NULL))
  ),
  CONSTRAINT blueprint_reports_failed_has_code CHECK (status <> 'failed' OR last_failure_code IS NOT NULL),
  CONSTRAINT blueprint_reports_attempts_within_limit CHECK (attempts <= attempts_allowed)
);

CREATE FUNCTION public.blueprint_report_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'blueprint_reports: a report row cannot be deleted';
  END IF;
  IF OLD.status = 'complete' THEN
    RAISE EXCEPTION 'blueprint_reports: a finished report cannot change';
  END IF;
  IF NEW.order_id <> OLD.order_id THEN
    RAISE EXCEPTION 'blueprint_reports: a report cannot move to another order';
  END IF;
  IF NEW.attempts_allowed <> OLD.attempts_allowed
     AND COALESCE(current_setting('strendex.blueprint_report_release', true), '') <> 'on' THEN
    RAISE EXCEPTION 'blueprint_reports: the attempt limit changes only by release';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER blueprint_reports_guard
  BEFORE UPDATE OR DELETE ON public.blueprint_reports
  FOR EACH ROW EXECUTE FUNCTION public.blueprint_report_guard();

-- -----------------------------------------------------------------------------
-- What this browser may see of one of its orders. With no order id: its newest
-- paid order, else its newest order that reached Checkout.
--   not_found    no such order for this browser
--   confirming   checkout opened, no payment recorded yet
--   not_paid     the checkout expired unpaid
--   review       a person has to look at the order
--   revoked      fully refunded or disputed
--   ready        paid, nothing started
--   generating   an attempt holds an unexpired lease
--   retry        the last attempt failed or was interrupted; another is allowed
--   cooldown     as retry, but not yet
--   exhausted    no attempts left
--   complete     with the report
-- One statement-level snapshot (STABLE), so ownership, entitlement and report
-- are always read together.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_report_view(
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
     WHERE id = p_order_id AND browser_token_hash = p_browser_token_hash AND livemode = p_livemode;
  ELSE
    SELECT * INTO v_order FROM public.blueprint_orders
     WHERE browser_token_hash = p_browser_token_hash AND livemode = p_livemode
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
-- Start one attempt, atomically. Returns the order's own snapshot, the only
-- questionnaire an attempt may use.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_claim_report(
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
   WHERE id = p_order_id AND browser_token_hash = p_browser_token_hash AND livemode = p_livemode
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

-- -----------------------------------------------------------------------------
-- Store the finished report: stored | already_stored | lost_claim.
-- Stored whatever has happened to the entitlement meanwhile; the view decides
-- whether it may be shown.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_complete_report(
  p_order_id           uuid,
  p_claim_token        uuid,
  p_report             jsonb,
  p_schema_version     integer,
  p_model              text,
  p_prompt_version     text,
  p_dataset_version_id uuid,
  p_score_version      text,
  p_input_tokens       integer,
  p_output_tokens      integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_report public.blueprint_reports%ROWTYPE;
BEGIN
  SELECT * INTO v_report FROM public.blueprint_reports WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR p_claim_token IS NULL OR v_report.claim_token <> p_claim_token THEN
    RETURN 'lost_claim';
  END IF;
  IF v_report.status = 'complete' THEN
    RETURN 'already_stored';
  END IF;
  IF v_report.status <> 'generating' THEN
    RETURN 'lost_claim';
  END IF;

  UPDATE public.blueprint_reports
     SET status = 'complete', report = p_report, schema_version = p_schema_version, model = p_model,
         prompt_version = p_prompt_version, dataset_version_id = p_dataset_version_id,
         score_version = p_score_version,
         input_tokens = input_tokens + GREATEST(COALESCE(p_input_tokens, 0), 0),
         output_tokens = output_tokens + GREATEST(COALESCE(p_output_tokens, 0), 0),
         retry_after = NULL, completed_at = now(), updated_at = now()
   WHERE order_id = p_order_id;
  RETURN 'stored';
END;
$$;

-- -----------------------------------------------------------------------------
-- Record a failed attempt: recorded | lost_claim. The purchase is untouched.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_fail_report(
  p_order_id            uuid,
  p_claim_token         uuid,
  p_code                text,
  p_counted             boolean,
  p_retry_after_seconds integer,
  p_input_tokens        integer,
  p_output_tokens       integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_report public.blueprint_reports%ROWTYPE;
BEGIN
  IF p_code IS NULL OR p_counted IS NULL OR p_retry_after_seconds IS NULL
     OR p_retry_after_seconds < 0 OR p_retry_after_seconds > 90000 THEN
    RAISE EXCEPTION 'blueprint_fail_report: invalid argument';
  END IF;

  SELECT * INTO v_report FROM public.blueprint_reports WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR p_claim_token IS NULL OR v_report.claim_token <> p_claim_token
     OR v_report.status <> 'generating' THEN
    RETURN 'lost_claim';
  END IF;

  UPDATE public.blueprint_reports
     SET status = 'failed', last_failure_code = p_code,
         attempts = attempts - CASE WHEN p_counted THEN 0 ELSE 1 END,
         retry_after = CASE WHEN p_retry_after_seconds > 0
                            THEN now() + make_interval(secs => p_retry_after_seconds) END,
         input_tokens = input_tokens + GREATEST(COALESCE(p_input_tokens, 0), 0),
         output_tokens = output_tokens + GREATEST(COALESCE(p_output_tokens, 0), 0),
         updated_at = now()
   WHERE order_id = p_order_id;
  RETURN 'recorded';
END;
$$;

-- -----------------------------------------------------------------------------
-- Allow one more attempt after a person has looked. Not granted to any API
-- role: run it from the SQL editor.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_release_report(p_order_id uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_report public.blueprint_reports%ROWTYPE;
BEGIN
  IF p_note IS NULL OR char_length(btrim(p_note)) < 10 THEN
    RAISE EXCEPTION 'blueprint_release_report: a note of at least 10 characters is required';
  END IF;

  SELECT * INTO v_report FROM public.blueprint_reports WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'blueprint_release_report: nothing has been attempted for this order';
  END IF;
  IF v_report.status = 'complete' THEN
    RAISE EXCEPTION 'blueprint_release_report: the report is already finished';
  END IF;
  IF v_report.status = 'generating' AND v_report.lease_expires_at > now() THEN
    RAISE EXCEPTION 'blueprint_release_report: an attempt is still running';
  END IF;

  PERFORM set_config('strendex.blueprint_report_release', 'on', true);
  UPDATE public.blueprint_reports
     SET attempts_allowed = GREATEST(attempts_allowed, attempts + 1), retry_after = NULL,
         release_note = p_note, released_at = now(), updated_at = now()
   WHERE order_id = p_order_id
  RETURNING * INTO v_report;
  PERFORM set_config('strendex.blueprint_report_release', 'off', true);

  RETURN jsonb_build_object('order_id', p_order_id, 'attempts', v_report.attempts,
    'attempts_allowed', v_report.attempts_allowed);
END;
$$;

COMMENT ON TABLE public.blueprint_reports IS
  'Generation attempts and the finished report for a paid Blueprint order. Reached only through the blueprint_*_report functions. No names or emails.';
COMMENT ON FUNCTION public.blueprint_report_view(text, uuid, boolean) IS
  'What the buying browser may see of its order, including a finished report it is entitled to. service_role only.';
COMMENT ON FUNCTION public.blueprint_claim_report(uuid, text, boolean, integer) IS
  'Atomically starts one generation attempt for an eligible paid order and returns its snapshot. service_role only.';
COMMENT ON FUNCTION public.blueprint_release_report(uuid, text) IS
  'Allows one more attempt after manual review. Owner only; not callable through the API.';

-- -----------------------------------------------------------------------------
-- Access control
-- -----------------------------------------------------------------------------
ALTER TABLE public.blueprint_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.blueprint_reports FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_report_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_report_view(text, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_claim_report(uuid, text, boolean, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_complete_report(uuid, uuid, jsonb, integer, text, text, uuid, text, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_fail_report(uuid, uuid, text, boolean, integer, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_release_report(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.blueprint_report_view(text, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_claim_report(uuid, text, boolean, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_complete_report(uuid, uuid, jsonb, integer, text, text, uuid, text, integer, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_fail_report(uuid, uuid, text, boolean, integer, integer, integer) TO service_role;

-- Abort the whole migration if the result is not what the comments above claim.
DO $$
DECLARE
  v_role text;
  v_privilege text;
  v_function text;
  v_callable constant text[] := ARRAY[
    'public.blueprint_report_view(text, uuid, boolean)',
    'public.blueprint_claim_report(uuid, text, boolean, integer)',
    'public.blueprint_complete_report(uuid, uuid, jsonb, integer, text, text, uuid, text, integer, integer)',
    'public.blueprint_fail_report(uuid, uuid, text, boolean, integer, integer, integer)'];
  v_release constant text := 'public.blueprint_release_report(uuid, text)';
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(v_role, 'public.blueprint_reports', v_privilege) THEN
        RAISE EXCEPTION 'ABORT: % holds % on blueprint_reports', v_role, v_privilege;
      END IF;
    END LOOP;
    IF has_function_privilege(v_role, v_release, 'EXECUTE') THEN
      RAISE EXCEPTION 'ABORT: % can release attempts', v_role;
    END IF;
    FOREACH v_function IN ARRAY v_callable LOOP
      IF has_function_privilege(v_role, v_function, 'EXECUTE') <> (v_role = 'service_role') THEN
        RAISE EXCEPTION 'ABORT: wrong EXECUTE for % on %', v_role, v_function;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

COMMIT;
