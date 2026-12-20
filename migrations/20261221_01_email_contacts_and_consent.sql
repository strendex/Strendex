-- =============================================================================
-- 20261221_01 — Email addresses, consent records and emailed result links
-- =============================================================================
--
-- NOT applied anywhere yet. Apply to staging first, run
-- migrations/verify/20261221_verify_email_capture.sql, then production.
-- Requires 20260802_02 (submissions.public_result_id and its unique index).
-- Tested in a throwaway Postgres by tests/sql/run-email.sh.
--
-- ADDITIVE ONLY. Four new tables and their functions. The one reference to an
-- existing table is a foreign key from email_result_links to
-- submissions(public_result_id), so deleting a result also deletes the
-- emailed links to it. Adding it takes a brief lock on submissions.
--
-- What it creates
--   email_contacts          one row per email address (lowercased). Nothing
--                           else about the person.
--   email_signups           one row per "Email me my results" submission: the
--                           source page, whether the marketing box was ticked,
--                           the exact wording shown beside it (stored even when
--                           unticked) and when. Never edited.
--   email_marketing_events  append-only marketing history: requested (box
--                           ticked), confirmed (confirm link clicked),
--                           unsubscribed. The latest row is the current state.
--                           Only "confirmed" means someone may be sent marketing.
--   email_result_links      the link id an emailed results link points at. The
--                           link's key is an HMAC of this id and is never
--                           stored. Deleting the row kills the link.
--
-- Security model
--   RLS on, no policies, every table privilege revoked from the API roles. The
--   server reaches the data only through the SECURITY DEFINER functions below,
--   granted to service_role alone. email_forget is granted to nobody: the owner
--   runs it in the SQL editor for a deletion request.
--
-- ROLLBACK (deletes every stored email address and consent record):
--   migrations/undo/20261221_01_email_contacts_and_consent_undo.sql
--   (apply 20261221_02's undo first if it was applied).
-- =============================================================================

BEGIN;

CREATE TABLE public.email_contacts (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text        NOT NULL UNIQUE
                              CHECK (email = lower(btrim(email))
                                     AND char_length(email) BETWEEN 3 AND 254
                                     AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- Retention is measured from here: see email_cleanup_stale.
  last_emailed_at timestamptz
);

CREATE TABLE public.email_signups (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id        uuid        NOT NULL REFERENCES public.email_contacts (id) ON DELETE CASCADE,
  source_page       text        NOT NULL CHECK (source_page ~ '^/[a-z0-9/_-]{0,63}$'),
  marketing_ticked  boolean     NOT NULL,
  -- Exactly what was shown beside the box, ticked or not.
  marketing_wording text        NOT NULL CHECK (char_length(marketing_wording) BETWEEN 1 AND 1000),
  wording_version   text        NOT NULL CHECK (wording_version ~ '^[A-Za-z0-9._-]{1,40}$'),
  -- The result that was emailed. Not a foreign key: deleting the result keeps
  -- the consent record, which no longer says which result it was.
  public_result_id  text        CHECK (public_result_id IS NULL OR char_length(public_result_id) BETWEEN 16 AND 64),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_signups_contact_idx ON public.email_signups (contact_id);

CREATE TABLE public.email_marketing_events (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  contact_id  uuid        NOT NULL REFERENCES public.email_contacts (id) ON DELETE CASCADE,
  action      text        NOT NULL CHECK (action IN ('requested', 'confirmed', 'unsubscribed')),
  method      text        NOT NULL CHECK (method IN ('form_checkbox', 'confirm_link', 'preferences_page', 'one_click_header')),
  signup_id   uuid        REFERENCES public.email_signups (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT email_marketing_requested_has_signup CHECK (action <> 'requested' OR signup_id IS NOT NULL)
);
CREATE INDEX email_marketing_events_contact_idx ON public.email_marketing_events (contact_id, id DESC);

CREATE TABLE public.email_result_links (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id        uuid        NOT NULL REFERENCES public.email_contacts (id) ON DELETE CASCADE,
  public_result_id  text        NOT NULL REFERENCES public.submissions (public_result_id) ON DELETE CASCADE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_result_links_once UNIQUE (contact_id, public_result_id)
);

-- -----------------------------------------------------------------------------
-- Consent records are evidence: nobody edits them, not even the owner. They go
-- only when the whole contact is deleted (cascade).
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_consent_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION '%: consent records cannot be edited', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER email_signups_no_update BEFORE UPDATE ON public.email_signups
  FOR EACH ROW EXECUTE FUNCTION public.email_consent_guard();
CREATE TRIGGER email_marketing_events_no_update BEFORE UPDATE ON public.email_marketing_events
  FOR EACH ROW EXECUTE FUNCTION public.email_consent_guard();

-- -----------------------------------------------------------------------------
-- Current marketing state: none | pending | subscribed | unsubscribed.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_marketing_state(p_contact_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(
    (SELECT CASE action WHEN 'requested' THEN 'pending'
                        WHEN 'confirmed' THEN 'subscribed'
                        ELSE 'unsubscribed' END
       FROM public.email_marketing_events
      WHERE contact_id = p_contact_id
      ORDER BY id DESC
      LIMIT 1),
    'none');
$$;

-- -----------------------------------------------------------------------------
-- One "Email me my results" submission. Records the signup (consent record),
-- the link, and a marketing request when the box was ticked.
-- Returns { outcome: recorded, contact_id, link_id, signup_id } or
--         { outcome: unknown_result }.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_record_result_signup(
  p_email            text,
  p_public_result_id text,
  p_source_page      text,
  p_marketing_ticked boolean,
  p_wording          text,
  p_wording_version  text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_contact uuid;
  v_signup  uuid;
  v_link    uuid;
BEGIN
  IF p_email IS NULL OR p_public_result_id IS NULL OR p_source_page IS NULL
     OR p_marketing_ticked IS NULL OR p_wording IS NULL OR p_wording_version IS NULL THEN
    RAISE EXCEPTION 'email_record_result_signup: missing argument';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.submissions WHERE public_result_id = p_public_result_id) THEN
    RETURN jsonb_build_object('outcome', 'unknown_result');
  END IF;

  INSERT INTO public.email_contacts (email) VALUES (p_email)
  ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
  RETURNING id INTO v_contact;

  INSERT INTO public.email_signups
    (contact_id, source_page, marketing_ticked, marketing_wording, wording_version, public_result_id)
  VALUES (v_contact, p_source_page, p_marketing_ticked, p_wording, p_wording_version, p_public_result_id)
  RETURNING id INTO v_signup;

  INSERT INTO public.email_result_links (contact_id, public_result_id)
  VALUES (v_contact, p_public_result_id)
  ON CONFLICT ON CONSTRAINT email_result_links_once DO NOTHING;
  SELECT id INTO v_link FROM public.email_result_links
   WHERE contact_id = v_contact AND public_result_id = p_public_result_id;

  -- Ticking the box asks; only the confirm link subscribes. Someone already
  -- subscribed stays subscribed.
  IF p_marketing_ticked AND public.email_marketing_state(v_contact) <> 'subscribed' THEN
    INSERT INTO public.email_marketing_events (contact_id, action, method, signup_id)
    VALUES (v_contact, 'requested', 'form_checkbox', v_signup);
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'recorded',
    'contact_id', v_contact,
    'link_id', v_link,
    'signup_id', v_signup,
    'marketing', public.email_marketing_state(v_contact));
END;
$$;

-- -----------------------------------------------------------------------------
-- Every result linked to an email, newest first, for "Find my results".
-- Returns { contact_id: null } when the email is unknown.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_result_links_for(p_email text, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_contact uuid;
BEGIN
  IF p_email IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'email_result_links_for: invalid argument';
  END IF;

  SELECT id INTO v_contact FROM public.email_contacts WHERE email = p_email;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('contact_id', NULL, 'links', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'contact_id', v_contact,
    'links', COALESCE((
      SELECT jsonb_agg(x.link ORDER BY x.calculated_at DESC, x.link_id)
        FROM (SELECT l.id AS link_id,
                     s.calculated_at,
                     jsonb_build_object(
                       'link_id', l.id,
                       'hybrid_score', s.hq_score,
                       'tier', s.tier,
                       'calculated_at', s.calculated_at) AS link
                FROM public.email_result_links l
                JOIN public.submissions s ON s.public_result_id = l.public_result_id
               WHERE l.contact_id = v_contact
               ORDER BY s.calculated_at DESC, l.id
               LIMIT p_limit) x),
      '[]'::jsonb));
END;
$$;

-- -----------------------------------------------------------------------------
-- The saved result an emailed link opens. The caller has already checked the
-- link's key. Null when the link (or its result) no longer exists.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_open_result_link(p_link_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'contact_id',            l.contact_id,
    'public_result_id',      s.public_result_id,
    'athlete_name',          s.athlete_name,
    'sex',                   s.sex,
    'calculated_at',         s.calculated_at,
    'hq_score',              s.hq_score,
    'strength_index',        s.strength_index,
    'endurance_index',       s.endurance_index,
    'strength_percentile',   s.strength_percentile,
    'endurance_percentile',  s.endurance_percentile,
    'tier',                  s.tier,
    'archetype',             s.archetype,
    'status',                s.status,
    'visibility',            s.visibility,
    'provenance',            s.provenance,
    'verification_status',   s.verification_status,
    'score_version',         s.score_version,
    'dataset_version_id',    s.dataset_version_id,
    'dataset_label',         s.dataset_label,
    'dataset_kind',          s.dataset_kind,
    'dataset_sample_size',   s.dataset_sample_size,
    'dataset_confidence',    s.dataset_confidence,
    'original_unit_system',  s.original_unit_system,
    'original_bodyweight',   s.original_bodyweight,
    'original_bench',        s.original_bench,
    'original_squat',        s.original_squat,
    'original_deadlift',     s.original_deadlift,
    'original_run_distance', s.original_run_distance,
    'original_run_seconds',  s.original_run_seconds)
  FROM public.email_result_links l
  JOIN public.submissions s ON s.public_result_id = l.public_result_id
  WHERE l.id = p_link_id;
$$;

-- -----------------------------------------------------------------------------
-- Confirm or unsubscribe. The caller has already checked the link's key.
-- Returns { outcome: recorded | unchanged | unknown_contact, marketing }.
--   confirmed    only from pending (a confirm link after unsubscribing does
--                not resubscribe).
--   unsubscribed from pending or subscribed.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_record_marketing_event(p_contact_id uuid, p_action text, p_method text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_state text;
BEGIN
  IF p_contact_id IS NULL OR p_action NOT IN ('confirmed', 'unsubscribed')
     OR p_method NOT IN ('confirm_link', 'preferences_page', 'one_click_header') THEN
    RAISE EXCEPTION 'email_record_marketing_event: invalid argument';
  END IF;

  -- Serialises events for one contact.
  PERFORM 1 FROM public.email_contacts WHERE id = p_contact_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'unknown_contact', 'marketing', 'none');
  END IF;

  v_state := public.email_marketing_state(p_contact_id);
  IF (p_action = 'confirmed' AND v_state = 'pending')
     OR (p_action = 'unsubscribed' AND v_state IN ('pending', 'subscribed')) THEN
    INSERT INTO public.email_marketing_events (contact_id, action, method)
    VALUES (p_contact_id, p_action, p_method);
    RETURN jsonb_build_object('outcome', 'recorded', 'marketing', public.email_marketing_state(p_contact_id));
  END IF;
  RETURN jsonb_build_object('outcome', 'unchanged', 'marketing', v_state);
END;
$$;

CREATE FUNCTION public.email_contact_state(p_contact_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.email_contacts WHERE id = p_contact_id)
    THEN jsonb_build_object('exists', true, 'marketing', public.email_marketing_state(p_contact_id))
    ELSE jsonb_build_object('exists', false, 'marketing', 'none') END;
$$;

-- Marks an email as sent to this contact: retention counts from the last one.
CREATE FUNCTION public.email_touch_contact(p_contact_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.email_contacts SET last_emailed_at = now() WHERE id = p_contact_id;
$$;

-- -----------------------------------------------------------------------------
-- Retention: deletes contacts (and, by cascade, their consent records and
-- links) with no email for 24 months. The daily cron calls it. Returns how many.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_cleanup_stale(p_before timestamptz, p_limit integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_before IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 5000
     OR p_before > now() - interval '720 days' THEN
    RAISE EXCEPTION 'email_cleanup_stale: invalid argument';
  END IF;
  WITH doomed AS (
    SELECT id FROM public.email_contacts
     WHERE COALESCE(last_emailed_at, created_at) < p_before
     ORDER BY COALESCE(last_emailed_at, created_at)
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.email_contacts c USING doomed WHERE c.id = doomed.id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- -----------------------------------------------------------------------------
-- A deletion request: everything stored for one email address. Owner only:
--   SELECT public.email_forget('someone@example.com');
-- Returns 1 if the address was stored, else 0. Calculator results and orders
-- themselves are not touched: delete those separately if asked.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.email_forget(p_email text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM public.email_contacts WHERE email = lower(btrim(p_email));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

COMMENT ON TABLE public.email_contacts IS
  'One row per email address given to Strendex. Retention: 24 months after the last email (email_cleanup_stale), or until email_forget.';
COMMENT ON TABLE public.email_signups IS
  'Consent record for each "Email me my results" submission: source page, whether the marketing box was ticked, the exact wording shown, and when. Never edited.';
COMMENT ON TABLE public.email_marketing_events IS
  'Append-only marketing consent history. Only a latest row of "confirmed" permits marketing email.';
COMMENT ON TABLE public.email_result_links IS
  'Emailed results links. The key is HMAC(EMAIL_LINK_SECRET, id) and is never stored.';
COMMENT ON FUNCTION public.email_forget(text) IS
  'Deletion request: removes the address, its consent records and its links. Owner only.';

ALTER TABLE public.email_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_marketing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_result_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.email_contacts FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.email_signups FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.email_marketing_events FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.email_result_links FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.email_marketing_events_id_seq FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.email_consent_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_marketing_state(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_record_result_signup(text, text, text, boolean, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_result_links_for(text, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_open_result_link(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_record_marketing_event(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_contact_state(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_touch_contact(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_cleanup_stale(timestamptz, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_forget(text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.email_record_result_signup(text, text, text, boolean, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_result_links_for(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_open_result_link(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_record_marketing_event(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_contact_state(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_touch_contact(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_cleanup_stale(timestamptz, integer) TO service_role;

COMMIT;
