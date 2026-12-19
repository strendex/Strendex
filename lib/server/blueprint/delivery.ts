// GET and POST /api/blueprint/report: a paid customer's report.
//
// GET  says where this browser's order stands, with the report once it is
//      finished and the customer is entitled to it. It starts nothing.
// POST starts one attempt for a paid, eligible order. It takes an order id and
//      nothing else: the questionnaire is the order's own frozen snapshot.
//
// The order id is not a credential. Ownership is the browser's HttpOnly cookie,
// matched in the database together with the order, its payment and its
// entitlement, on every request. Another browser's order looks like no order.
//
// The attempt runs after the response (Next's after(), Vercel's waitUntil), so a
// closed tab does not normally stop it. That is NOT a durable queue: the platform
// can still kill it, and nothing resumes it. What makes that recoverable is the
// database lease, which outlives the function: once it runs out, the order stops
// being `generating` by itself and the customer may start the next attempt.
//
// Model calls: at most one per order, ever, in its first claim, and it must end
// within MODEL_DEADLINE_MS of the request starting, so the buyer waits about 12
// seconds at most (the page reads every two seconds while it waits). If it gives
// no usable text (refused by the validator, cut off, empty, timed out, a 4xx or
// 5xx), the report is stored with the code-written template text
// (meta.aiTextSource "template"): a failed model call never costs the customer
// their Blueprint. A later claim exists only when the first was interrupted or
// could not save; it uses the template and calls nothing.

import { NextResponse } from "next/server";

import { getClientIp } from "@/lib/clientIp";
import type { AiTextModelSettings } from "@/lib/athleteReview/modelSettings";
import { writeTemplateText } from "@/lib/blueprint/aiText/template";
import { isRenderableResult, type AiTextSource, type BlueprintAiText, type BlueprintV2Result } from "@/lib/blueprint/reportTypes";
import type { PlanInput, TrainingPlan } from "@/lib/blueprint/types";
import { hasOnlyAllowedKeys, isPlainObject } from "@/lib/scoring/core";
import { logError, logInfo, logWarn } from "@/lib/server/logging";
import { browserCookieHeader, hashBrowserToken, readBrowserToken } from "@/lib/server/payments/browserSession";
import type { DeliveryConfig } from "@/lib/server/payments/config";
import { readStoredSnapshot } from "@/lib/server/payments/questionnaire";
import { readSameSiteJson } from "@/lib/server/payments/requestGuard";
import type { RateLimitDecision } from "@/lib/server/rateLimit";
import type { ReviewReservation } from "@/lib/server/reviewCap";
import type { ScoreRepository } from "@/lib/server/scoreRepository";

import { assembleV2Result, prepareBlueprint, writeAiText, type AiTextOutcome, type ModelUsage } from "./generateReport";
import type { ClaimResult, Owner, ReportRepository, ReportStatus } from "./reportRepository";
import { linkKey, savedLinkUrl } from "./savedLink";

const ROUTE = "/api/blueprint/report";
const MAX_BODY_BYTES = 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const REPORT_SCHEMA_VERSION = 1;

// Time budget, from the start of the request. The buyer is waiting on a page,
// so the model gets a short window; Vercel's own limit (300 s, the route's
// maxDuration, after() included) only bounds saving and its retries.
//   ≤ 3 s    claim, snapshot, dataset, score, plan, daily cap. Later than this,
//            nothing is sent and the template text is used.
//   ≤ 11 s   the one model call: its timeout is the smaller of the settings'
//            (10 s) and what is left of these 11 s.
//   then     saving, with retries, then recording a failure.
// The lease is longer than the function can live, so an attempt that is still
// running can never be claimed a second time.
export const FUNCTION_LIMIT_SECONDS = 300;
export const LEASE_SECONDS = 360;
export const LATEST_MODEL_START_MS = 3_000;
export const MODEL_DEADLINE_MS = 11_000;
export const SAVE_TIMEOUT_MS = 5_000;
export const SAVE_BACKOFF_MS: readonly number[] = [0, 500, 1_000, 2_000];
/** Model calls per order, ever, in its first claim. */
export const MAX_MODEL_CALLS = 1;
/** Only matters if MAX_MODEL_CALLS goes back above one: a later call needs this long left. */
export const MIN_SECOND_CALL_MS = 40_000;
/**
 * The table refuses a report over 128 KB in its jsonb text form, which is a
 * little longer than compact JSON. The largest sample is about 69 KB.
 */
export const MAX_REPORT_BYTES = 110_000;

const AFTER_SERVER_PROBLEM_SECONDS = 600;

export type ReportReadDeps = {
  config: DeliveryConfig;
  reports: ReportRepository;
  /** BLUEPRINT_LINK_SECRET. Null: no saved link is offered. */
  linkSecret?: string | null;
};

/** States of a paid order, the only ones whose owner is given a saved link. */
const LINKABLE: ReadonlySet<ReportStatus["state"]> = new Set([
  "review", "ready", "generating", "retry", "cooldown", "exhausted", "complete",
]);

export type GenerationDeps = {
  reports: ReportRepository;
  datasets: Pick<ScoreRepository, "loadDatasetVersion">;
  reserveAttempt: () => Promise<ReviewReservation>;
  openaiApiKey: string;
  settings: AiTextModelSettings;
  /** The plan engine; replaced only in tests. */
  buildPlan?: (input: PlanInput) => TrainingPlan;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type ReportStartDeps = ReportReadDeps & {
  enforceRateLimit: (ip: string) => Promise<RateLimitDecision>;
  /** Null when generation is switched off or not configured. Reading still works. */
  generation: GenerationDeps | null;
  /** Runs the work after the response. */
  schedule: (work: () => Promise<void>) => void;
};

type PublicState = ReportStatus["state"] | "unavailable" | "rate_limited" | "invalid";

function reply(
  state: PublicState,
  status: number,
  extra: { orderId?: string | null; retryAfterSeconds?: number | null; result?: unknown; savedLink?: string } = {},
) {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (extra.retryAfterSeconds) headers["Retry-After"] = String(extra.retryAfterSeconds);
  return NextResponse.json({ state, ...extra }, { status, headers });
}

const notFound = () => reply("not_found", 404);

function ownerOf(req: Request, config: DeliveryConfig): { owner: Owner; token: string } | null {
  const token = readBrowserToken(req, config.siteOrigin);
  return token ? { token, owner: { browserTokenHash: hashBrowserToken(token), livemode: config.livemode } } : null;
}

/** Only once the order is known to be this browser's: it keeps its 400 days. */
function renewCookie(res: NextResponse, token: string, config: DeliveryConfig) {
  res.headers.append("Set-Cookie", browserCookieHeader(token, config.siteOrigin));
  return res;
}

export async function handleReportGet(req: Request, deps: ReportReadDeps) {
  const asked = new URL(req.url).searchParams.getAll("order");
  if (asked.length > 1 || (asked.length === 1 && !UUID.test(asked[0]))) return notFound();
  const me = ownerOf(req, deps.config);
  if (!me) return notFound();

  let status: ReportStatus;
  try {
    status = await deps.reports.view(me.owner, asked[0] ?? null);
  } catch {
    logError("report read failed", { route: ROUTE, event: "view_failed" });
    return reply("unavailable", 503);
  }
  if (status.state === "not_found") return notFound();

  // Only the order's own owner gets here, and only for that one order.
  const savedLink =
    deps.linkSecret && status.orderId && LINKABLE.has(status.state)
      ? { savedLink: savedLinkUrl(deps.config.siteOrigin, status.orderId, linkKey(deps.linkSecret, status.orderId, deps.config.livemode)) }
      : {};

  if (status.state === "complete") {
    // Either format renders: a v2 report, or an original (ar-v11) one.
    if (status.schemaVersion !== REPORT_SCHEMA_VERSION || !isRenderableResult(status.report)) {
      logError("stored report unreadable", { route: ROUTE, event: "schema_mismatch" });
      return renewCookie(reply("review", 200, { orderId: status.orderId, ...savedLink }), me.token, deps.config);
    }
    return renewCookie(
      reply("complete", 200, { orderId: status.orderId, result: status.report, ...savedLink }),
      me.token,
      deps.config,
    );
  }
  return renewCookie(
    reply(status.state, 200, { orderId: status.orderId, retryAfterSeconds: status.retryAfterSeconds, ...savedLink }),
    me.token,
    deps.config,
  );
}

export async function handleReportPost(req: Request, deps: ReportStartDeps) {
  const now = deps.generation?.now ?? Date.now;
  const startedAt = now();

  const body = await readSameSiteJson(req, deps.config.siteOrigin, MAX_BODY_BYTES);
  if (!body.ok) return reply("invalid", body.status);
  // An order id and nothing else: no answers, benchmark or status from the browser.
  if (
    !isPlainObject(body.value) ||
    !hasOnlyAllowedKeys(body.value, ["order"]) ||
    typeof body.value.order !== "string" ||
    !UUID.test(body.value.order)
  ) {
    return reply("invalid", 400);
  }
  const orderId = body.value.order;

  const me = ownerOf(req, deps.config);
  if (!me) return notFound();

  let claim: ClaimResult;
  try {
    const limit = await deps.enforceRateLimit(getClientIp(req));
    if (!limit.ok) {
      logWarn("rate limited", { route: ROUTE, event: "rate_limited", bucket: limit.bucket });
      return reply("rate_limited", 429);
    }
    // Checked before the claim: an outage or a switch uses up nothing.
    if (!deps.generation) return reply("unavailable", 503);
    claim = await deps.reports.claim(me.owner, orderId, LEASE_SECONDS);
  } catch {
    // If the claim was made and its answer lost, its lease runs out by itself.
    logError("report start failed", { route: ROUTE, event: "claim_failed" });
    return reply("unavailable", 503);
  }

  if (claim.outcome === "refused") {
    const { state, orderId: owned, retryAfterSeconds } = claim.status;
    if (state === "not_found") return notFound();
    const code = state === "generating" ? 202 : state === "complete" ? 200 : 409;
    return renewCookie(reply(state, code, { orderId: owned, retryAfterSeconds }), me.token, deps.config);
  }

  const generation = deps.generation;
  const claimed = claim;
  try {
    deps.schedule(() => runGeneration(claimed, generation, startedAt));
  } catch {
    logError("report start failed", { route: ROUTE, event: "not_scheduled" });
    await recordFailure(claimed, notSent("not_scheduled", 60), deps.reports);
    return reply("unavailable", 503);
  }
  return renewCookie(reply("generating", 202, { orderId: claimed.orderId }), me.token, deps.config);
}

type Claimed = Extract<ClaimResult, { outcome: "claimed" }>;

type Failure = {
  ok: false;
  /** A fixed code: never provider text. */
  code: string;
  /** False when nothing can have been billed, so the attempt is given back. */
  counted: boolean;
  retryAfterSeconds: number;
  usage: ModelUsage;
};

type Generated = {
  ok: true;
  report: BlueprintV2Result;
  usage: ModelUsage;
  source: AiTextSource;
  /** Why the template was used: fixed codes only. */
  fallbackCodes: string[];
};

const NO_USAGE: ModelUsage = { inputTokens: 0, outputTokens: 0 };

/** Nothing was sent to the model, so the attempt is given back. */
function notSent(code: string, retryAfterSeconds: number): Failure {
  return { ok: false, code, counted: false, retryAfterSeconds, usage: NO_USAGE };
}

function addUsage(a: ModelUsage, b: ModelUsage): ModelUsage {
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens };
}

/** One claimed attempt, start to finish. Never throws. At most two model calls, and only on the first claim. */
export async function runGeneration(claim: Claimed, deps: GenerationDeps, startedAt: number): Promise<void> {
  const now = deps.now ?? Date.now;
  let sent = false;
  let outcome: Generated | Failure;

  try {
    outcome = await attempt(claim, deps, startedAt, () => {
      sent = true;
    });
  } catch {
    outcome = sent
      ? { ok: false, code: "internal_after_send", counted: true, retryAfterSeconds: 0, usage: NO_USAGE }
      : notSent("internal", AFTER_SERVER_PROBLEM_SECONDS);
  }

  if (outcome.ok) {
    if (outcome.source === "template") {
      logWarn("blueprint text from template", {
        route: ROUTE, event: "ai_text_template", reason: outcome.fallbackCodes.join(","),
      });
    }
    const saved = await saveReport(claim, outcome, deps);
    if (saved) {
      logInfo("blueprint generated", {
        route: ROUTE, event: "report_stored", source: outcome.source, durationMs: now() - startedAt,
        scoreVersion: outcome.report.meta.scoreVersion, datasetVersionId: outcome.report.meta.datasetVersionId,
      });
      return;
    }
    // If a save did commit and only its answer was lost, this changes nothing.
    outcome = { ok: false, code: "save_failed", counted: true, retryAfterSeconds: 0, usage: outcome.usage };
  }

  logError("blueprint attempt failed", {
    route: ROUTE, event: "attempt_failed", code: outcome.code, durationMs: now() - startedAt,
  });
  await recordFailure(claim, outcome, deps.reports);
}

async function recordFailure(claim: Claimed, failure: Failure, reports: ReportRepository): Promise<void> {
  try {
    const result = await withTimeout(
      reports.fail({
        orderId: claim.orderId, claimToken: claim.claimToken, code: failure.code, counted: failure.counted,
        retryAfterSeconds: failure.retryAfterSeconds, ...failure.usage,
      }),
    );
    if (result === "lost_claim") logWarn("blueprint attempt superseded", { route: ROUTE, event: "lost_claim" });
  } catch {
    // The lease still ends it.
    logError("blueprint failure not recorded", { route: ROUTE, event: "fail_not_recorded", code: failure.code });
  }
}

async function attempt(
  claim: Claimed,
  deps: GenerationDeps,
  startedAt: number,
  markSent: () => void,
): Promise<Generated | Failure> {
  const now = deps.now ?? Date.now;

  // Before any model call: a failure here costs nothing and gives the attempt back.
  const snapshot = readStoredSnapshot(claim.snapshotVersion, claim.snapshot);
  if (!snapshot) return notSent("snapshot_unreadable", AFTER_SERVER_PROBLEM_SECONDS);

  const prepared = await prepareBlueprint(snapshot, deps.datasets, deps.buildPlan);
  if (!prepared.ok) return notSent(prepared.code, AFTER_SERVER_PROBLEM_SECONDS);

  let usage = NO_USAGE;
  let aiText: BlueprintAiText | null = null;
  let model = "none";
  const fallbackCodes: string[] = [];

  if (claim.attempt > 1) {
    // The first claim was interrupted or could not save. Template only, so an
    // order never makes more than MAX_MODEL_CALLS model calls.
    fallbackCodes.push("later_claim");
  }

  for (let call = 0; claim.attempt === 1 && call < MAX_MODEL_CALLS && aiText === null; call += 1) {
    const elapsed = now() - startedAt;
    if (call === 0 && elapsed > LATEST_MODEL_START_MS) {
      fallbackCodes.push("late_start");
      break;
    }
    const remaining = MODEL_DEADLINE_MS - elapsed;
    if (call > 0 && remaining < MIN_SECOND_CALL_MS) {
      fallbackCodes.push("no_time_for_second_call");
      break;
    }

    // One slot of the shared daily cap per call, after every check and
    // immediately before the paid call. No reservation, no call.
    const reservation = await deps.reserveAttempt();
    if (!reservation.ok) {
      const code = reservation.reason === "cap_reached" ? "daily_cap_reached" : "daily_cap_counter_failed";
      fallbackCodes.push(code);
      if (code === "daily_cap_counter_failed") {
        logError("blueprint text unavailable", { route: ROUTE, event: "ai_text_unavailable", code: `ai_text_unavailable_${code}` });
      }
      break;
    }

    markSent();
    model = deps.settings.model;
    let result: AiTextOutcome;
    try {
      result = await writeAiText(prepared.prepared, {
        apiKey: deps.openaiApiKey,
        settings: deps.settings,
        signal: AbortSignal.timeout(Math.min(deps.settings.timeoutMs, remaining)),
      });
    } catch {
      // A fault in our code, which another call would repeat.
      result = { ok: false, code: "internal_after_send", refused: true, usage: NO_USAGE };
    }
    usage = addUsage(usage, result.usage);

    if (result.ok) {
      aiText = result.aiText;
    } else {
      fallbackCodes.push(result.reason ? `${result.code}/${result.reason}` : result.code);
      if (result.refused) {
        // A dead key, an empty balance or a malformed request must be obvious,
        // and is not the same thing as the validator refusing a reply.
        if (result.code.startsWith("openai_")) {
          logError("blueprint text unavailable", {
            route: ROUTE, event: "ai_text_unavailable", code: `ai_text_unavailable_${result.code}`,
          });
        }
        break;
      }
    }
  }

  const source: AiTextSource = aiText ? "model" : "template";
  const report = assembleV2Result(prepared.prepared, aiText ?? writeTemplateText(prepared.prepared.facts), {
    model,
    aiTextSource: source,
  });
  if (Buffer.byteLength(JSON.stringify(report)) > MAX_REPORT_BYTES) {
    return { ok: false, code: "report_too_large", counted: model !== "none", retryAfterSeconds: AFTER_SERVER_PROBLEM_SECONDS, usage };
  }
  return { ok: true, report, usage, source, fallbackCodes };
}

/** A brief database error must not waste a report that has been paid for. */
async function saveReport(claim: Claimed, outcome: Generated, deps: GenerationDeps): Promise<boolean> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const { meta } = outcome.report;

  for (const wait of SAVE_BACKOFF_MS) {
    if (wait > 0) await sleep(wait);
    try {
      const result = await withTimeout(
        deps.reports.complete({
          orderId: claim.orderId, claimToken: claim.claimToken, report: outcome.report,
          schemaVersion: REPORT_SCHEMA_VERSION, model: meta.model, promptVersion: meta.promptVersion,
          datasetVersionId: meta.datasetVersionId, scoreVersion: meta.scoreVersion, ...outcome.usage,
        }),
      );
      if (result !== "lost_claim") return true;
      // Another attempt holds the order now. Retrying cannot change that.
      logWarn("blueprint attempt superseded", { route: ROUTE, event: "lost_claim" });
      return false;
    } catch {
      logWarn("blueprint save failed", { route: ROUTE, event: "save_retry" });
    }
  }
  return false;
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), SAVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
