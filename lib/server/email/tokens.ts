// Signed keys for everything an email links to.
//
// Each key is HMAC-SHA256(EMAIL_LINK_SECRET, purpose + id), 43 base64url
// characters (256 bits), never stored. The purpose label is part of the signed
// text, so a key made for one purpose (say, unsubscribe) is useless for any
// other (say, opening a result). Ids are random UUIDs or 120-bit result ids,
// so nothing here is guessable even before the signature.
//
// Changing the secret invalidates every link already sent.

import { createHmac, timingSafeEqual } from "node:crypto";

export const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESULT_ID = /^res_[0-9a-z]{24}$/;

export type KeyPurpose = "result-capability" | "result-link" | "confirm" | "unsubscribe";

function sign(secret: string, purpose: KeyPurpose, id: string): string {
  return createHmac("sha256", secret).update(`strendex-email:${purpose}:v1:${id}`).digest("base64url");
}

export function keyFor(secret: string, purpose: KeyPurpose, id: string): string {
  return sign(secret, purpose, id.toLowerCase());
}

/** Constant-time: a wrong key takes as long as a nearly right one. */
export function isValidKey(secret: string, purpose: KeyPurpose, id: string, key: unknown): boolean {
  if (typeof key !== "string" || !KEY_SHAPE.test(key)) return false;
  const expected = Buffer.from(keyFor(secret, purpose, id));
  const given = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Lets the browser that calculated a result ask for it to be emailed. Returned
 * by POST /api/score with the result, so a result id alone (which may be seen
 * elsewhere one day, such as on a leaderboard) can't be used to have someone
 * else's numbers emailed.
 */
export const resultEmailKey = (secret: string, resultId: string) => keyFor(secret, "result-capability", resultId);

export function isResultId(value: unknown): value is string {
  return typeof value === "string" && RESULT_ID.test(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

// ---- Links -----------------------------------------------------------------
// Keys travel in the fragment (#…) wherever a page reads them, so they never
// reach a server log, a Referer header or analytics. The one-click unsubscribe
// URL is the exception: mail providers POST to it, so it has a query string,
// and that key can only ever unsubscribe.

export const RESULT_LINK_FRAGMENT = "saved";

export function resultLinkUrl(siteOrigin: string, secret: string, linkId: string): string {
  const id = linkId.toLowerCase();
  return `${siteOrigin}/tool#${RESULT_LINK_FRAGMENT}=${id}.${keyFor(secret, "result-link", id)}`;
}

/** "<link id>.<key>" → its parts, or null. Shape only: the key is checked separately. */
export function parseResultLinkToken(value: unknown): { linkId: string; key: string } | null {
  if (typeof value !== "string" || value.length !== 36 + 1 + 43) return null;
  const linkId = value.slice(0, 36).toLowerCase();
  const key = value.slice(37);
  if (value[36] !== "." || !UUID.test(linkId) || !KEY_SHAPE.test(key)) return null;
  return { linkId, key };
}

export function preferencesUrl(siteOrigin: string, secret: string, contactId: string): string {
  const id = contactId.toLowerCase();
  return `${siteOrigin}/email/preferences#c=${id}&k=${keyFor(secret, "unsubscribe", id)}`;
}

export function oneClickUnsubscribeUrl(siteOrigin: string, secret: string, contactId: string): string {
  const id = contactId.toLowerCase();
  return `${siteOrigin}/api/email/unsubscribe?c=${id}&k=${keyFor(secret, "unsubscribe", id)}`;
}

export function confirmUrl(siteOrigin: string, secret: string, contactId: string): string {
  const id = contactId.toLowerCase();
  return `${siteOrigin}/email/confirm#c=${id}&k=${keyFor(secret, "confirm", id)}`;
}

/**
 * The per-address rate-limit key. Keyed, so the rate-limit table never holds a
 * readable email address or a plain hash someone could look one up by.
 */
export function addressRateKey(secret: string, email: string): string {
  return createHmac("sha256", secret).update(`strendex-email:address-rate:v1:${email}`).digest("hex").slice(0, 40);
}
