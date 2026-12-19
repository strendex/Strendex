-- =============================================================================
-- 20261107_01 — Performance Blueprint orders, eligibility and Stripe ledger
-- =============================================================================
--
-- Applied to production (rgnwrlivldzqeaxhhvet): every table, column,
-- constraint, index, trigger, function and grant it creates was present there,
-- with the definitions in this file, when checked on 2026-12-18. It was pasted
-- into the SQL editor, so Supabase's migration list does not show it.
-- ADDITIVE ONLY: four new tables, their triggers and new functions. It touches
-- no existing object.
--
-- What it creates
--   blueprint_orders           one row per checkout attempt: the buying browser
--                              (as a hash), what is owed, what Stripe confirmed,
--                              and any refund or dispute.
--   blueprint_order_snapshots  the validated questionnaire the order was bought
--                              with. Immutable. Deleted only once the order is
--                              provably abandoned.
--   blueprint_entitlements     whether a paid order may be used to generate a
--                              report. Separate from payment on purpose: a paid
--                              order can be suspended or revoked.
--   blueprint_stripe_events    every applied Stripe event id, for idempotency.
--   blueprint_open_checkout(...)        the only way to create an order.
--   blueprint_apply_stripe_fact(...)    the only automatic payment writer.
--   blueprint_supersede_unshown_order(...)  sets aside an order nobody saw.
--   blueprint_cleanup_abandoned(...)    deletes abandoned snapshots.
--   blueprint_resolve_entitlement(...)  manual review. Owner only.
--
-- What the webhook passes in
--   Facts read from Stripe's API after the signed event arrives, never the
--   event payload itself. See lib/server/payments/webhook.ts.
--
-- Browser binding
--   Every order belongs to the browser that started it, stored only as the
--   SHA-256 of a 256-bit random cookie token. Idempotency keys and the
--   questionnaire fingerprint are scoped to that hash, so another browser can
--   never reach an order, whatever identifiers it sends. The fingerprint is an
--   HMAC keyed by the raw token, so the database cannot reverse it.
--
-- One payable checkout per questionnaire per browser
--   A partial unique index allows one open order per (browser, fingerprint).
--   Every session expires 60 minutes after its order was created
--   (lib/server/payments/checkout.ts), so after 65 minutes an open order can no
--   longer be paid and may be superseded by a new one. A superseded order can
--   never get a Checkout Session afterwards, so a request still waiting on
--   Stripe cannot show a second payable session. A completed purchase
--   blocks another one for the same questionnaire unless the caller says the
--   repeat is intended.
--
-- Snapshot retention
--   A snapshot is deleted only when its order is expired, at least 24 hours
--   old, and has no payment, refund or dispute recorded. A trigger enforces
--   this for every writer. Payment and audit rows are never deleted. An order
--   that never stored a checkout URL was never shown, so it is expired after
--   two hours, once any session Stripe made for it has certainly expired.
--
-- Security model, stated precisely
--   - RLS on with no policies. anon and authenticated hold nothing.
--   - service_role can read orders and snapshots and attach a Checkout Session
--     once. It cannot insert or delete rows, write payment, refund, eligibility
--     or snapshot data directly, write the ledger, or call manual resolution.
--   - service_role CAN call the checkout, fact and cleanup functions. Anyone
--     holding the service key can therefore assert a payment fact, so that key
--     must stay server-only. What the functions guarantee regardless of caller:
--     a paid record must match the fixed price, eligibility never moves back
--     towards eligible without a person resolving it, and a snapshot of a paid
--     or unresolved order is never deleted.
--   - Default privileges on this project grant new objects to public roles, so
--     every grant is revoked explicitly and asserted at the end.
--   - RLS is ENABLE, not FORCE: FORCE would also bind the owner, which owns the
--     SECURITY DEFINER functions.
--
-- Eligibility
--   eligible < suspended < revoked. Automatic changes only ever move right.
--     revoked    a full refund, or any dispute, ever. A won dispute or a failed
--                refund does not undo it.
--     suspended  a partial refund, or an anomaly after payment. Needs review.
--   A refund or dispute recorded before the payment is confirmed still applies
--   when the payment arrives. Triggers refuse any move to the left unless
--   blueprint_resolve_entitlement is doing it.
--
-- Payment status
--   awaiting_payment -> paid | expired | needs_review
--   paid stays paid (refunds are recorded beside it, not instead of it)
--   expired + a later payment -> needs_review (Stripe cannot complete an
--   expired session, so this is an anomaly for a person to resolve)
--
-- ROLLBACK (only while no real order exists; review the data first):
--   DROP FUNCTION public.blueprint_resolve_entitlement(uuid, text, text);
--   DROP FUNCTION public.blueprint_cleanup_abandoned(integer);
--   DROP FUNCTION public.blueprint_supersede_unshown_order(uuid, text);
--   DROP FUNCTION public.blueprint_open_checkout(text, text, text, jsonb, integer, boolean, integer, text, boolean);
--   DROP FUNCTION public.blueprint_apply_stripe_fact(text, text, boolean, uuid, text, text, text, text, integer, text, integer, boolean, text);
--   DROP FUNCTION public.blueprint_order_view(public.blueprint_orders);
--   DROP TABLE public.blueprint_stripe_events;
--   DROP TABLE public.blueprint_entitlements;
--   DROP TABLE public.blueprint_order_snapshots;
--   DROP TABLE public.blueprint_orders;
--   DROP FUNCTION public.blueprint_snapshot_is_abandoned(uuid);
--   DROP FUNCTION public.blueprint_snapshot_guard();
--   DROP FUNCTION public.blueprint_entitlement_guard();
--   DROP FUNCTION public.blueprint_order_guard();
--   DROP FUNCTION public.blueprint_entitlement_rank(text);
-- =============================================================================

BEGIN;

CREATE TABLE public.blueprint_orders (
  id                        uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  product                   text        NOT NULL DEFAULT 'performance_blueprint'
                                        CHECK (product = 'performance_blueprint'),
  -- SHA-256 hex of the buying browser's cookie token. The token is never stored.
  browser_token_hash        text        NOT NULL CHECK (browser_token_hash ~ '^[0-9a-f]{64}$'),
  idempotency_key           text        NOT NULL
                                        CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  -- HMAC of the normalised questionnaire, keyed by the raw token.
  request_fingerprint       text        NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  superseded_at             timestamptz,
  snapshot_deleted_at       timestamptz,
  livemode                  boolean     NOT NULL,
  -- The only supported price. Changing it needs a migration, on purpose.
  amount_cents              integer     NOT NULL CHECK (amount_cents = 500),
  currency                  text        NOT NULL CHECK (currency = 'usd'),
  payment_status            text        NOT NULL DEFAULT 'awaiting_payment'
                                        CHECK (payment_status IN ('awaiting_payment', 'paid', 'expired', 'needs_review')),
  review_reason             text,
  stripe_session_id         text        UNIQUE,
  checkout_url              text,
  session_expires_at        timestamptz,
  stripe_payment_intent_id  text        UNIQUE,
  paid_amount_cents         integer,
  paid_currency             text,
  paid_at                   timestamptz,
  refunded_amount_cents     integer     NOT NULL DEFAULT 0 CHECK (refunded_amount_cents >= 0),
  disputed                  boolean     NOT NULL DEFAULT false,
  first_reversal_at         timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blueprint_orders_paid_is_proven CHECK (
    payment_status <> 'paid' OR (
      paid_at IS NOT NULL
      AND stripe_session_id IS NOT NULL
      AND stripe_payment_intent_id IS NOT NULL
      AND paid_amount_cents = amount_cents
      AND paid_currency = currency
    )
  ),
  CONSTRAINT blueprint_orders_review_has_reason CHECK (
    payment_status <> 'needs_review' OR review_reason IS NOT NULL
  ),
  CONSTRAINT blueprint_orders_key_per_browser UNIQUE (browser_token_hash, idempotency_key)
);

CREATE UNIQUE INDEX blueprint_orders_one_open_per_questionnaire
  ON public.blueprint_orders (browser_token_hash, request_fingerprint)
  WHERE payment_status = 'awaiting_payment' AND superseded_at IS NULL;
CREATE INDEX blueprint_orders_cleanup_idx ON public.blueprint_orders (payment_status, created_at);

CREATE TABLE public.blueprint_order_snapshots (
  order_id        uuid        PRIMARY KEY REFERENCES public.blueprint_orders (id) ON DELETE RESTRICT,
  schema_version  integer     NOT NULL CHECK (schema_version = 1),
  snapshot        jsonb       NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND pg_column_size(snapshot) <= 16384),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.blueprint_entitlements (
  order_id        uuid        PRIMARY KEY REFERENCES public.blueprint_orders (id) ON DELETE RESTRICT,
  state           text        NOT NULL CHECK (state IN ('eligible', 'suspended', 'revoked')),
  reason          text,
  resolution_note text,
  resolved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blueprint_entitlements_restriction_has_reason CHECK (
    state = 'eligible' OR reason IS NOT NULL
  )
);

CREATE TABLE public.blueprint_stripe_events (
  event_id          text        PRIMARY KEY,
  event_type        text        NOT NULL,
  livemode          boolean     NOT NULL,
  order_id          uuid        NOT NULL REFERENCES public.blueprint_orders (id) ON DELETE RESTRICT,
  -- The refund, dispute, charge or session the event was about.
  stripe_object_id  text        NOT NULL,
  fact_kind         text        NOT NULL,
  outcome           text        NOT NULL CHECK (outcome IN ('applied', 'ignored', 'review_required')),
  received_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX blueprint_stripe_events_order_id_idx ON public.blueprint_stripe_events (order_id);
CREATE INDEX blueprint_stripe_events_object_id_idx ON public.blueprint_stripe_events (stripe_object_id);

-- -----------------------------------------------------------------------------
-- Guards that hold for every writer, including the owner, unless the manual
-- resolution function has marked this transaction.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_entitlement_rank(p_state text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_state WHEN 'eligible' THEN 0 WHEN 'suspended' THEN 1 WHEN 'revoked' THEN 2 END;
$$;

CREATE FUNCTION public.blueprint_order_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  -- COALESCE: an unset setting is NULL, and NOT NULL would wave a change through.
  v_manual boolean := COALESCE(current_setting('strendex.blueprint_manual_resolution', true), '') = 'on';
BEGIN
  IF OLD.stripe_session_id IS NOT NULL AND NEW.stripe_session_id IS DISTINCT FROM OLD.stripe_session_id THEN
    RAISE EXCEPTION 'blueprint_orders: a Checkout Session cannot be replaced';
  END IF;
  IF OLD.stripe_payment_intent_id IS NOT NULL
     AND NEW.stripe_payment_intent_id IS DISTINCT FROM OLD.stripe_payment_intent_id THEN
    RAISE EXCEPTION 'blueprint_orders: a PaymentIntent cannot be replaced';
  END IF;
  IF NEW.refunded_amount_cents < OLD.refunded_amount_cents OR (OLD.disputed AND NOT NEW.disputed) THEN
    RAISE EXCEPTION 'blueprint_orders: refunds and disputes are never erased';
  END IF;
  -- A superseded order was set aside unshown or unpayable. It never gets a
  -- Checkout Session afterwards, so a request that was still waiting on Stripe
  -- when it was set aside cannot show a second payable session.
  IF NEW.superseded_at IS NOT NULL AND (
       NEW.stripe_session_id IS DISTINCT FROM OLD.stripe_session_id
       OR NEW.checkout_url IS DISTINCT FROM OLD.checkout_url
       OR NEW.session_expires_at IS DISTINCT FROM OLD.session_expires_at) THEN
    RAISE EXCEPTION 'blueprint_orders: a superseded order cannot get a Checkout Session';
  END IF;
  IF OLD.payment_status = 'paid' AND NEW.payment_status <> 'paid' AND NOT v_manual THEN
    RAISE EXCEPTION 'blueprint_orders: a recorded payment cannot be undone';
  END IF;
  IF OLD.payment_status IN ('expired', 'needs_review') AND NEW.payment_status IN ('awaiting_payment', 'paid')
     AND NOT v_manual THEN
    RAISE EXCEPTION 'blueprint_orders: % cannot change automatically', OLD.payment_status;
  END IF;
  IF NEW.amount_cents <> OLD.amount_cents OR NEW.currency <> OLD.currency OR NEW.livemode <> OLD.livemode THEN
    RAISE EXCEPTION 'blueprint_orders: what is owed cannot change';
  END IF;
  IF NEW.browser_token_hash <> OLD.browser_token_hash OR NEW.idempotency_key <> OLD.idempotency_key
     OR NEW.request_fingerprint <> OLD.request_fingerprint OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'blueprint_orders: an order cannot move to another browser or questionnaire';
  END IF;
  IF (OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at)
     OR (OLD.snapshot_deleted_at IS NOT NULL AND NEW.snapshot_deleted_at IS DISTINCT FROM OLD.snapshot_deleted_at) THEN
    RAISE EXCEPTION 'blueprint_orders: supersession and snapshot deletion are permanent';
  END IF;
  RETURN NEW;
END;
$$;

-- What "abandoned" means, in one place: used by the delete guard and cleanup.
CREATE FUNCTION public.blueprint_snapshot_is_abandoned(p_order_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.blueprint_orders o
     WHERE o.id = p_order_id
       AND o.payment_status = 'expired'
       AND o.created_at < now() - interval '24 hours'
       AND o.paid_amount_cents IS NULL
       AND o.stripe_payment_intent_id IS NULL
       AND o.refunded_amount_cents = 0
       AND NOT o.disputed
  );
$$;

CREATE FUNCTION public.blueprint_snapshot_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'blueprint_order_snapshots: a snapshot cannot change';
  END IF;
  IF NOT public.blueprint_snapshot_is_abandoned(OLD.order_id) THEN
    RAISE EXCEPTION 'blueprint_order_snapshots: only an abandoned order''s snapshot can be deleted';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER blueprint_order_snapshots_guard
  BEFORE UPDATE OR DELETE ON public.blueprint_order_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.blueprint_snapshot_guard();

-- The fields of an order the application may see. Never the token hash.
CREATE FUNCTION public.blueprint_order_view(o public.blueprint_orders) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', o.id, 'payment_status', o.payment_status, 'livemode', o.livemode,
    'amount_cents', o.amount_cents, 'currency', o.currency, 'checkout_url', o.checkout_url,
    'session_expires_at', o.session_expires_at, 'superseded_at', o.superseded_at, 'created_at', o.created_at);
$$;

-- -----------------------------------------------------------------------------
-- Creating an order. Outcomes:
--   created           a new order and its snapshot
--   replayed          this browser already used this idempotency key
--   existing_open     this browser already has a payable order for this
--                     questionnaire (another tab, a double click)
--   key_conflict      this key was used by this browser for a different questionnaire
--   already_purchased this browser bought this questionnaire; repeat needs p_allow_repeat
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_open_checkout(
  p_browser_token_hash  text,
  p_idempotency_key     text,
  p_request_fingerprint text,
  p_snapshot            jsonb,
  p_snapshot_version    integer,
  p_livemode            boolean,
  p_amount_cents        integer,
  p_currency            text,
  p_allow_repeat        boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order   public.blueprint_orders%ROWTYPE;
  v_attempt integer := 0;
BEGIN
  IF p_browser_token_hash IS NULL OR p_request_fingerprint IS NULL OR p_snapshot IS NULL
     OR p_livemode IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'blueprint_open_checkout: missing argument';
  END IF;

  LOOP
    v_attempt := v_attempt + 1;

    SELECT * INTO v_order FROM public.blueprint_orders
     WHERE browser_token_hash = p_browser_token_hash AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_order.request_fingerprint <> p_request_fingerprint THEN
        RETURN jsonb_build_object('outcome', 'key_conflict');
      END IF;
      RETURN jsonb_build_object('outcome', 'replayed', 'order', public.blueprint_order_view(v_order));
    END IF;

    SELECT * INTO v_order FROM public.blueprint_orders
     WHERE browser_token_hash = p_browser_token_hash AND request_fingerprint = p_request_fingerprint
       AND payment_status = 'awaiting_payment' AND superseded_at IS NULL
     FOR UPDATE;
    IF FOUND THEN
      IF v_order.created_at > now() - interval '65 minutes' THEN
        RETURN jsonb_build_object('outcome', 'existing_open', 'order', public.blueprint_order_view(v_order));
      END IF;
      -- Its session has expired at Stripe, so it can no longer be paid. It
      -- stays awaiting_payment, so a late webhook for it is still recorded.
      UPDATE public.blueprint_orders SET superseded_at = now(), updated_at = now() WHERE id = v_order.id;
    END IF;

    IF NOT COALESCE(p_allow_repeat, false) AND EXISTS (
      SELECT 1 FROM public.blueprint_orders
       WHERE browser_token_hash = p_browser_token_hash AND request_fingerprint = p_request_fingerprint
         AND payment_status IN ('paid', 'needs_review')
    ) THEN
      RETURN jsonb_build_object('outcome', 'already_purchased');
    END IF;

    BEGIN
      INSERT INTO public.blueprint_orders
        (browser_token_hash, idempotency_key, request_fingerprint, livemode, amount_cents, currency)
      VALUES (p_browser_token_hash, p_idempotency_key, p_request_fingerprint, p_livemode, p_amount_cents, p_currency)
      RETURNING * INTO v_order;
      INSERT INTO public.blueprint_order_snapshots (order_id, schema_version, snapshot)
      VALUES (v_order.id, p_snapshot_version, p_snapshot);
      RETURN jsonb_build_object('outcome', 'created', 'order', public.blueprint_order_view(v_order));
    EXCEPTION WHEN unique_violation THEN
      -- A concurrent request from this browser won: go round and return its order.
      IF v_attempt >= 3 THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- An order whose checkout URL was never stored was never shown to the buyer, so
-- it cannot be paid: after a Stripe failure, or when it is too old to start a
-- session, it may be set aside so the next attempt gets a fresh order (and a
-- fresh Stripe idempotency key, since Stripe replays a saved failure).
-- Only for the browser that owns it.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_supersede_unshown_order(p_order_id uuid, p_browser_token_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.blueprint_orders
     SET superseded_at = now(), updated_at = now()
   WHERE id = p_order_id
     AND browser_token_hash = p_browser_token_hash
     AND payment_status = 'awaiting_payment'
     AND checkout_url IS NULL
     AND superseded_at IS NULL;
  RETURN FOUND;
END;
$$;

-- -----------------------------------------------------------------------------
-- Cleanup. Idempotent, safe to run concurrently (SKIP LOCKED), bounded per run.
--   1. An order that never stored a checkout URL or session was never shown:
--      the application returns only a URL stored on an open order. Any session
--      Stripe made for it expired 60 minutes after the order (expires_at is
--      fixed, and Stripe refuses one under 30 minutes away), so after two hours
--      it can no longer be paid: mark it expired.
--   2. Delete the snapshots of abandoned orders, at least 24 hours after the
--      order was created. Payment rows stay.
-- Orders awaiting a Stripe answer are left alone: the cleanup job asks Stripe
-- about them first, and Stripe's answer arrives through blueprint_apply_stripe_fact.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_cleanup_abandoned(p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_expired integer;
  v_deleted integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'blueprint_cleanup_abandoned: limit must be 1 to 1000';
  END IF;

  WITH unattached AS (
    SELECT id FROM public.blueprint_orders
     WHERE payment_status = 'awaiting_payment'
       AND checkout_url IS NULL AND stripe_session_id IS NULL AND stripe_payment_intent_id IS NULL
       AND created_at < now() - interval '2 hours'
     ORDER BY created_at
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.blueprint_orders o
     SET payment_status = 'expired', updated_at = now()
    FROM unattached
   WHERE o.id = unattached.id;
  GET DIAGNOSTICS v_expired = ROW_COUNT;

  WITH doomed AS (
    SELECT o.id FROM public.blueprint_orders o
      JOIN public.blueprint_order_snapshots s ON s.order_id = o.id
     WHERE public.blueprint_snapshot_is_abandoned(o.id)
     ORDER BY o.created_at
     LIMIT p_limit
     FOR UPDATE OF o SKIP LOCKED
  ), gone AS (
    DELETE FROM public.blueprint_order_snapshots s USING doomed
     WHERE s.order_id = doomed.id
    RETURNING s.order_id
  )
  UPDATE public.blueprint_orders o
     SET snapshot_deleted_at = now(), updated_at = now()
    FROM gone
   WHERE o.id = gone.order_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('expired_unattached', v_expired, 'snapshots_deleted', v_deleted);
END;
$$;

CREATE TRIGGER blueprint_orders_guard
  BEFORE UPDATE ON public.blueprint_orders
  FOR EACH ROW EXECUTE FUNCTION public.blueprint_order_guard();

CREATE FUNCTION public.blueprint_entitlement_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF public.blueprint_entitlement_rank(NEW.state) < public.blueprint_entitlement_rank(OLD.state)
     AND current_setting('strendex.blueprint_manual_resolution', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'blueprint_entitlements: % cannot become % without manual resolution', OLD.state, NEW.state;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER blueprint_entitlements_guard
  BEFORE UPDATE ON public.blueprint_entitlements
  FOR EACH ROW EXECUTE FUNCTION public.blueprint_entitlement_guard();

-- -----------------------------------------------------------------------------
-- The automatic writer.
--   p_kind = checkout_paid     Stripe reports the session complete and paid
--            checkout_expired  Stripe reports the session expired
--            checkout_review   Stripe reports something this product never expects
--            payment_reversal  the PaymentIntent's charge: refunded amount, disputed
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_apply_stripe_fact(
  p_event_id              text,
  p_event_type            text,
  p_livemode              boolean,
  p_order_id              uuid,
  p_stripe_object_id      text,
  p_kind                  text,
  p_session_id            text,
  p_payment_intent_id     text,
  p_amount_cents          integer,
  p_currency              text,
  p_amount_refunded_cents integer,
  p_disputed              boolean,
  p_review_reason         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order       public.blueprint_orders%ROWTYPE;
  v_before      public.blueprint_orders%ROWTYPE;
  v_new_fact    boolean;
  v_current     public.blueprint_entitlements%ROWTYPE;
  v_review      text;
  v_changed     boolean := false;
  v_target      text;
  v_target_why  text;
  v_suspended   boolean := false;
  v_outcome     text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('checkout_paid', 'checkout_expired', 'checkout_review', 'payment_reversal') THEN
    RAISE EXCEPTION 'blueprint_apply_stripe_fact: invalid kind';
  END IF;
  IF p_event_id IS NULL OR p_stripe_object_id IS NULL OR p_livemode IS NULL THEN
    RAISE EXCEPTION 'blueprint_apply_stripe_fact: event id, object id and livemode are required';
  END IF;

  -- The row lock serialises every delivery for one order.
  SELECT * INTO v_order FROM public.blueprint_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'unknown_order');
  END IF;

  IF EXISTS (SELECT 1 FROM public.blueprint_stripe_events WHERE event_id = p_event_id) THEN
    RETURN jsonb_build_object('outcome', 'duplicate', 'payment_status', v_order.payment_status);
  END IF;
  v_before := v_order;

  -- Identity: the fact must be about this order's own Stripe objects.
  IF v_order.livemode IS DISTINCT FROM p_livemode THEN
    v_review := 'livemode_mismatch';
  ELSIF p_session_id IS NOT NULL AND v_order.stripe_session_id IS NOT NULL
        AND p_session_id <> v_order.stripe_session_id THEN
    v_review := 'session_mismatch';
  ELSIF p_payment_intent_id IS NOT NULL AND v_order.stripe_payment_intent_id IS NOT NULL
        AND p_payment_intent_id <> v_order.stripe_payment_intent_id THEN
    v_review := 'payment_intent_mismatch';
  END IF;

  IF v_review IS NULL THEN
    CASE p_kind
      WHEN 'checkout_paid' THEN
        IF p_session_id IS NULL OR p_payment_intent_id IS NULL THEN
          v_review := 'missing_identifiers';
        ELSIF p_amount_cents IS DISTINCT FROM v_order.amount_cents
              OR p_currency IS DISTINCT FROM v_order.currency THEN
          v_review := 'amount_mismatch';
        ELSIF v_order.superseded_at IS NOT NULL AND v_order.stripe_session_id IS NULL THEN
          -- A session of an order set aside before any was shown: its session
          -- fields stay empty, and a person looks at it.
          v_review := 'paid_unattached_session';
        ELSE
          UPDATE public.blueprint_orders
             SET stripe_session_id        = COALESCE(stripe_session_id, p_session_id),
                 stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, p_payment_intent_id),
                 paid_amount_cents        = p_amount_cents,
                 paid_currency            = p_currency,
                 updated_at               = now()
           WHERE id = p_order_id;
          IF v_order.payment_status = 'awaiting_payment' THEN
            UPDATE public.blueprint_orders
               SET payment_status = 'paid', paid_at = now()
             WHERE id = p_order_id;
            v_changed := true;
          ELSIF v_order.payment_status = 'expired' THEN
            v_review := 'paid_after_expiry';
          END IF;
        END IF;

      WHEN 'checkout_expired' THEN
        IF v_order.payment_status = 'awaiting_payment' THEN
          -- A superseded order's session fields never change (see the guard).
          UPDATE public.blueprint_orders
             SET payment_status    = 'expired',
                 stripe_session_id = CASE WHEN superseded_at IS NULL
                                          THEN COALESCE(stripe_session_id, p_session_id)
                                          ELSE stripe_session_id END,
                 updated_at        = now()
           WHERE id = p_order_id;
          v_changed := true;
        END IF;

      WHEN 'checkout_review' THEN
        v_review := COALESCE(p_review_reason, 'unexpected_checkout_state');

      WHEN 'payment_reversal' THEN
        IF p_payment_intent_id IS NULL OR p_amount_refunded_cents IS NULL OR p_disputed IS NULL
           OR p_amount_refunded_cents < 0 THEN
          v_review := 'invalid_reversal';
        ELSE
          -- Monotonic: a refund that later fails, or a dispute that is won,
          -- never lowers what has been recorded.
          UPDATE public.blueprint_orders
             SET stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, p_payment_intent_id),
                 refunded_amount_cents    = GREATEST(refunded_amount_cents, p_amount_refunded_cents),
                 disputed                 = disputed OR p_disputed,
                 first_reversal_at        = CASE
                   WHEN first_reversal_at IS NULL AND (p_amount_refunded_cents > 0 OR p_disputed)
                   THEN now() ELSE first_reversal_at END,
                 updated_at               = now()
           WHERE id = p_order_id
             AND (refunded_amount_cents < p_amount_refunded_cents
                  OR (p_disputed AND NOT disputed)
                  OR stripe_payment_intent_id IS NULL);
          v_changed := FOUND;
          IF p_currency IS DISTINCT FROM v_order.currency THEN
            v_review := 'reversal_currency_mismatch';
          END IF;
        END IF;
    END CASE;
  END IF;

  IF v_review IS NOT NULL THEN
    IF v_order.payment_status IN ('awaiting_payment', 'expired') THEN
      UPDATE public.blueprint_orders
         SET payment_status = 'needs_review', review_reason = v_review, updated_at = now()
       WHERE id = p_order_id;
    END IF;
    v_changed := true;
  END IF;

  SELECT * INTO v_order FROM public.blueprint_orders WHERE id = p_order_id;

  -- Only something new may tighten an existing eligibility: more refunded, a
  -- first dispute, a dispute id not seen before, or a fresh anomaly. Replaying
  -- facts already known must not undo a person's resolution.
  v_new_fact := v_review IS NOT NULL
    OR v_order.refunded_amount_cents > v_before.refunded_amount_cents
    OR (v_order.disputed AND NOT v_before.disputed)
    OR (p_event_type = 'charge.dispute.created' AND COALESCE(p_disputed, false) AND NOT EXISTS (
          SELECT 1 FROM public.blueprint_stripe_events
           WHERE order_id = p_order_id AND stripe_object_id = p_stripe_object_id
             AND event_type = 'charge.dispute.created'));

  -- Eligibility exists only for a recorded payment, and only ever tightens.
  IF v_order.payment_status = 'paid' THEN
    IF v_order.disputed THEN
      v_target := 'revoked';  v_target_why := 'disputed';
    ELSIF v_order.refunded_amount_cents >= v_order.amount_cents THEN
      v_target := 'revoked';  v_target_why := 'refunded';
    ELSIF v_order.refunded_amount_cents > 0 THEN
      v_target := 'suspended'; v_target_why := 'partially_refunded';
    ELSIF v_review IS NOT NULL THEN
      v_target := 'suspended'; v_target_why := v_review;
    ELSE
      v_target := 'eligible';  v_target_why := NULL;
    END IF;

    SELECT * INTO v_current FROM public.blueprint_entitlements WHERE order_id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.blueprint_entitlements (order_id, state, reason)
      VALUES (p_order_id, v_target, v_target_why);
      v_changed := true;
      v_suspended := v_target = 'suspended';
    ELSIF v_new_fact
          AND public.blueprint_entitlement_rank(v_target) > public.blueprint_entitlement_rank(v_current.state) THEN
      UPDATE public.blueprint_entitlements
         SET state = v_target, reason = v_target_why, updated_at = now()
       WHERE order_id = p_order_id;
      v_changed := true;
      v_suspended := v_target = 'suspended';
    END IF;
  END IF;

  -- A suspension always needs a person, so it is reported like any other review.
  v_outcome := CASE
    WHEN v_review IS NOT NULL OR v_suspended THEN 'review_required'
    WHEN v_changed THEN 'applied'
    ELSE 'ignored'
  END;

  INSERT INTO public.blueprint_stripe_events
    (event_id, event_type, livemode, order_id, stripe_object_id, fact_kind, outcome)
  VALUES (p_event_id, p_event_type, p_livemode, p_order_id, p_stripe_object_id, p_kind, v_outcome);

  RETURN jsonb_build_object(
    'outcome', v_outcome,
    'payment_status', v_order.payment_status,
    'entitlement', (SELECT state FROM public.blueprint_entitlements WHERE order_id = p_order_id)
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- Manual review. Not granted to any API role: run it from the SQL editor.
-- Setting `eligible` needs a payment that matches the order, and records why.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_resolve_entitlement(p_order_id uuid, p_state text, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.blueprint_orders%ROWTYPE;
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('eligible', 'suspended', 'revoked') THEN
    RAISE EXCEPTION 'blueprint_resolve_entitlement: invalid state';
  END IF;
  IF p_note IS NULL OR char_length(btrim(p_note)) < 10 THEN
    RAISE EXCEPTION 'blueprint_resolve_entitlement: a note of at least 10 characters is required';
  END IF;

  SELECT * INTO v_order FROM public.blueprint_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'blueprint_resolve_entitlement: unknown order';
  END IF;
  IF v_order.paid_amount_cents IS DISTINCT FROM v_order.amount_cents
     OR v_order.paid_currency IS DISTINCT FROM v_order.currency
     OR v_order.stripe_payment_intent_id IS NULL OR v_order.stripe_session_id IS NULL THEN
    RAISE EXCEPTION 'blueprint_resolve_entitlement: no payment matching this order is recorded';
  END IF;

  PERFORM set_config('strendex.blueprint_manual_resolution', 'on', true);

  IF v_order.payment_status <> 'paid' THEN
    UPDATE public.blueprint_orders
       SET payment_status = 'paid', paid_at = COALESCE(paid_at, now()), updated_at = now()
     WHERE id = p_order_id;
  END IF;

  INSERT INTO public.blueprint_entitlements (order_id, state, reason, resolution_note, resolved_at)
  VALUES (p_order_id, p_state, CASE WHEN p_state = 'eligible' THEN NULL ELSE 'manual_review' END, p_note, now())
  ON CONFLICT (order_id) DO UPDATE
     SET state = EXCLUDED.state,
         reason = EXCLUDED.reason,
         resolution_note = EXCLUDED.resolution_note,
         resolved_at = EXCLUDED.resolved_at,
         updated_at = now();

  PERFORM set_config('strendex.blueprint_manual_resolution', 'off', true);

  RETURN jsonb_build_object('order_id', p_order_id, 'entitlement', p_state);
END;
$$;

COMMENT ON TABLE public.blueprint_orders IS
  'Performance Blueprint checkout attempts, bound to a browser by token hash, with the Stripe payment, refund and dispute facts recorded for them. No names or emails.';
COMMENT ON TABLE public.blueprint_order_snapshots IS
  'The validated questionnaire an order was bought with. Immutable. Deleted only by blueprint_cleanup_abandoned once the order is abandoned.';
COMMENT ON FUNCTION public.blueprint_open_checkout(text, text, text, jsonb, integer, boolean, integer, text, boolean) IS
  'Atomically finds or creates this browser''s order and snapshot for one questionnaire. service_role only.';
COMMENT ON FUNCTION public.blueprint_cleanup_abandoned(integer) IS
  'Deletes snapshots of abandoned orders, keeping payment and audit rows. Idempotent. service_role only.';
COMMENT ON TABLE public.blueprint_entitlements IS
  'Whether a paid order may generate a report. Automatic changes only restrict; loosening needs blueprint_resolve_entitlement.';
COMMENT ON TABLE public.blueprint_stripe_events IS
  'Stripe event ids already applied, for webhook idempotency. Written only by blueprint_apply_stripe_fact.';
COMMENT ON FUNCTION public.blueprint_apply_stripe_fact(text, text, boolean, uuid, text, text, text, text, integer, text, integer, boolean, text) IS
  'Atomically records one Stripe fact, read from the Stripe API after a verified webhook, against one order. service_role only.';
COMMENT ON FUNCTION public.blueprint_resolve_entitlement(uuid, text, text) IS
  'Manual review of an order''s eligibility. Owner only; not callable through the API.';

-- -----------------------------------------------------------------------------
-- Access control
-- -----------------------------------------------------------------------------
ALTER TABLE public.blueprint_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blueprint_order_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blueprint_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blueprint_stripe_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.blueprint_orders FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.blueprint_order_snapshots FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.blueprint_entitlements FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.blueprint_stripe_events FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.blueprint_orders TO service_role;
GRANT UPDATE (stripe_session_id, checkout_url, session_expires_at, updated_at) ON TABLE public.blueprint_orders TO service_role;
-- Read by report generation, which the next slice adds.
GRANT SELECT ON TABLE public.blueprint_order_snapshots TO service_role;
GRANT SELECT ON TABLE public.blueprint_entitlements TO service_role;
GRANT SELECT ON TABLE public.blueprint_stripe_events TO service_role;

REVOKE ALL ON FUNCTION public.blueprint_entitlement_rank(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_order_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_entitlement_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_snapshot_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_snapshot_is_abandoned(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_order_view(public.blueprint_orders) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_apply_stripe_fact(text, text, boolean, uuid, text, text, text, text, integer, text, integer, boolean, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_open_checkout(text, text, text, jsonb, integer, boolean, integer, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_cleanup_abandoned(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_supersede_unshown_order(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_resolve_entitlement(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_apply_stripe_fact(text, text, boolean, uuid, text, text, text, text, integer, text, integer, boolean, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_open_checkout(text, text, text, jsonb, integer, boolean, integer, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_cleanup_abandoned(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_supersede_unshown_order(uuid, text) TO service_role;

-- Abort the whole migration if the result is not what the comments above claim.
DO $$
DECLARE
  v_apply   constant text := 'public.blueprint_apply_stripe_fact(text, text, boolean, uuid, text, text, text, text, integer, text, integer, boolean, text)';
  v_open    constant text := 'public.blueprint_open_checkout(text, text, text, jsonb, integer, boolean, integer, text, boolean)';
  v_cleanup constant text := 'public.blueprint_cleanup_abandoned(integer)';
  v_supersede constant text := 'public.blueprint_supersede_unshown_order(uuid, text)';
  v_resolve constant text := 'public.blueprint_resolve_entitlement(uuid, text, text)';
  v_role text;
  v_table text;
  v_privilege text;
  v_column text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_table IN ARRAY ARRAY['public.blueprint_orders', 'public.blueprint_order_snapshots', 'public.blueprint_entitlements', 'public.blueprint_stripe_events'] LOOP
      FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
        IF has_table_privilege(v_role, v_table, v_privilege) THEN
          RAISE EXCEPTION 'ABORT: % holds % on %', v_role, v_privilege, v_table;
        END IF;
      END LOOP;
    END LOOP;
    IF has_function_privilege(v_role, v_apply, 'EXECUTE') OR has_function_privilege(v_role, v_resolve, 'EXECUTE')
       OR has_function_privilege(v_role, v_open, 'EXECUTE') OR has_function_privilege(v_role, v_cleanup, 'EXECUTE')
       OR has_function_privilege(v_role, v_supersede, 'EXECUTE') THEN
      RAISE EXCEPTION 'ABORT: % can execute a blueprint function', v_role;
    END IF;
  END LOOP;

  IF NOT (has_function_privilege('service_role', v_apply, 'EXECUTE')
          AND has_function_privilege('service_role', v_open, 'EXECUTE')
          AND has_function_privilege('service_role', v_cleanup, 'EXECUTE')
          AND has_function_privilege('service_role', v_supersede, 'EXECUTE')) THEN
    RAISE EXCEPTION 'ABORT: service_role cannot execute a function it needs';
  END IF;
  FOREACH v_privilege IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
    IF has_table_privilege('service_role', 'public.blueprint_order_snapshots', v_privilege)
       OR has_table_privilege('service_role', 'public.blueprint_orders', v_privilege) AND v_privilege <> 'UPDATE' THEN
      RAISE EXCEPTION 'ABORT: service_role holds % on orders or snapshots', v_privilege;
    END IF;
  END LOOP;
  FOREACH v_column IN ARRAY ARRAY['browser_token_hash', 'request_fingerprint', 'superseded_at', 'snapshot_deleted_at', 'idempotency_key'] LOOP
    IF has_column_privilege('service_role', 'public.blueprint_orders', v_column, 'UPDATE')
       OR has_column_privilege('service_role', 'public.blueprint_orders', v_column, 'INSERT') THEN
      RAISE EXCEPTION 'ABORT: service_role can write blueprint_orders.%', v_column;
    END IF;
  END LOOP;
  IF has_function_privilege('service_role', v_resolve, 'EXECUTE') THEN
    RAISE EXCEPTION 'ABORT: service_role can resolve entitlements';
  END IF;
  FOREACH v_column IN ARRAY ARRAY['payment_status', 'paid_at', 'paid_amount_cents', 'stripe_payment_intent_id',
                                  'refunded_amount_cents', 'disputed', 'review_reason', 'amount_cents', 'currency'] LOOP
    IF has_column_privilege('service_role', 'public.blueprint_orders', v_column, 'UPDATE') THEN
      RAISE EXCEPTION 'ABORT: service_role can update blueprint_orders.%', v_column;
    END IF;
  END LOOP;
  FOREACH v_privilege IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
    IF has_table_privilege('service_role', 'public.blueprint_entitlements', v_privilege)
       OR has_table_privilege('service_role', 'public.blueprint_stripe_events', v_privilege) THEN
      RAISE EXCEPTION 'ABORT: service_role holds % on entitlements or the ledger', v_privilege;
    END IF;
  END LOOP;
  IF has_table_privilege('service_role', 'public.blueprint_orders', 'DELETE')
     OR has_table_privilege('service_role', 'public.blueprint_orders', 'TRUNCATE') THEN
    RAISE EXCEPTION 'ABORT: service_role can delete orders';
  END IF;
END;
$$;

COMMIT;
