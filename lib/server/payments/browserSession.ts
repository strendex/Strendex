// The browser that starts a checkout is identified by a random token in an
// HttpOnly cookie. Only its SHA-256 is stored, so a database leak does not let
// anyone act as a buyer, and nothing the browser can choose (idempotency key,
// order id, session id, success URL) ever proves ownership.
//
// A cookie that is missing or malformed simply gets a new token: a forged token
// is just a new, empty browser. Losing the cookie never reveals the old order;
// recovery is by email, in a later slice.

import { createHash, createHmac, randomBytes } from "node:crypto";

import { ORDER_COOKIE_DAYS } from "@/lib/site";

/** `__Host-` forces Secure, Path=/ and no Domain: host-only and HTTPS-only. */
export const SECURE_COOKIE_NAME = "__Host-strendex_bp";
/** Plain http://localhost only, where browsers refuse Secure cookies' prefix rules. */
export const LOCAL_COOKIE_NAME = "strendex_bp_local";
/**
 * The browser maximum (400 days, ORDER_COOKIE_DAYS), renewed on every visit, so
 * a buyer keeps their Blueprint long after its eight weeks.
 */
export const BROWSER_COOKIE_MAX_AGE_SECONDS = ORDER_COOKIE_DAYS * 24 * 60 * 60;

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

function isSecureOrigin(siteOrigin: string) {
  return siteOrigin.startsWith("https://");
}

export function cookieNameFor(siteOrigin: string) {
  return isSecureOrigin(siteOrigin) ? SECURE_COOKIE_NAME : LOCAL_COOKIE_NAME;
}

/** 256 bits from the OS CSPRNG, as 43 base64url characters. */
export function newBrowserToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashBrowserToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Keyed by the raw token, so the stored fingerprint cannot be reversed from the database. */
export function questionnaireFingerprint(token: string, canonicalSnapshot: string): string {
  return createHmac("sha256", token).update(canonicalSnapshot).digest("hex");
}

/** The token from this request's cookie, or null if absent, duplicated or malformed. */
export function readBrowserToken(req: Request, siteOrigin: string): string | null {
  const name = cookieNameFor(siteOrigin);
  const values = (req.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
  if (values.length !== 1) return null;
  return TOKEN_SHAPE.test(values[0]) ? values[0] : null;
}

/** Re-sent on every response, so a returning browser keeps its 400 days. */
export function browserCookieHeader(token: string, siteOrigin: string): string {
  const attributes = [
    `${cookieNameFor(siteOrigin)}=${token}`,
    "Path=/",
    `Max-Age=${BROWSER_COOKIE_MAX_AGE_SECONDS}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (isSecureOrigin(siteOrigin)) attributes.push("Secure");
  return attributes.join("; ");
}
