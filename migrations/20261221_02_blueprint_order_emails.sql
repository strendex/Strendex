-- =============================================================================
-- 20261221_02 — Blueprint delivery emails
-- =============================================================================
--
-- NOT applied anywhere yet. Apply to staging first, after 20261221_01, then
-- run migrations/verify/20261221_verify_email_capture.sql. Requires 20261107_01
-- (blueprint_orders, blueprint_entitlements). Sending the email also needs
-- 20261211_01 (saved links), because the email carries a saved link; it is
-- applied to staging and, since 2026-12-19, to production.
-- Tested in a throwaway Postgres by tests/sql/run-email.sh.
--
-- ADDITIVE ONLY. One new table and its functions. No existing table, column or
-- function changes: payment and eligibility are only READ here.
--
-- Until now Blueprint orders deliberately held no email address. This table
-- links a paid order to the email Stripe has for the buyer, so that
--   * the delivery email is sent exactly once per paid order, and
--   * "Lost your plan?" can resend links for that email.
--
-- What it creates
--   blueprint_order_emails             order -> contact, and the delivery state:
--                                      pending | sending | sent | failed.
--   blueprint_claim_delivery_email     the only way to start a send. Atomic.
--   blueprint_finish_delivery_email    records the outcome of that send.
--   blueprint_delivery_retry_candidates  failed or stuck sends, for the cron.
--   blueprint_paid_orders_for_email    paid, eligible orders for one email.
--
-- ROLLBACK:
--   migrations/undo/20261221_02_blueprint_order_emails_undo.sql
-- =============================================================================

BEGIN;

CREATE TABLE public.blueprint_order_emails (
  order_id            uuid        PRIMARY KEY REFERENCES public.blueprint_orders (id) ON DELETE CASCADE,
  contact_id          uuid        NOT NULL REFERENCES public.email_contacts (id) ON DELETE CASCADE,
  status              text        NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts            integer     NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  claimed_at          timestamptz,
  sent_at             timestamptz,
  provider_message_id text        CHECK (provider_message_id IS NULL OR char_length(provider_message_id) <= 200),
  last_error          text        CHECK (last_error IS NULL OR last_error ~ '^[a-z0-9_]{1,64}$'),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blueprint_order_emails_sent_is_proven CHECK (status <> 'sent' OR sent_at IS NOT NULL)
);
CREATE INDEX blueprint_order_emails_contact_idx ON public.blueprint_order_emails (contact_id);
CREATE INDEX blueprint_order_emails_retry_idx ON public.blueprint_order_emails (status, claimed_at)
  WHERE status <> 'sent';

-- A sending claim older than this is treated as abandoned (the function that
-- held it died) and may be claimed again.
CREATE FUNCTION public.blueprint_delivery_lease() RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT interval '10 minutes' $$;

-- -----------------------------------------------------------------------------
-- Claims the one delivery email for a paid, eligible order.
--   p_email given (the webhook): records the buyer's email the first time.
--   p_email null (the cron retry): uses the email already recorded.
-- Returns { outcome, email? }:
--   claimed       send now, then call blueprint_finish_delivery_email
--   already_sent  nothing to do, ever
--   in_progress   another call holds a live claim
--   exhausted     5 attempts failed; left for a person to look at
--   not_eligible  unpaid, refunded, disputed, suspended or another mode
--   no_email      no email recorded and none given
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_claim_delivery_email(
  p_order_id uuid,
  p_email    text,
  p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_contact uuid;
  v_row     public.blueprint_order_emails%ROWTYPE;
  v_email   text;
BEGIN
  IF p_order_id IS NULL OR p_livemode IS NULL THEN
    RAISE EXCEPTION 'blueprint_claim_delivery_email: missing argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.blueprint_orders o
      JOIN public.blueprint_entitlements e ON e.order_id = o.id
     WHERE o.id = p_order_id
       AND o.livemode = p_livemode
       AND o.payment_status = 'paid'
       AND e.state = 'eligible'
  ) THEN
    RETURN jsonb_build_object('outcome', 'not_eligible');
  END IF;

  IF p_email IS NOT NULL THEN
    INSERT INTO public.email_contacts (email) VALUES (p_email)
    ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
    RETURNING id INTO v_contact;
    -- The first email recorded for an order is kept.
    INSERT INTO public.blueprint_order_emails (order_id, contact_id)
    VALUES (p_order_id, v_contact)
    ON CONFLICT (order_id) DO NOTHING;
  END IF;

  SELECT * INTO v_row FROM public.blueprint_order_emails WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'no_email');
  END IF;

  IF v_row.status = 'sent' THEN
    RETURN jsonb_build_object('outcome', 'already_sent');
  END IF;
  IF v_row.status = 'sending' AND v_row.claimed_at > now() - public.blueprint_delivery_lease() THEN
    RETURN jsonb_build_object('outcome', 'in_progress');
  END IF;
  IF v_row.attempts >= 5 THEN
    RETURN jsonb_build_object('outcome', 'exhausted');
  END IF;

  UPDATE public.blueprint_order_emails
     SET status = 'sending', attempts = attempts + 1, claimed_at = now()
   WHERE order_id = p_order_id;

  SELECT email INTO v_email FROM public.email_contacts WHERE id = v_row.contact_id;
  RETURN jsonb_build_object('outcome', 'claimed', 'email', v_email, 'contact_id', v_row.contact_id);
END;
$$;

-- -----------------------------------------------------------------------------
-- Records how a claimed send ended. Only a row still 'sending' changes, so a
-- late answer after the lease expired cannot undo a later success.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.blueprint_finish_delivery_email(
  p_order_id   uuid,
  p_sent       boolean,
  p_message_id text,
  p_error      text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_order_id IS NULL OR p_sent IS NULL THEN
    RAISE EXCEPTION 'blueprint_finish_delivery_email: missing argument';
  END IF;
  IF p_sent THEN
    UPDATE public.blueprint_order_emails
       SET status = 'sent', sent_at = now(), provider_message_id = left(p_message_id, 200), last_error = NULL
     WHERE order_id = p_order_id AND status = 'sending';
  ELSE
    UPDATE public.blueprint_order_emails
       SET status = 'failed', last_error = COALESCE(p_error, 'unknown')
     WHERE order_id = p_order_id AND status = 'sending';
  END IF;
  RETURN FOUND;
END;
$$;

-- Failed sends with attempts left, and claims whose lease has expired.
CREATE FUNCTION public.blueprint_delivery_retry_candidates(p_limit integer)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT order_id FROM public.blueprint_order_emails
   WHERE attempts < 5
     AND (status IN ('pending', 'failed')
          OR (status = 'sending' AND claimed_at <= now() - public.blueprint_delivery_lease()))
   ORDER BY created_at
   LIMIT LEAST(GREATEST(p_limit, 1), 100);
$$;

-- Paid, eligible orders recorded for one email, newest first, for "Lost your plan?".
CREATE FUNCTION public.blueprint_paid_orders_for_email(p_email text, p_livemode boolean, p_limit integer)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'contact_id', (SELECT id FROM public.email_contacts WHERE email = p_email),
    'orders', COALESCE((
      SELECT jsonb_agg(x.order_obj ORDER BY x.paid_at DESC, x.order_id)
        FROM (SELECT o.id AS order_id, o.paid_at,
                     jsonb_build_object('order_id', o.id, 'paid_at', o.paid_at) AS order_obj
                FROM public.email_contacts c
                JOIN public.blueprint_order_emails be ON be.contact_id = c.id
                JOIN public.blueprint_orders o ON o.id = be.order_id
                JOIN public.blueprint_entitlements e ON e.order_id = o.id
               WHERE c.email = p_email
                 AND o.livemode = p_livemode
                 AND o.payment_status = 'paid'
                 AND e.state = 'eligible'
               ORDER BY o.paid_at DESC, o.id
               LIMIT LEAST(GREATEST(p_limit, 1), 20)) x),
      '[]'::jsonb));
$$;

COMMENT ON TABLE public.blueprint_order_emails IS
  'The buyer email Stripe confirmed for a paid Blueprint order, and whether the one delivery email was sent.';

ALTER TABLE public.blueprint_order_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.blueprint_order_emails FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.blueprint_delivery_lease() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_claim_delivery_email(uuid, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_finish_delivery_email(uuid, boolean, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_delivery_retry_candidates(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.blueprint_paid_orders_for_email(text, boolean, integer) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.blueprint_claim_delivery_email(uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_finish_delivery_email(uuid, boolean, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_delivery_retry_candidates(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.blueprint_paid_orders_for_email(text, boolean, integer) TO service_role;

COMMIT;
