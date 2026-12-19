// Fakes for the paid Blueprint tests. No network, no database, no paid call.
//
// FakeReports follows the rules of migrations/20261125_01_blueprint_reports.sql,
// which tests/sql/run-disposable.sh checks in a real Postgres.

import { randomUUID } from "node:crypto";

import { QUESTIONS } from "../../lib/athleteReview/questions";
import type { AssessmentAnswers } from "../../lib/athleteReview/types";
import { datasetConfidence } from "../../lib/scoring/core";
import type {
  ClaimResult,
  FailedAttempt,
  FinishedReport,
  Owner,
  ReportRepository,
  ReportState,
  ReportStatus,
} from "../../lib/server/blueprint/reportRepository";
import { computeDatasetHash } from "../../lib/server/hashing";
import { buildSnapshot, type BlueprintSnapshot } from "../../lib/server/payments/questionnaire";
import { REVIEW_CAP_KEY } from "../../lib/server/reviewCap";
import { SCORE_VERSION } from "./v2";

export const DATASET = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const REF = Array.from({ length: 60 }, (_, i) => Math.max(0, Math.min(100, 40 + ((i % 21) - 10) * 3)));

export const DATASET_ROW = {
  id: DATASET, label: "g4", kind: "legacy_mixed_provisional", score_version: SCORE_VERSION,
  strength_reference: REF, endurance_reference: REF, eligible_sample_size: REF.length,
  confidence: datasetConfidence(REF.length), lifecycle: "active",
  dataset_hash: computeDatasetHash({
    scoreVersion: SCORE_VERSION, datasetKind: "legacy_mixed_provisional", eligibleSampleSize: REF.length,
    strengthReference: REF, enduranceReference: REF,
  }),
};

export function rawBenchmark(overrides: Record<string, unknown> = {}) {
  return {
    bodyweight_kg: 90, bench_kg: 110, squat_kg: 150, deadlift_kg: 190, endurance_seconds: 6900, run_distance: "half",
    run_seconds: 6900, unit_system: "kg", dataset_version_id: DATASET, score_version: SCORE_VERSION, ...overrides,
  };
}

export function validAnswers(): Partial<AssessmentAnswers> {
  const out: Record<string, unknown> = {};
  for (const q of QUESTIONS) {
    if (q.showIf && !q.showIf(out as Partial<AssessmentAnswers>)) continue;
    if (!q.required) continue;
    // An ordinary adult: the first option would be someone under 16, who cannot buy.
    if (q.id === "ageRange") out[q.id] = "25_34";
    else if (q.kind === "options") {
      const excluded = q.excludeValue?.(out as Partial<AssessmentAnswers>);
      out[q.id] = q.options!.find((o) => o.value !== excluded)!.value;
    } else if (q.kind === "count" || q.kind === "number") out[q.id] = q.min ?? 1;
    else out[q.id] = "Test answer";
  }
  return out as Partial<AssessmentAnswers>;
}

export function frozenSnapshot(
  benchmark: Record<string, unknown> = rawBenchmark(),
  answers: Partial<AssessmentAnswers> = validAnswers(),
): BlueprintSnapshot {
  const built = buildSnapshot(benchmark, answers);
  if (!built.ok) throw new Error(built.message);
  return built.snapshot;
}

/**
 * Text in the template's shape (summary and why) that passes validateAiText
 * for the harness athlete. No longer a model reply: see MODEL_REPLY.
 */
export const MODEL_TEXT = {
  summary: "This plan gives you a clear week to follow and builds steadily toward a test at the end.",
  why: "The week follows your goal and the time you have. Each session has a clear job, and the plan keeps the rest of your training steady so you can recover between hard days and finish the block ready to test.",
};

/**
 * A valid opening passage for any harness athlete: it names no number, no
 * side, no cause and nothing about the reader, so it suits an injured athlete
 * too. The default "ok" reply.
 */
export const MODEL_OPENING = [
  "This block gives every session in your week a clear job, so you always know what the day is for and why it matters. The page below shows each session, with the exact work for every week, and nothing in it is left to guesswork. Follow it as written through the first weeks before you change anything.",
  "The plan builds one side steadily and keeps the other ticking over, so both sides support each other instead of competing for the same energy. Each week asks a little more than the last, and the lighter days are there on purpose, so you arrive at the hard sessions ready to do them well.",
  "The early weeks should feel manageable, even a little easy. That is deliberate. The sign it is working is that sessions which felt hard at the start begin to feel smoother, and you finish them feeling you had more to give. Keep the easy days easy, and let the weeks add up.",
];
export const MODEL_REPLY = { paragraphs: MODEL_OPENING };

export type OpenAIMode =
  | "ok" | "http500" | "network" | "timeout" | "abort" | "incomplete" | "refusal" | "not_json" | "bad_report"
  | "http400" | "http401" | "http404" | "http408" | "http429" | "quota";

/** Supabase counters, the dataset and OpenAI, behind a replaced global fetch. */
export function fakeBackend(
  opts: {
    capStart?: number;
    capMode?: "count" | "error" | "garbage";
    /** One mode for every call, or one per call in order (the last repeats). */
    openai?: OpenAIMode | OpenAIMode[];
    /** The reply text in "ok" mode. */
    modelText?: Record<string, unknown>;
    delayMs?: () => number;
    onOpenAI?: () => void | Promise<void>;
    datasets?: Record<string, unknown>[];
  } = {},
) {
  const counters = new Map<string, number>();
  if (opts.capStart) counters.set(`${REVIEW_CAP_KEY}|day`, opts.capStart);
  const state = { openaiCalls: 0, capHits: 0, datasetReads: 0, urls: [] as string[], openaiBody: null as Record<string, unknown> | null };
  const original = globalThis.fetch;
  const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  const completed = (text: string) =>
    json({
      id: "resp", object: "response", status: "completed", model: "test", usage: { input_tokens: 8000, output_tokens: 5000 },
      output: [{ type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }],
    });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    state.urls.push(url);
    if (url.includes("/rest/v1/rpc/ai_rl_hit")) {
      const args = JSON.parse(String(init?.body));
      if (args.p_ip === REVIEW_CAP_KEY) {
        state.capHits += 1;
        if (opts.capMode === "error") return json({ message: "boom" }, 500);
        if (opts.capMode === "garbage") return json("lots");
      }
      const k = `${args.p_ip}|${args.p_bucket}`;
      const n = (counters.get(k) ?? 0) + 1; // atomic: no await between read and write
      counters.set(k, n);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs!()));
      return json(n);
    }
    if (url.includes("/rest/v1/scoring_dataset_versions")) {
      state.datasetReads += 1;
      const u = new URL(url);
      const id = u.searchParams.get("id")?.replace(/^eq\./, "");
      const lifecycle = u.searchParams.get("lifecycle");
      return json((opts.datasets ?? [DATASET_ROW]).filter((d) => (!id || d.id === id) && (!lifecycle || lifecycle.includes(String(d.lifecycle)))));
    }
    if (url.startsWith("https://api.openai.com/")) {
      state.openaiCalls += 1;
      state.openaiBody = JSON.parse(String(init?.body));
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs!()));
      await opts.onOpenAI?.();
      const refuse = (status: number, code = "x") => json({ error: { message: "upstream secret-ish detail", code } }, status);
      const modes = Array.isArray(opts.openai) ? opts.openai : [opts.openai ?? "ok"];
      switch (modes[Math.min(state.openaiCalls - 1, modes.length - 1)]) {
        case "http500": return refuse(500);
        case "http400": return refuse(400);
        case "http401": return refuse(401);
        case "http404": return refuse(404);
        case "http408": return refuse(408);
        case "http429": return refuse(429, "rate_limit_exceeded");
        case "quota": return refuse(429, "insufficient_quota");
        case "network": throw new TypeError("fetch failed: connect ECONNREFUSED");
        case "timeout": throw new DOMException("The operation timed out.", "TimeoutError");
        case "abort": throw new DOMException("This operation was aborted", "AbortError");
        case "incomplete":
          return json({ id: "r", object: "response", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, usage: { input_tokens: 8000, output_tokens: 16500 }, output: [] });
        case "refusal": return json({ id: "r", object: "response", status: "completed", usage: { input_tokens: 8000, output_tokens: 20 }, output: [] });
        case "not_json": return completed("not json at all SECRET-MODEL-TEXT");
        // Valid JSON the validator refuses: a comment on the reader's body.
        case "bad_report": return completed(JSON.stringify({ paragraphs: [...MODEL_OPENING.slice(0, 2), MODEL_OPENING[2].replace("The early weeks should feel manageable, even a little easy.", "Your frame is built for lifting, so the early weeks should feel manageable.")] }));
        default: return completed(JSON.stringify(opts.modelText ?? MODEL_REPLY));
      }
    }
    throw new Error(`unexpected network call in test: ${url}`);
  }) as typeof fetch;
  return { state, restore: () => void (globalThis.fetch = original) };
}

export type FakeOrder = {
  id: string;
  browserTokenHash: string;
  livemode: boolean;
  paymentStatus: "awaiting_payment" | "paid" | "expired" | "needs_review";
  entitlement: { state: "eligible" | "suspended" | "revoked"; reason: string | null } | null;
  refundedCents: number;
  disputed: boolean;
  snapshot: unknown;
  snapshotVersion: number;
  createdAt: number;
  report: {
    status: "generating" | "failed" | "complete";
    attempts: number;
    allowed: number;
    claimToken: string;
    leaseUntil: number;
    retryAfter: number | null;
    code: string | null;
    stored: FinishedReport | null;
  } | null;
};

export class FakeReports implements ReportRepository {
  orders: FakeOrder[] = [];
  claims = 0;
  completeCalls: FinishedReport[] = [];
  failCalls: FailedAttempt[] = [];
  /** Thrown by the next calls to `complete`, in order. */
  completeErrors: Error[] = [];
  failError: Error | null = null;
  viewError: Error | null = null;
  /** blueprint_order_browsers: extra browsers per order id, added by saved links. */
  linked = new Map<string, Set<string>>();
  clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  add(order: Partial<FakeOrder> & { browserTokenHash: string }): FakeOrder {
    const full: FakeOrder = {
      id: randomUUID(), livemode: false, paymentStatus: "paid", entitlement: { state: "eligible", reason: null }, refundedCents: 0,
      disputed: false, snapshot: frozenSnapshot(), snapshotVersion: 1, createdAt: this.clock() + this.orders.length, report: null, ...order,
    };
    this.orders.push(full);
    return full;
  }

  refund(order: FakeOrder, cents: number) {
    order.refundedCents = Math.max(order.refundedCents, cents);
    order.entitlement = order.refundedCents >= 500
      ? { state: "revoked", reason: "refunded" }
      : { state: "suspended", reason: "partially_refunded" };
  }

  dispute(order: FakeOrder) {
    order.disputed = true;
    order.entitlement = { state: "revoked", reason: "disputed" };
  }

  private find(owner: Owner, orderId: string | null) {
    const mine = this.orders.filter(
      (o) =>
        o.livemode === owner.livemode &&
        (o.browserTokenHash === owner.browserTokenHash || (this.linked.get(o.id)?.has(owner.browserTokenHash) ?? false)),
    );
    if (orderId) return mine.find((o) => o.id === orderId);
    return mine.sort((a, b) => Number(b.paymentStatus === "paid") - Number(a.paymentStatus === "paid") || b.createdAt - a.createdAt)[0];
  }

  private status(o: FakeOrder | undefined): ReportStatus {
    const as = (state: ReportState, extra: Partial<ReportStatus> = {}): ReportStatus => ({
      state, orderId: o?.id ?? null, retryAfterSeconds: null, report: null, schemaVersion: null, ...extra,
    });
    if (!o) return as("not_found");
    if (o.paymentStatus === "awaiting_payment") return as("confirming");
    if (o.paymentStatus === "expired") return as("not_paid");
    if (o.paymentStatus === "needs_review" || !o.entitlement) return as("review");
    if (o.entitlement.state === "revoked") return as("revoked");
    const r = o.report;
    if (r?.status === "complete") {
      const partial = o.entitlement.state === "suspended" && o.entitlement.reason === "partially_refunded" && o.refundedCents < 500 && !o.disputed;
      return o.entitlement.state === "eligible" || partial
        ? as("complete", { report: r.stored!.report, schemaVersion: r.stored!.schemaVersion })
        : as("review");
    }
    if (o.entitlement.state !== "eligible") return as("review");
    if (!r) return as("ready");
    if (r.status === "generating" && r.leaseUntil > this.clock()) return as("generating");
    if (r.attempts >= r.allowed) return as("exhausted");
    if (r.retryAfter !== null && r.retryAfter > this.clock()) {
      return as("cooldown", { retryAfterSeconds: Math.ceil((r.retryAfter - this.clock()) / 1000) });
    }
    return as("retry");
  }

  async addBrowser(orderId: string, browserTokenHash: string, livemode: boolean) {
    const o = this.orders.find((x) => x.id === orderId && x.livemode === livemode && x.paymentStatus === "paid");
    if (!o) return "not_found" as const;
    const set = this.linked.get(orderId) ?? new Set<string>();
    if (o.browserTokenHash === browserTokenHash || set.has(browserTokenHash)) return "already" as const;
    if (set.size >= 20) return "full" as const;
    set.add(browserTokenHash);
    this.linked.set(orderId, set);
    return "added" as const;
  }

  async view(owner: Owner, orderId: string | null) {
    if (this.viewError) throw this.viewError;
    return this.status(this.find(owner, orderId));
  }

  async claim(owner: Owner, orderId: string, leaseSeconds: number): Promise<ClaimResult> {
    const o = this.find(owner, orderId);
    const status = this.status(o);
    if (!o || (status.state !== "ready" && status.state !== "retry")) return { outcome: "refused", status };
    this.claims += 1;
    const attempts = (o.report?.attempts ?? 0) + 1;
    o.report = {
      status: "generating", attempts, allowed: o.report?.allowed ?? 2, claimToken: randomUUID(),
      leaseUntil: this.clock() + leaseSeconds * 1000, retryAfter: null, code: o.report?.code ?? null, stored: null,
    };
    return { outcome: "claimed", orderId: o.id, claimToken: o.report.claimToken, attempt: attempts, snapshot: o.snapshot, snapshotVersion: o.snapshotVersion };
  }

  async complete(f: FinishedReport) {
    this.completeCalls.push(f);
    const error = this.completeErrors.shift();
    if (error) throw error;
    const r = this.orders.find((o) => o.id === f.orderId)?.report;
    if (!r || r.claimToken !== f.claimToken) return "lost_claim" as const;
    if (r.status === "complete") return "already_stored" as const;
    if (r.status !== "generating") return "lost_claim" as const;
    r.status = "complete";
    r.stored = JSON.parse(JSON.stringify(f)) as FinishedReport;
    return "stored" as const;
  }

  async fail(f: FailedAttempt) {
    this.failCalls.push(f);
    if (this.failError) throw this.failError;
    const r = this.orders.find((o) => o.id === f.orderId)?.report;
    if (!r || r.claimToken !== f.claimToken || r.status !== "generating") return "lost_claim" as const;
    r.status = "failed";
    r.code = f.code;
    if (!f.counted) r.attempts -= 1;
    r.retryAfter = f.retryAfterSeconds > 0 ? this.clock() + f.retryAfterSeconds * 1000 : null;
    return "recorded" as const;
  }
}
