// Email capture: the request handlers and the senders behind them.
//
//   POST /api/email/results       "Email me my results" (needs the result's emailKey)
//   POST /api/email/find-results  "Find my results"
//   POST /api/email/lost-plan     "Lost your plan?"
//   POST /api/email/open-result   opens an emailed results link
//   POST /api/email/confirm       confirms the marketing request
//   POST /api/email/unsubscribe   unsubscribes (preferences page, or a mail
//                                 provider's one-click button)
//   deliverBlueprintEmail         called after the Stripe webhook records a payment
//
// No-reveal rule: the three email forms answer the same way, at the same speed,
// whether or not the address is known. Everything that depends on the address
// (its rate limit, the lookup, the send) runs after the response, through
// `defer`. Only a malformed request or the per-IP limit is answered
// differently, and neither depends on the address.

import { NextResponse } from "next/server";

import { getClientIp } from "@/lib/clientIp";
import {
  CONSENT_WORDING,
  CONSENT_WORDING_VERSION,
  RESULT_EMAIL_SOURCES,
  normalizeEmail,
} from "@/lib/email/consent";
import { hasOnlyAllowedKeys, isPlainObject } from "@/lib/scoring/core";
import { linkKey, savedLinkUrl } from "@/lib/server/blueprint/savedLink";
import { logError, logInfo, logWarn } from "@/lib/server/logging";
import { readSameSiteJson } from "@/lib/server/payments/requestGuard";
import type { RateLimitDecision } from "@/lib/server/rateLimit";
import { parseSavedResultRow } from "@/lib/server/scoreRepository";
import type { CanonicalResultView } from "@/lib/server/scoreService";
import { CONTACT_EMAIL } from "@/lib/site";
import type { ScoreRequestDraft } from "@/lib/tool/scoreSubmission";

import { mayEmail, type EmailConfig, type EmailLinkConfig } from "./config";
import type { EmailRepository } from "./repository";
import type { Mailer, OutgoingEmail } from "./resend";
import {
  blueprintDeliveryEmail,
  findResultsEmail,
  lostPlanEmail,
  resultsEmail,
  type Footer,
  type RenderedEmail,
} from "./templates";
import {
  KEY_SHAPE,
  addressRateKey,
  confirmUrl,
  isResultId,
  isUuid,
  isValidKey,
  oneClickUnsubscribeUrl,
  parseResultLinkToken,
  preferencesUrl,
  resultEmailKey,
  resultLinkUrl,
} from "./tokens";

export type IpScope = "email" | "email-open" | "email-prefs";

export type EmailLimits = {
  ip: (scope: IpScope, ip: string) => Promise<RateLimitDecision>;
  /** Per address, keyed by addressRateKey. */
  address: (addressKey: string) => Promise<RateLimitDecision>;
  /** The site-wide daily cap. Each call counts one email. */
  daily: () => Promise<RateLimitDecision>;
};

/** Runs work after the response has been sent (next/server `after` in routes). */
export type Defer = (task: () => Promise<void>) => void;

export type SendDeps = {
  config: EmailConfig;
  repo: EmailRepository;
  mailer: Mailer;
  limits: EmailLimits;
  defer: Defer;
  /** For "Lost your plan?": the saved Blueprint link secret, or null. */
  blueprintLinkSecret: string | null;
};

export type LinkDeps = {
  config: EmailLinkConfig;
  repo: EmailRepository;
  limits: Pick<EmailLimits, "ip">;
};

const MAX_LINKS_PER_EMAIL = 10;

type State =
  | "accepted"
  | "opened"
  | "ok"
  | "invalid"
  | "invalid_email"
  | "rate_limited"
  | "unavailable";

function reply(state: State, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ state, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

const invalid = () => reply("invalid", 400);
const rateLimited = () => reply("rate_limited", 429);
const unavailable = () => reply("unavailable", 503);
/** The one answer every email form gives once a request is well formed. */
const accepted = () => reply("accepted", 202);

async function ipAllowed(route: string, limits: Pick<EmailLimits, "ip">, scope: IpScope, req: Request) {
  try {
    const decision = await limits.ip(scope, getClientIp(req));
    if (!decision.ok) logWarn("rate limited", { route, event: "rate_limited", bucket: decision.bucket });
    return decision.ok ? "ok" : "limited";
  } catch {
    logError("rate limit failed", { route, event: "rate_limit_failed" });
    return "failed";
  }
}

function footerFor(config: EmailLinkConfig, contactId: string): Footer {
  return { siteOrigin: config.siteOrigin, preferencesUrl: preferencesUrl(config.siteOrigin, config.linkSecret, contactId) };
}

/** RFC 8058 one-click unsubscribe, so Gmail and Apple Mail show their own button. */
function unsubscribeHeaders(config: EmailLinkConfig, contactId: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${oneClickUnsubscribeUrl(config.siteOrigin, config.linkSecret, contactId)}>, <mailto:${CONTACT_EMAIL}?subject=unsubscribe>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

function outgoing(config: EmailLinkConfig, to: string, contactId: string, email: RenderedEmail, idempotencyKey?: string): OutgoingEmail {
  return { to, ...email, headers: unsubscribeHeaders(config, contactId), ...(idempotencyKey ? { idempotencyKey } : {}) };
}

/**
 * The checks every send to an address passes, in this order: this deployment
 * may email it, the address is under its own limit, and the site is under its
 * daily cap. Each failure is logged without the address and sends nothing.
 */
async function maySend(route: string, deps: Pick<SendDeps, "config" | "limits">, email: string, checkDaily: boolean) {
  if (!mayEmail(deps.config, email)) {
    logInfo("email skipped", { route, event: "recipient_not_allowed" });
    return false;
  }
  const address = await deps.limits.address(addressRateKey(deps.config.linkSecret, email));
  if (!address.ok) {
    logWarn("email skipped", { route, event: "address_rate_limited", bucket: address.bucket });
    return false;
  }
  if (checkDaily) {
    const daily = await deps.limits.daily();
    if (!daily.ok) {
      logError("email skipped", { route, event: "daily_cap_reached" });
      return false;
    }
  }
  return true;
}

async function readEmailForm(req: Request, siteOrigin: string, keys: readonly string[], maxBytes: number) {
  const body = await readSameSiteJson(req, siteOrigin, maxBytes);
  if (!body.ok || !isPlainObject(body.value) || !hasOnlyAllowedKeys(body.value, [...keys])) return null;
  return body.value as Record<string, unknown>;
}

// ---- "Email me my results" ---------------------------------------------------

const RESULTS_ROUTE = "/api/email/results";

export async function handleEmailResults(req: Request, deps: SendDeps) {
  const ip = await ipAllowed(RESULTS_ROUTE, deps.limits, "email", req);
  if (ip === "limited") return rateLimited();
  if (ip === "failed") return unavailable();

  const value = await readEmailForm(req, deps.config.siteOrigin, ["resultId", "key", "email", "marketing", "source"], 1024);
  if (
    !value ||
    !isResultId(value.resultId) ||
    typeof value.key !== "string" ||
    !KEY_SHAPE.test(value.key) ||
    typeof value.marketing !== "boolean" ||
    !(RESULT_EMAIL_SOURCES as readonly unknown[]).includes(value.source)
  ) {
    return invalid();
  }
  const email = normalizeEmail(value.email);
  if (!email) return reply("invalid_email", 400);
  // Only the browser that calculated (or reopened) this result holds its key.
  if (!isValidKey(deps.config.linkSecret, "result-capability", value.resultId, value.key)) return invalid();

  const resultId = value.resultId;
  const marketingTicked = value.marketing;
  const source = value.source as string;
  deps.defer(() => sendResultsEmail(deps, { email, resultId, marketingTicked, source }).then(() => undefined));
  return accepted();
}

export async function sendResultsEmail(
  deps: Omit<SendDeps, "defer">,
  input: { email: string; resultId: string; marketingTicked: boolean; source: string },
): Promise<"sent" | "skipped" | "failed"> {
  try {
    if (!(await maySend(RESULTS_ROUTE, deps, input.email, true))) return "skipped";

    const signup = await deps.repo.recordResultSignup({
      email: input.email,
      publicResultId: input.resultId,
      sourcePage: input.source,
      marketingTicked: input.marketingTicked,
      wording: CONSENT_WORDING,
      wordingVersion: CONSENT_WORDING_VERSION,
    });
    if (signup.outcome !== "recorded") {
      logWarn("email skipped", { route: RESULTS_ROUTE, event: "unknown_result" });
      return "skipped";
    }

    const row = await deps.repo.openResultLink(signup.linkId);
    if (!row) return "skipped";
    const saved = parseSavedResultRow(row).persisted;

    const { config } = deps;
    const rendered = resultsEmail({
      result: { hybridScore: saved.hybridScore, tier: saved.tier, archetype: saved.archetype },
      linkUrl: resultLinkUrl(config.siteOrigin, config.linkSecret, signup.linkId),
      confirmUrl: signup.marketing === "pending" ? confirmUrl(config.siteOrigin, config.linkSecret, signup.contactId) : null,
      footer: footerFor(config, signup.contactId),
    });
    const sent = await deps.mailer(outgoing(config, input.email, signup.contactId, rendered));
    if (!sent.ok) {
      logError("email failed", { route: RESULTS_ROUTE, event: "send_failed", code: sent.code });
      return "failed";
    }
    await deps.repo.touchContact(signup.contactId);
    logInfo("email sent", { route: RESULTS_ROUTE, event: "results_sent", source: input.source });
    return "sent";
  } catch {
    logError("email failed", { route: RESULTS_ROUTE, event: "internal" });
    return "failed";
  }
}

// ---- "Find my results" and "Lost your plan?" ---------------------------------

export type LookupKind = "results" | "blueprint";

const LOOKUP_ROUTE: Record<LookupKind, string> = {
  results: "/api/email/find-results",
  blueprint: "/api/email/lost-plan",
};

export async function handleEmailLookup(req: Request, deps: SendDeps, kind: LookupKind) {
  const route = LOOKUP_ROUTE[kind];
  const ip = await ipAllowed(route, deps.limits, "email", req);
  if (ip === "limited") return rateLimited();
  if (ip === "failed") return unavailable();

  const value = await readEmailForm(req, deps.config.siteOrigin, ["email"], 512);
  if (!value) return invalid();
  const email = normalizeEmail(value.email);
  if (!email) return reply("invalid_email", 400);

  deps.defer(() => (kind === "results" ? resendResultLinks(deps, email) : resendBlueprintLinks(deps, email)).then(() => undefined));
  return accepted();
}

export async function resendResultLinks(deps: Omit<SendDeps, "defer">, email: string): Promise<"sent" | "skipped" | "failed"> {
  const route = LOOKUP_ROUTE.results;
  try {
    // The address limit is spent whether or not the address is known.
    if (!(await maySend(route, deps, email, false))) return "skipped";
    const { contactId, links } = await deps.repo.resultLinksFor(email, MAX_LINKS_PER_EMAIL);
    if (!contactId || links.length === 0) return "skipped";
    if (!(await deps.limits.daily()).ok) {
      logError("email skipped", { route, event: "daily_cap_reached" });
      return "skipped";
    }
    const { config } = deps;
    const rendered = findResultsEmail({
      results: links.map((l) => ({
        url: resultLinkUrl(config.siteOrigin, config.linkSecret, l.linkId),
        hybridScore: l.hybridScore,
        tier: l.tier,
        calculatedAt: l.calculatedAt,
      })),
      footer: footerFor(config, contactId),
    });
    const sent = await deps.mailer(outgoing(config, email, contactId, rendered));
    if (!sent.ok) {
      logError("email failed", { route, event: "send_failed", code: sent.code });
      return "failed";
    }
    await deps.repo.touchContact(contactId);
    logInfo("email sent", { route, event: "result_links_sent" });
    return "sent";
  } catch {
    logError("email failed", { route, event: "internal" });
    return "failed";
  }
}

export async function resendBlueprintLinks(deps: Omit<SendDeps, "defer">, email: string): Promise<"sent" | "skipped" | "failed"> {
  const route = LOOKUP_ROUTE.blueprint;
  try {
    if (!(await maySend(route, deps, email, false))) return "skipped";
    if (!deps.blueprintLinkSecret) {
      logError("email skipped", { route, event: "blueprint_link_secret_missing" });
      return "skipped";
    }
    const { config } = deps;
    const { contactId, orders } = await deps.repo.paidOrdersFor(email, config.livemode, MAX_LINKS_PER_EMAIL);
    if (!contactId || orders.length === 0) return "skipped";
    if (!(await deps.limits.daily()).ok) {
      logError("email skipped", { route, event: "daily_cap_reached" });
      return "skipped";
    }
    const secret = deps.blueprintLinkSecret;
    const rendered = lostPlanEmail({
      blueprints: orders.map((o) => ({
        url: savedLinkUrl(config.siteOrigin, o.orderId, linkKey(secret, o.orderId, config.livemode)),
        paidAt: o.paidAt,
      })),
      footer: footerFor(config, contactId),
    });
    const sent = await deps.mailer(outgoing(config, email, contactId, rendered));
    if (!sent.ok) {
      logError("email failed", { route, event: "send_failed", code: sent.code });
      return "failed";
    }
    await deps.repo.touchContact(contactId);
    logInfo("email sent", { route, event: "blueprint_links_sent" });
    return "sent";
  } catch {
    logError("email failed", { route, event: "internal" });
    return "failed";
  }
}

// ---- Opening an emailed results link -----------------------------------------

const OPEN_ROUTE = "/api/email/open-result";

export type OpenedResult = {
  result: CanonicalResultView;
  inputs: ScoreRequestDraft;
  /** Lets the reopened page email the result again. */
  emailKey: string;
};

export async function handleOpenResult(req: Request, deps: LinkDeps) {
  // Limited before the key is checked, so keys can't be tried quickly.
  const ip = await ipAllowed(OPEN_ROUTE, deps.limits, "email-open", req);
  if (ip === "limited") return rateLimited();
  if (ip === "failed") return unavailable();

  const value = await readEmailForm(req, deps.config.siteOrigin, ["link"], 256);
  const token = value ? parseResultLinkToken(value.link) : null;
  // Every bad link looks the same: malformed, forged, deleted or unreadable.
  const notValid = () => reply("invalid", 404);
  if (!token) return notValid();
  if (!isValidKey(deps.config.linkSecret, "result-link", token.linkId, token.key)) {
    logInfo("results link refused", { route: OPEN_ROUTE, event: "bad_key" });
    return notValid();
  }

  let row;
  try {
    row = await deps.repo.openResultLink(token.linkId);
  } catch {
    logError("results link failed", { route: OPEN_ROUTE, event: "load_failed" });
    return unavailable();
  }
  if (!row) return notValid();

  let opened: OpenedResult;
  try {
    opened = openedResultFrom(row, deps.config.linkSecret);
  } catch {
    logError("results link refused", { route: OPEN_ROUTE, event: "unreadable_result" });
    return notValid();
  }
  return reply("opened", 200, opened);
}

/** The saved row, as the calculator shows a result: the same shape POST /api/score returns. */
export function openedResultFrom(row: Record<string, unknown>, secret: string): OpenedResult {
  const saved = parseSavedResultRow(row);
  const p = saved.persisted;
  return {
    result: {
      resultId: p.publicResultId,
      hybridScore: p.hybridScore,
      strengthIndex: p.strengthIndex,
      enduranceIndex: p.enduranceIndex,
      strengthPercentile: p.strengthPercentile,
      endurancePercentile: p.endurancePercentile,
      tier: p.tier,
      archetype: p.archetype,
      moderationStatus: p.moderationStatus,
      verificationStatus: p.verificationStatus,
      provenance: p.provenance,
      visibility: p.visibility,
      scoreVersion: p.scoreVersion,
      datasetVersionId: p.datasetVersionId,
      datasetLabel: p.datasetLabel,
      datasetKind: p.datasetKind,
      datasetSampleSize: p.datasetSampleSize,
      datasetConfidence: p.datasetConfidence,
      calculatedAt: p.calculatedAt,
      // Placement is a live figure, not part of the saved result; rankings are
      // closed, and the calculator withholds it anyway.
      leaderboard: null,
    },
    inputs: {
      display_name: saved.athleteName,
      unit_system: p.originalUnitSystem,
      sex: saved.sex,
      bodyweight: p.originalBodyweight,
      bench: p.originalBench,
      squat: p.originalSquat,
      deadlift: p.originalDeadlift,
      run_distance: saved.runDistance,
      run_seconds: saved.runSeconds,
      visibility: p.visibility,
    },
    emailKey: resultEmailKey(secret, p.publicResultId),
  };
}

// ---- Confirm and unsubscribe ---------------------------------------------------

export type MarketingAction = "confirmed" | "unsubscribed";

const MARKETING_ROUTE: Record<MarketingAction, string> = {
  confirmed: "/api/email/confirm",
  unsubscribed: "/api/email/unsubscribe",
};

export async function handleMarketingAction(req: Request, deps: LinkDeps, action: MarketingAction) {
  const route = MARKETING_ROUTE[action];
  const ip = await ipAllowed(route, deps.limits, "email-prefs", req);
  if (ip === "limited") return rateLimited();
  if (ip === "failed") return unavailable();

  let contactId: unknown;
  let key: unknown;
  let method: "confirm_link" | "preferences_page" | "one_click_header";
  const mediaType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();

  if (action === "unsubscribed" && mediaType === "application/x-www-form-urlencoded") {
    // RFC 8058: the mail provider POSTs "List-Unsubscribe=One-Click" to the URL
    // in the header, from its own servers, so there is no Origin to check. The
    // key can only ever unsubscribe.
    const text = (await req.text()).slice(0, 200);
    if (new URLSearchParams(text).get("List-Unsubscribe") !== "One-Click") return invalid();
    const params = new URL(req.url).searchParams;
    contactId = params.get("c");
    key = params.get("k");
    method = "one_click_header";
  } else {
    const value = await readEmailForm(req, deps.config.siteOrigin, ["c", "k"], 256);
    if (!value) return invalid();
    contactId = value.c;
    key = value.k;
    method = action === "confirmed" ? "confirm_link" : "preferences_page";
  }

  const purpose = action === "confirmed" ? "confirm" : "unsubscribe";
  if (!isUuid(contactId) || !isValidKey(deps.config.linkSecret, purpose, contactId, key)) {
    return reply("invalid", 404);
  }

  try {
    const result = await deps.repo.recordMarketingEvent(contactId.toLowerCase(), action, method);
    if (result.outcome === "unknown_contact") return reply("invalid", 404);
    logInfo("marketing preference", { route, event: action, code: result.outcome, source: method });
    return reply("ok", 200, { marketing: result.marketing });
  } catch {
    logError("marketing preference failed", { route, event: "internal" });
    return unavailable();
  }
}

// ---- Blueprint delivery --------------------------------------------------------

const DELIVERY_ROUTE = "/api/stripe/webhook";

export type DeliveryDeps = {
  config: EmailConfig;
  repo: EmailRepository;
  mailer: Mailer;
  blueprintLinkSecret: string | null;
};

export type DeliveryOutcome =
  | "sent"
  | "failed"
  | "no_secret"
  | "already_sent"
  | "in_progress"
  | "exhausted"
  | "not_eligible"
  | "no_email";

/**
 * The one delivery email for a paid order. The database claim makes it once per
 * order however many times this runs (webhook retries, the cron, races), and
 * Resend's idempotency key backs that up for a send whose answer was lost.
 * `buyerEmail` is Stripe's, from the Checkout Session read back from the API;
 * null means "use the email already recorded" (the cron's retry).
 */
export async function deliverBlueprintEmail(
  deps: DeliveryDeps,
  orderId: string,
  buyerEmail: string | null,
): Promise<DeliveryOutcome> {
  if (!deps.blueprintLinkSecret) {
    logError("delivery email skipped", { route: DELIVERY_ROUTE, event: "blueprint_link_secret_missing" });
    return "no_secret";
  }
  const { config } = deps;
  let claimed = false;
  try {
    const claim = await deps.repo.claimDelivery(orderId, buyerEmail === null ? null : normalizeEmail(buyerEmail), config.livemode);
    if (claim.outcome !== "claimed") {
      logInfo("delivery email skipped", { route: DELIVERY_ROUTE, event: "delivery_email", code: claim.outcome });
      return claim.outcome;
    }
    claimed = true;

    if (!mayEmail(config, claim.email)) {
      await deps.repo.finishDelivery(orderId, false, null, "recipient_not_allowed");
      logInfo("delivery email skipped", { route: DELIVERY_ROUTE, event: "recipient_not_allowed" });
      return "failed";
    }

    const rendered = blueprintDeliveryEmail({
      linkUrl: savedLinkUrl(config.siteOrigin, orderId, linkKey(deps.blueprintLinkSecret, orderId, config.livemode)),
      footer: footerFor(config, claim.contactId),
    });
    const sent = await deps.mailer(outgoing(config, claim.email, claim.contactId, rendered, `blueprint-delivery/${orderId}`));
    await deps.repo.finishDelivery(orderId, sent.ok, sent.ok ? sent.id : null, sent.ok ? null : sent.code);
    if (!sent.ok) {
      logError("delivery email failed", { route: DELIVERY_ROUTE, event: "send_failed", code: sent.code });
      return "failed";
    }
    await deps.repo.touchContact(claim.contactId);
    logInfo("delivery email sent", { route: DELIVERY_ROUTE, event: "delivery_email", code: "sent" });
    return "sent";
  } catch {
    logError("delivery email failed", { route: DELIVERY_ROUTE, event: "internal" });
    if (claimed) {
      try {
        await deps.repo.finishDelivery(orderId, false, null, "internal");
      } catch {
        // The lease expires and the cron retries it.
      }
    }
    return "failed";
  }
}

// ---- Daily maintenance (called by the existing cleanup cron) -------------------

/** Email records are deleted this long after the last email to that address. */
export const EMAIL_RETENTION_DAYS = 730;
const DAY_MS = 24 * 60 * 60 * 1000;

export type MaintenanceResult = { retried: number; failed: number; deleted: number };

export async function runEmailMaintenance(deps: {
  repo: EmailRepository;
  /** Null when sending is off: nothing is retried, records are still deleted on time. */
  delivery: DeliveryDeps | null;
  now?: () => number;
}): Promise<MaintenanceResult> {
  const now = deps.now ?? Date.now;
  let retried = 0;
  let failed = 0;
  if (deps.delivery) {
    for (const orderId of await deps.repo.deliveryRetryCandidates(25)) {
      const outcome = await deliverBlueprintEmail(deps.delivery, orderId, null);
      if (outcome === "sent") retried += 1;
      else if (outcome === "failed") failed += 1;
    }
  }
  const deleted = await deps.repo.cleanupStale(new Date(now() - EMAIL_RETENTION_DAYS * DAY_MS).toISOString(), 1000);
  return { retried, failed, deleted };
}
