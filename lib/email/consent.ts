// Email capture: what people are shown and what is stored as consent.
//
// PURE MODULE: safe in the browser and in tests. The server stores
// CONSENT_WORDING verbatim with every signup, ticked or not, so changing a
// word here means bumping CONSENT_WORDING_VERSION.

import { BUSINESS_NAME, CONTACT_EMAIL } from "@/lib/site";

/** The checkbox label. Never pre-ticked. */
export const MARKETING_CONSENT_LABEL = "Send me tips to improve my Hybrid Score.";

/**
 * Small print under the checkbox. Canada's anti-spam law (CASL) asks a consent
 * request to say what will be sent, who is asking, how to reach them and that
 * consent can be withdrawn. "Strendex updates" must stay: the label alone only
 * covers tips.
 */
export const MARKETING_CONSENT_NOTE = `Optional. Tips and occasional Strendex updates. No spam, unsubscribe any time. ${BUSINESS_NAME}, Ontario, Canada, ${CONTACT_EMAIL}.`;

/** Exactly what is shown beside the box: stored with every signup. */
export const CONSENT_WORDING = `${MARKETING_CONSENT_LABEL} ${MARKETING_CONSENT_NOTE}`;

export const CONSENT_WORDING_VERSION = "2026-12-21.v3";

/** The pages that collect an email for results. Stored as the signup's source. */
export const RESULT_EMAIL_SOURCES = ["/tool"] as const;
export type ResultEmailSource = (typeof RESULT_EMAIL_SOURCES)[number];

/** Shown after every "Find my results" request, whatever happened. */
export const FIND_RESULTS_MESSAGE = "If we have results for that email, we’ve sent a link.";

/** Shown after every "Lost your plan?" request, whatever happened. */
export const LOST_PLAN_MESSAGE = "If we have a Blueprint for that email, we’ve sent a link.";

export const EMAIL_MAX_LENGTH = 254;

/**
 * Email records are deleted this long after the last email to that address
 * (EMAIL_RETENTION_DAYS in lib/server/email/service.ts, email_cleanup_stale).
 */
export const EMAIL_RETENTION_MONTHS = 24;

// One @, a dot in the domain, and none of the characters that let a value
// smuggle a second address or a header into an email.
const EMAIL_SHAPE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,63}$/;

/** Trimmed and lowercased, or null when it can't be an email address. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 6 || email.length > EMAIL_MAX_LENGTH) return null;
  if (!EMAIL_SHAPE.test(email) || email.includes("..")) return null;
  return email;
}
