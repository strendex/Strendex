// Saved Blueprint links: a link that opens one paid order in any browser.
//
// The link is /athlete-review/open#order=<id>&key=<key>. The key is
// HMAC-SHA256(BLUEPRINT_LINK_SECRET, livemode + order id), never stored. The
// fragment never reaches a server log or a Referer header; the open page reads
// it and POSTs it to /api/blueprint/claim (handleLinkClaim below).
//
// A valid key adds the opening browser to that one order
// (blueprint_order_browsers, migrations/20261211_01_blueprint_order_links.sql).
// It never reaches the buyer's other orders, and it never reveals the buying
// browser's own cookie token.
//
// With no secret configured nothing here issues or accepts a link: the report
// API leaves the link out and the page hides the "Save your Blueprint link" box.
// Changing the secret invalidates every link issued with the old one.

import { createHmac, timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { getClientIp } from "@/lib/clientIp";
import { hasOnlyAllowedKeys, isPlainObject } from "@/lib/scoring/core";
import { logError, logInfo, logWarn } from "@/lib/server/logging";
import {
  browserCookieHeader,
  hashBrowserToken,
  newBrowserToken,
  readBrowserToken,
} from "@/lib/server/payments/browserSession";
import type { DeliveryConfig, PaymentEnv } from "@/lib/server/payments/config";
import { readSameSiteJson } from "@/lib/server/payments/requestGuard";
import type { RateLimitDecision } from "@/lib/server/rateLimit";

import type { ReportRepository } from "./reportRepository";

const ROUTE = "/api/blueprint/claim";
const MAX_BODY_BYTES = 512;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;
/** 32 characters at least: anything shorter is treated as not set. */
export const MIN_SECRET_LENGTH = 32;

export const OPEN_PATH = "/athlete-review/open";

/** The secret, or null when it is missing or too short to be safe. */
export function loadLinkSecret(env: PaymentEnv): string | null {
  const secret = env.BLUEPRINT_LINK_SECRET?.trim();
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

/** 43 base64url characters. Bound to the order and to test or live mode. */
export function linkKey(secret: string, orderId: string, livemode: boolean): string {
  return createHmac("sha256", secret)
    .update(`blueprint-link:v1:${livemode ? "live" : "test"}:${orderId.toLowerCase()}`)
    .digest("base64url");
}

/** Constant-time: a wrong key takes as long as a nearly right one. */
export function isValidLinkKey(secret: string, orderId: string, livemode: boolean, key: string): boolean {
  if (!KEY_SHAPE.test(key)) return false;
  const expected = Buffer.from(linkKey(secret, orderId, livemode));
  const given = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function savedLinkUrl(siteOrigin: string, orderId: string, key: string): string {
  return `${siteOrigin}${OPEN_PATH}#order=${orderId.toLowerCase()}&key=${key}`;
}

export type LinkClaimDeps = {
  config: DeliveryConfig;
  /** Null when BLUEPRINT_LINK_SECRET is missing: no link is accepted. */
  linkSecret: string | null;
  reports: Pick<ReportRepository, "addBrowser">;
  enforceRateLimit: (ip: string) => Promise<RateLimitDecision>;
};

type ClaimState = "opened" | "invalid" | "rate_limited" | "unavailable";

function reply(state: ClaimState, status: number, orderId?: string) {
  return NextResponse.json(orderId ? { state, orderId } : { state }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Every bad link looks the same: malformed, unknown, forged or unpaid. */
const invalid = () => reply("invalid", 404);

/**
 * POST /api/blueprint/claim with { order, key }. A valid key adds this browser
 * (its cookie, or a new one) to that order and nothing else.
 */
export async function handleLinkClaim(req: Request, deps: LinkClaimDeps) {
  // Limited before anything is checked, so keys cannot be guessed quickly.
  try {
    const limit = await deps.enforceRateLimit(getClientIp(req));
    if (!limit.ok) {
      logWarn("rate limited", { route: ROUTE, event: "rate_limited", bucket: limit.bucket });
      return reply("rate_limited", 429);
    }
  } catch {
    logError("rate limit failed", { route: ROUTE, event: "rate_limit_failed" });
    return reply("unavailable", 503);
  }

  const body = await readSameSiteJson(req, deps.config.siteOrigin, MAX_BODY_BYTES);
  if (!body.ok) return invalid();
  const value = body.value;
  if (
    !isPlainObject(value) ||
    !hasOnlyAllowedKeys(value, ["order", "key"]) ||
    typeof value.order !== "string" ||
    typeof value.key !== "string" ||
    !UUID.test(value.order) ||
    !KEY_SHAPE.test(value.key)
  ) {
    return invalid();
  }
  if (!deps.linkSecret) return invalid();

  const orderId = value.order.toLowerCase();
  if (!isValidLinkKey(deps.linkSecret, orderId, deps.config.livemode, value.key)) {
    logInfo("saved link refused", { route: ROUTE, event: "bad_key" });
    return invalid();
  }

  const token = readBrowserToken(req, deps.config.siteOrigin) ?? newBrowserToken();
  let outcome: Awaited<ReturnType<ReportRepository["addBrowser"]>>;
  try {
    outcome = await deps.reports.addBrowser(orderId, hashBrowserToken(token), deps.config.livemode);
  } catch {
    logError("saved link failed", { route: ROUTE, event: "add_failed" });
    return reply("unavailable", 503);
  }
  if (outcome !== "added" && outcome !== "already") {
    logInfo("saved link refused", { route: ROUTE, event: outcome });
    return invalid();
  }

  const res = reply("opened", 200, orderId);
  res.headers.append("Set-Cookie", browserCookieHeader(token, deps.config.siteOrigin));
  return res;
}
