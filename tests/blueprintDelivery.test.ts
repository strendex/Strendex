// Paid Blueprint delivery: ownership, entitlement, one attempt at a time, and
// recovery. The real handlers and the real generation module run; Supabase and
// OpenAI are fakes. No network, no paid call.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";

import * as retiredReview from "../app/api/athlete-review/route";
import * as reportRoute from "../app/api/blueprint/report/route";
import ReportView from "../app/athlete-review/components/ReportView";
import BlueprintReport from "../app/athlete-review/components/blueprint-v2/BlueprintReport";
import {
  REPORT_ENDPOINT,
  deliveryNotice,
  fetchDelivery,
  interpretDelivery,
  startGeneration,
  type Delivery,
  type DeliveryState,
} from "../lib/athleteReview/deliveryClient";
import { aiTextModelSettings } from "../lib/athleteReview/modelSettings";
import { summaryLeadFor } from "../lib/blueprint/aiText/lead";
import { newToSides } from "../lib/blueprint/aiText/facts";
import { AI_TEXT_PROMPT_VERSION } from "../lib/blueprint/aiText/prompt";
import { isBlueprintV2Result, type BlueprintV2Result } from "../lib/blueprint/reportTypes";
import {
  FUNCTION_LIMIT_SECONDS,
  LATEST_MODEL_START_MS,
  LEASE_SECONDS,
  MAX_MODEL_CALLS,
  MIN_SECOND_CALL_MS,
  MODEL_DEADLINE_MS,
  SAVE_BACKOFF_MS,
  SAVE_TIMEOUT_MS,
  handleReportGet,
  handleReportPost,
  runGeneration,
  type GenerationDeps,
  type ReportStartDeps,
} from "../lib/server/blueprint/delivery";
import { SCORE_VERSION as LIVE_SCORE_VERSION, engineFor } from "../lib/scoring/core";
import { SOLD_SCORE_VERSIONS, canSellBlueprint, prepareBlueprint } from "../lib/server/blueprint/generateReport";
import { REPORT_STATES, createSupabaseReportRepository } from "../lib/server/blueprint/reportRepository";
import { SECURE_COOKIE_NAME, hashBrowserToken } from "../lib/server/payments/browserSession";
import { loadDeliveryConfig, loadGenerationConfig, type DeliveryConfig } from "../lib/server/payments/config";
import { readStoredSnapshot, type BlueprintSnapshot } from "../lib/server/payments/questionnaire";
import { reserveReviewAttempt } from "../lib/server/reviewCap";
import { createSupabaseScoreRepository } from "../lib/server/scoreRepository";
import { RETIRED_REVIEW_MESSAGE } from "../lib/server/retiredRoute";
import { fixtureResponse } from "./fixtures/blueprint";
import { DATASET, DATASET_ROW, FakeReports, MODEL_OPENING, MODEL_TEXT, fakeBackend, frozenSnapshot, rawBenchmark, validAnswers, type FakeOrder, type OpenAIMode } from "./helpers/blueprint";
import { modelledSnapshot } from "../scripts/lib/modelledDataset";
import { SCORE_VERSION } from "./helpers/v2";

const SITE = "https://strendex-blueprint-sandbox.vercel.app";
const CONFIG: DeliveryConfig = { supabaseRef: "rnifjhxnxopyrueakxpz", livemode: false, siteOrigin: SITE };
const TOKEN = "a".repeat(43);
const OTHER = "b".repeat(43);
const OWNER = { browserTokenHash: hashBrowserToken(TOKEN), livemode: false };
const UNKNOWN = "99999999-9999-4999-8999-999999999999";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

let lines: string[] = [];
beforeEach(() => {
  lines = [];
  for (const level of ["log", "warn", "error"] as const) mock.method(console, level, (l: unknown) => void lines.push(String(l)));
});
afterEach(() => mock.restoreAll());

function harness(opts: { openai?: OpenAIMode; cap?: number; clock?: () => number; datasets?: Record<string, unknown>[] } = {}) {
  const client = createClient("https://stub-project.supabase.co", "stub-service-role", { auth: { persistSession: false, autoRefreshToken: false } });
  const clock = opts.clock ?? Date.now;
  const reports = new FakeReports(clock);
  const order = reports.add({ browserTokenHash: OWNER.browserTokenHash });
  const generation: GenerationDeps = {
    reports,
    datasets: createSupabaseScoreRepository(client),
    reserveAttempt: () => reserveReviewAttempt(client, opts.cap ?? 10),
    openaiApiKey: "stub-openai",
    settings: aiTextModelSettings(undefined),
    now: clock,
    sleep: async () => {},
  };
  const work: Array<() => Promise<void>> = [];
  const deps: ReportStartDeps = {
    config: CONFIG, reports, generation, enforceRateLimit: async () => ({ ok: true }),
    schedule: (w) => void work.push(w),
  };
  return { reports, order, generation, deps, work, finish: async () => { for (const w of work.splice(0)) await w(); } };
}

const cookie = (token: string) => ({ cookie: `${SECURE_COOKIE_NAME}=${token}` });
const getRequest = (order?: string, token: string | null = TOKEN) =>
  new Request(`${SITE}${REPORT_ENDPOINT}${order ? `?order=${order}` : ""}`, { headers: token ? cookie(token) : {} });
const postRequest = (payload: unknown, headers: Record<string, string> = {}, token: string | null = TOKEN) =>
  new Request(`${SITE}${REPORT_ENDPOINT}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", origin: SITE, ...(token ? cookie(token) : {}), ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });

async function claimed(h: ReturnType<typeof harness>) {
  const claim = await h.reports.claim(OWNER, h.order.id, LEASE_SECONDS);
  assert.ok(claim.outcome === "claimed");
  return claim;
}

async function runOnce(h: ReturnType<typeof harness>, startedAt = h.reports.clock()) {
  await runGeneration(await claimed(h), h.generation, startedAt);
}

/** The stored v2 report of a finished order. */
function storedV2(h: ReturnType<typeof harness>): BlueprintV2Result {
  const report = h.order.report?.stored?.report;
  assert.ok(isBlueprintV2Result(report), "a v2 report is stored");
  return report;
}

// --- configuration --------------------------------------------------------------------

describe("selling, generating and reading are switched separately", () => {
  const staging = { NEXT_PUBLIC_SUPABASE_URL: "https://rnifjhxnxopyrueakxpz.supabase.co", BLUEPRINT_SITE_ORIGIN: SITE };
  const production = { NEXT_PUBLIC_SUPABASE_URL: "https://rgnwrlivldzqeaxhhvet.supabase.co", VERCEL_ENV: "production", BLUEPRINT_SITE_ORIGIN: "https://www.strendex.fit" };
  const on = { BLUEPRINT_GENERATION_ENABLED: "true", BLUEPRINT_OPENAI_API_KEY: "sk-fixture", ATHLETE_REVIEW_DAILY_CAP: "10" };

  it("reading needs no switch, no Stripe key and no OpenAI key", () => {
    assert.deepEqual(loadDeliveryConfig(staging), { ok: true, value: CONFIG });
    assert.deepEqual(loadDeliveryConfig({ ...staging, BLUEPRINT_CHECKOUT_ENABLED: "false", BLUEPRINT_GENERATION_ENABLED: "false" }), { ok: true, value: CONFIG });
    assert.equal(loadDeliveryConfig(production).ok, true);
  });

  it("reading still refuses an unknown or misplaced database, or a wrong site", () => {
    assert.equal(loadDeliveryConfig({ BLUEPRINT_SITE_ORIGIN: SITE }).ok, false);
    assert.equal(loadDeliveryConfig({ ...production, VERCEL_ENV: "preview" }).ok, false);
    assert.equal(loadDeliveryConfig({ ...production, BLUEPRINT_SITE_ORIGIN: SITE }).ok, false);
    assert.equal(loadDeliveryConfig({ ...staging, BLUEPRINT_SITE_ORIGIN: undefined }).ok, false);
  });

  it("generation fails closed on every missing or invalid setting, the daily cap included", () => {
    assert.deepEqual(loadGenerationConfig(on), { ok: true, value: { openaiApiKey: "sk-fixture", dailyCap: 10 } });
    const reason = (env: Record<string, string | undefined>) => { const r = loadGenerationConfig({ ...on, ...env }); return r.ok ? "on" : r.reason; };
    assert.equal(reason({ BLUEPRINT_GENERATION_ENABLED: undefined }), "generation_disabled");
    assert.equal(reason({ BLUEPRINT_GENERATION_ENABLED: "1" }), "generation_disabled");
    assert.equal(reason({ BLUEPRINT_OPENAI_API_KEY: "  " }), "openai_key_missing");
    assert.equal(reason({ ATHLETE_REVIEW_DAILY_CAP: undefined }), "daily_cap_unset");
    assert.equal(reason({ ATHLETE_REVIEW_DAILY_CAP: "0" }), "daily_cap_disabled");
    for (const bad of ["", "lots", "-1", "1.5"]) assert.equal(reason({ ATHLETE_REVIEW_DAILY_CAP: bad }), "daily_cap_invalid");
  });
});

describe("the key older unpaid endpoints read is never used", () => {
  it("OPENAI_API_KEY does not switch generation on, and no source reads it", () => {
    const r = loadGenerationConfig({ BLUEPRINT_GENERATION_ENABLED: "true", OPENAI_API_KEY: "sk-fixture", ATHLETE_REVIEW_DAILY_CAP: "10" });
    assert.deepEqual(r, { ok: false, reason: "openai_key_missing" });
    for (const dir of ["../app", "../lib", "../components"]) {
      for (const f of readdirSync(new URL(dir, import.meta.url), { recursive: true, encoding: "utf8" })) {
        if (/\.tsx?$/.test(f)) assert.doesNotMatch(read(`${dir}/${f}`), /env(\.|\[["'])OPENAI_API_KEY/, f);
      }
    }
  });
});

describe("the execution limit, the lease and the time budget agree", () => {
  it("the route's limit is Vercel Hobby's 300 seconds, and everything fits inside it", () => {
    assert.equal(FUNCTION_LIMIT_SECONDS, 300);
    assert.match(read("../app/api/blueprint/report/route.ts"), new RegExp(`export const maxDuration = ${FUNCTION_LIMIT_SECONDS};`));
    assert.match(read("../app/api/blueprint/report/route.ts"), /schedule: \(work\) => after\(work\)/);
    const { timeoutMs } = aiTextModelSettings(undefined);
    assert.equal(MAX_MODEL_CALLS, 1, "one call: the buyer is waiting");
    assert.ok(MODEL_DEADLINE_MS <= 11_000, "the model is done within 11 s of the request, so the buyer waits about 12");
    assert.ok(timeoutMs <= MODEL_DEADLINE_MS);
    assert.ok(MODEL_DEADLINE_MS - LATEST_MODEL_START_MS >= 8_000, "a call that starts gets at least 8 s");
    assert.ok(MIN_SECOND_CALL_MS > 0);
    const saving = SAVE_BACKOFF_MS.reduce((sum, wait) => sum + wait + SAVE_TIMEOUT_MS, 0) + SAVE_TIMEOUT_MS;
    assert.ok(MODEL_DEADLINE_MS + saving < FUNCTION_LIMIT_SECONDS * 1000, `${MODEL_DEADLINE_MS + saving} ms`);
  });
  it("the lease outlives the function, so a running attempt is never claimed twice; the database insists", () => {
    assert.ok(LEASE_SECONDS > FUNCTION_LIMIT_SECONDS);
    assert.match(read("../migrations/20261125_01_blueprint_reports.sql"), /p_lease_seconds < 301/);
  });
});

// --- reading --------------------------------------------------------------------------

describe("GET /api/blueprint/report", () => {
  it("another browser's order, an unknown order, a malformed id and no cookie are indistinguishable", async () => {
    const h = harness();
    const bodies = new Set<string>();
    for (const req of [
      getRequest(h.order.id, OTHER), getRequest(UNKNOWN), getRequest("nope"), getRequest(h.order.id, null), getRequest(undefined, OTHER),
      new Request(`${SITE}${REPORT_ENDPOINT}?order=${h.order.id}&order=${UNKNOWN}`, { headers: cookie(TOKEN) }),
      new Request(`${SITE}${REPORT_ENDPOINT}?order=${h.order.id}`, { headers: { cookie: `${SECURE_COOKIE_NAME}=${TOKEN}; ${SECURE_COOKIE_NAME}=${OTHER}` } }),
    ]) {
      const res = await handleReportGet(req, h.deps);
      assert.equal(res.status, 404);
      assert.equal(res.headers.get("set-cookie"), null);
      assert.equal(res.headers.get("cache-control"), "no-store");
      bodies.add(await res.text());
    }
    assert.deepEqual([...bodies], ['{"state":"not_found"}']);
  });

  it("a live-mode order is not reachable from a test-mode deployment", async () => {
    const h = harness();
    h.order.livemode = true;
    assert.equal((await handleReportGet(getRequest(h.order.id), h.deps)).status, 404);
  });

  it("opens the browser's newest paid order without an id, which is how the existing test order is reached", async () => {
    const h = harness();
    h.reports.add({ browserTokenHash: OWNER.browserTokenHash, paymentStatus: "expired", entitlement: null });
    const res = await handleReportGet(getRequest(), h.deps);
    assert.deepEqual(await res.json(), { state: "ready", orderId: h.order.id, retryAfterSeconds: null });
    const renewed = res.headers.get("set-cookie") ?? "";
    assert.match(renewed, new RegExp(`^${SECURE_COOKIE_NAME}=${TOKEN}; `), "the same token, renewed");
    for (const attribute of ["Path=/", "Max-Age=34560000", "HttpOnly", "SameSite=Lax", "Secure"]) assert.ok(renewed.includes(attribute), attribute);
    assert.doesNotMatch(renewed, /Domain=/i);
  });

  it("starts nothing, whatever the state", async () => {
    const h = harness();
    await handleReportGet(getRequest(h.order.id), h.deps);
    assert.equal(h.reports.claims, 0);
    assert.equal(h.work.length, 0);
  });

  it("a database failure is a retryable 503, not a lost order", async () => {
    const h = harness();
    h.reports.viewError = new Error("down");
    const res = await handleReportGet(getRequest(h.order.id), h.deps);
    assert.deepEqual([res.status, await res.json()], [503, { state: "unavailable" }]);
  });

  async function finished() {
    const h = harness();
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.equal(h.order.report?.status, "complete");
    const state = async () => ((await (await handleReportGet(getRequest(h.order.id), h.deps)).json()) as { state: string; result?: unknown });
    return { ...h, state };
  }

  it("a finished v2 report is returned whole, and renders in the v2 report", async () => {
    const h = await finished();
    const body = await h.state();
    assert.equal(body.state, "complete");
    assert.deepEqual(body.result, h.order.report!.stored!.report);
    assert.ok(isBlueprintV2Result(body.result));
    assert.equal(interpretDelivery(body).result, body.result);
    const html = renderToStaticMarkup(createElement(BlueprintReport, { result: body.result }));
    assert.ok(html.includes("All 8 weeks at a glance") && html.includes(MODEL_OPENING[0]));
  });

  it("an original (ar-v11) report already stored is still returned, and renders in the existing report view", async () => {
    const h = await finished();
    const legacy = fixtureResponse();
    h.order.report!.stored!.report = JSON.parse(JSON.stringify(legacy));
    const body = await h.state();
    assert.equal(body.state, "complete");
    assert.deepEqual(body.result, legacy);
    const result = interpretDelivery(body).result;
    assert.ok(result && !isBlueprintV2Result(result));
    assert.match(renderToStaticMarkup(createElement(ReportView, { result })), /Your Performance Blueprint/);
  });

  it("stays readable after the score version, the questions or the switches move on", async () => {
    const h = await finished();
    h.order.snapshot = { no: "longer valid" };
    h.deps.generation = null;
    assert.equal((await h.state()).state, "complete");
  });

  it("a full refund or a dispute stops access, with no report in the answer", async () => {
    for (const reverse of [(h: Awaited<ReturnType<typeof finished>>) => h.reports.refund(h.order, 500), (h: Awaited<ReturnType<typeof finished>>) => h.reports.dispute(h.order)]) {
      const h = await finished();
      reverse(h);
      const body = await h.state();
      assert.equal(body.state, "revoked");
      assert.equal(body.result, undefined);
    }
  });

  it("a partial refund keeps a finished report, but any other suspension does not", async () => {
    const h = await finished();
    h.reports.refund(h.order, 200);
    assert.equal((await h.state()).state, "complete");
    h.order.entitlement = { state: "suspended", reason: "manual_review" };
    const body = await h.state();
    assert.equal(body.state, "review");
    assert.equal(body.result, undefined);
  });

  it("a report stored in a shape this code does not know is held, not half rendered", async () => {
    const h = await finished();
    h.order.report!.stored!.schemaVersion = 2;
    assert.equal((await h.state()).state, "review");
    for (const report of [{ format: "blueprint_v3" }, { ...storedV2(h), plan: null }, { report: {} }]) {
      const again = await finished();
      again.order.report!.stored!.report = report;
      assert.equal((await again.state()).state, "review");
    }
    assert.match(lines.join("\n"), /schema_mismatch/);
  });
});

// --- starting -------------------------------------------------------------------------

describe("POST /api/blueprint/report", () => {
  it("takes an order id and nothing else: no answers, benchmark or status from the browser", async () => {
    const h = harness();
    const order = h.order.id;
    for (const payload of [
      {}, { order: "nope" }, { order: 1 }, [], "null", "{", { order, answers: {} }, { order, benchmark: {} }, { order, snapshot: {} },
      { order, paid: true }, { order, claim_token: UNKNOWN },
    ]) {
      const res = await handleReportPost(postRequest(payload), h.deps);
      assert.equal(res.status, 400, JSON.stringify(payload));
    }
    assert.equal((await handleReportPost(postRequest({ order, pad: "x".repeat(2000) }), h.deps)).status, 413);
    assert.equal(h.reports.claims, 0);
  });

  it("refuses another site and a simple cross-site content type", async () => {
    const h = harness();
    const order = h.order.id;
    assert.equal((await handleReportPost(postRequest({ order }, { origin: "https://evil.example" }), h.deps)).status, 403);
    assert.equal((await handleReportPost(postRequest({ order }, { "sec-fetch-site": "cross-site" }), h.deps)).status, 403);
    assert.equal((await handleReportPost(postRequest({ order }, { "Content-Type": "text/plain" }), h.deps)).status, 415);
    assert.equal(h.reports.claims, 0);
  });

  it("another browser cannot start an order it knows the id of", async () => {
    const h = harness();
    for (const token of [OTHER, null]) {
      const res = await handleReportPost(postRequest({ order: h.order.id }, {}, token), h.deps);
      assert.deepEqual([res.status, await res.json()], [404, { state: "not_found" }]);
    }
    assert.equal(h.reports.claims, 0);
  });

  it("needs a paid, eligible order", async () => {
    const cases: Array<[string, (h: ReturnType<typeof harness>) => void, string]> = [
      ["unpaid", (h) => { h.order.paymentStatus = "awaiting_payment"; h.order.entitlement = null; }, "confirming"],
      ["expired", (h) => { h.order.paymentStatus = "expired"; h.order.entitlement = null; }, "not_paid"],
      ["needs review", (h) => { h.order.paymentStatus = "needs_review"; h.order.entitlement = null; }, "review"],
      ["no entitlement", (h) => { h.order.entitlement = null; }, "review"],
      ["partially refunded", (h) => h.reports.refund(h.order, 200), "review"],
      ["refunded", (h) => h.reports.refund(h.order, 500), "revoked"],
      ["disputed", (h) => h.reports.dispute(h.order), "revoked"],
    ];
    for (const [label, change, state] of cases) {
      const h = harness();
      change(h);
      const res = await handleReportPost(postRequest({ order: h.order.id }), h.deps);
      assert.deepEqual([res.status, ((await res.json()) as { state: string }).state], [409, state], label);
      assert.equal(h.work.length, 0, label);
      assert.equal(h.reports.claims, 0, label);
    }
  });

  it("with generation off, it uses nothing up, and the order can start later", async () => {
    const h = harness();
    const generation = h.deps.generation;
    h.deps.generation = null;
    const res = await handleReportPost(postRequest({ order: h.order.id }), h.deps);
    assert.deepEqual([res.status, await res.json()], [503, { state: "unavailable" }]);
    assert.equal(h.reports.claims, 0);
    h.deps.generation = generation;
    assert.equal((await handleReportPost(postRequest({ order: h.order.id }), h.deps)).status, 202);
  });

  it("rate limits before claiming", async () => {
    const h = harness();
    h.deps.enforceRateLimit = async () => ({ ok: false, reason: "slow down", bucket: "minute" });
    assert.equal((await handleReportPost(postRequest({ order: h.order.id }), h.deps)).status, 429);
    assert.equal(h.reports.claims, 0);
  });

  it("12 requests at once start exactly one attempt and make exactly one model call", async () => {
    const h = harness();
    const b = fakeBackend();
    try {
      const responses = await Promise.all(Array.from({ length: 12 }, () => handleReportPost(postRequest({ order: h.order.id }), h.deps)));
      for (const r of responses) assert.equal(r.status, 202);
      assert.equal(h.reports.claims, 1);
      assert.equal(h.work.length, 1);
      await h.finish();
      assert.equal(b.state.openaiCalls, 1);
      // Every later request reads the finished report. Nothing is generated again.
      const again = await handleReportPost(postRequest({ order: h.order.id }), h.deps);
      assert.deepEqual([again.status, ((await again.json()) as { state: string }).state], [200, "complete"]);
      await h.finish();
      assert.equal(b.state.openaiCalls, 1);
      assert.equal(h.reports.completeCalls.length, 1);
    } finally { b.restore(); }
  });

  it("answers before the work is done, so a slow model never holds the connection", async () => {
    const h = harness();
    const res = await handleReportPost(postRequest({ order: h.order.id }), h.deps);
    assert.deepEqual(await res.json(), { state: "generating", orderId: h.order.id });
    assert.equal(h.order.report?.status, "generating");
  });

  it("gives the attempt back if the work could not be scheduled", async () => {
    const h = harness();
    h.deps.schedule = () => { throw new Error("outside a request"); };
    assert.equal((await handleReportPost(postRequest({ order: h.order.id }), h.deps)).status, 503);
    assert.deepEqual([h.order.report?.status, h.order.report?.attempts], ["failed", 0]);
  });
});

// --- one attempt ----------------------------------------------------------------------

describe("an attempt uses the order's own snapshot and nothing else", () => {
  it("sends the stored questionnaire, and stores the v2 report with its provenance", async () => {
    const h = harness();
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.equal(b.state.openaiCalls, 1);
    const stored = h.order.report!.stored!;
    assert.deepEqual(
      [stored.schemaVersion, stored.model, stored.promptVersion, stored.datasetVersionId, stored.scoreVersion, stored.inputTokens, stored.outputTokens],
      [1, "gpt-6-astra", AI_TEXT_PROMPT_VERSION, DATASET, SCORE_VERSION, 8000, 5000],
    );
    const report = storedV2(h);
    assert.deepEqual({ summary: report.aiText.summary, why: report.aiText.why, opening: report.aiText.opening }, { summary: null, why: null, opening: MODEL_OPENING });
    assert.equal(report.aiText.summaryLead, summaryLeadFor(report.diagnosis, newToSides((h.order.snapshot as BlueprintSnapshot).answers)), "the lead is written in code");
    assert.deepEqual(report.meta, {
      model: "gpt-6-astra", promptVersion: AI_TEXT_PROMPT_VERSION, datasetVersionId: DATASET, scoreVersion: SCORE_VERSION, aiTextSource: "model",
    });
    assert.ok(Buffer.byteLength(JSON.stringify(stored.report)) < 131072);
  });

  const tampered: Array<[string, (o: FakeOrder) => void]> = [
    ["a changed answer that no longer validates", (o) => { (o.snapshot as { answers: Record<string, unknown> }).answers.primaryGoal = "free_money"; }],
    ["an extra field", (o) => { (o.snapshot as Record<string, unknown>).extra = 1; }],
    ["a missing benchmark", (o) => { delete (o.snapshot as Record<string, unknown>).benchmark; }],
    ["a run that does not convert to the scored time", (o) => { (o.snapshot as { benchmark: { run: { seconds: number } } }).benchmark.run.seconds = 5400; }],
    ["another snapshot version", (o) => { o.snapshotVersion = 2; }],
    ["no snapshot", (o) => { o.snapshot = null; }],
  ];
  for (const [label, change] of tampered) {
    it(`${label}: no model call, and the purchase keeps its attempt`, async () => {
      const h = harness();
      change(h.order);
      const b = fakeBackend();
      try { await runOnce(h); } finally { b.restore(); }
      assert.equal(b.state.openaiCalls, 0);
      assert.equal(b.state.capHits, 0);
      assert.deepEqual([h.order.report?.code, h.order.report?.attempts], ["snapshot_unreadable", 0]);
      assert.equal(h.order.entitlement?.state, "eligible");
    });
  }

  it("a snapshot round-trips through storage unchanged", () => {
    const snapshot = frozenSnapshot();
    assert.deepEqual(readStoredSnapshot(1, JSON.parse(JSON.stringify(snapshot))), snapshot);
  });
});

describe("nothing is built or sent unless the score and plan can be reproduced", () => {
  const unsent: Array<[string, Parameters<typeof fakeBackend>[0], Parameters<typeof harness>[0], string, (o: FakeOrder) => void]> = [
    ["an unknown dataset", { datasets: [] }, {}, "dataset_missing", () => {}],
    ["a draft dataset", { datasets: [{ ...DATASET_ROW, lifecycle: "draft" }] }, {}, "dataset_missing", () => {}],
    ["a corrupt dataset", { datasets: [{ ...DATASET_ROW, dataset_hash: "0".repeat(64) }] }, {}, "dataset_unusable", () => {}],
    ["a score version this code cannot reproduce", {}, {}, "score_version_unsupported", (o) => { o.snapshot = frozenSnapshot(rawBenchmark({ score_version: "1.0.0" })); }],
  ];
  for (const [label, backend, opts, code, change] of unsent) {
    it(`${label}: no call, no attempt used, and a wait before the next`, async () => {
      const h = harness(opts);
      change(h.order);
      const b = fakeBackend(backend);
      try { await runOnce(h); } finally { b.restore(); }
      assert.equal(b.state.openaiCalls, 0);
      assert.deepEqual([h.order.report?.status, h.order.report?.code, h.order.report?.attempts], ["failed", code, 0]);
      const view = await h.reports.view(OWNER, h.order.id);
      assert.equal(view.state, "cooldown");
      assert.ok((view.retryAfterSeconds ?? 0) > 0);
      assert.equal(h.order.entitlement?.state, "eligible");
    });
  }

  it("a database error reading the dataset is ours: no call, attempt given back", async () => {
    const h = harness();
    h.generation.datasets = { loadDatasetVersion: async () => { throw new Error("connection reset"); } };
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.equal(b.state.openaiCalls, 0);
    assert.deepEqual([h.order.report?.code, h.order.report?.attempts], ["internal", 0]);
  });

  it("a plan the engine cannot build is our fault: no call, attempt given back, and loud", async () => {
    const h = harness();
    h.generation.buildPlan = () => { throw new Error("engine bug"); };
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.deepEqual([b.state.openaiCalls, b.state.capHits], [0, 0]);
    assert.deepEqual([h.order.report?.status, h.order.report?.code, h.order.report?.attempts], ["failed", "plan_failed", 0]);
    assert.match(lines.join("\n"), /"level":"error".*plan_failed/);
  });
});

describe("no usable model call: the customer gets the template text at once", () => {
  const noCall: Array<[string, Parameters<typeof fakeBackend>[0], Parameters<typeof harness>[0], string, boolean]> = [
    ["the daily cap", { capStart: 10 }, { cap: 10 }, "daily_cap_reached", false],
    ["a failing cap counter", { capMode: "error" }, {}, "daily_cap_counter_failed", true],
    ["a nonsense cap counter", { capMode: "garbage" }, {}, "daily_cap_counter_failed", true],
  ];
  for (const [label, backend, opts, code, loud] of noCall) {
    it(`${label}: no call, and the report is stored with the template text`, async () => {
      const h = harness(opts);
      const b = fakeBackend(backend);
      try { await runOnce(h); } finally { b.restore(); }
      assert.equal(b.state.openaiCalls, 0);
      assert.deepEqual([h.order.report?.status, h.order.report?.attempts], ["complete", 1]);
      const report = storedV2(h);
      assert.deepEqual([report.meta.aiTextSource, report.meta.model, h.reports.completeCalls[0].model], ["template", "none", "none"]);
      assert.ok(report.aiText.summaryLead && report.aiText.summary && report.aiText.why);
      assert.match(lines.join("\n"), new RegExp(`ai_text_template.*${code}`));
      assert.equal(/"level":"error".*ai_text_unavailable/.test(lines.join("\n")), loud);
    });
  }

  it("too little time left to start: no call, template text", async () => {
    const h = harness({ clock: () => 1_000_000 });
    const b = fakeBackend();
    try { await runOnce(h, 1_000_000 - LATEST_MODEL_START_MS - 1); } finally { b.restore(); }
    assert.deepEqual([b.state.openaiCalls, b.state.capHits], [0, 0]);
    assert.deepEqual([h.order.report?.status, storedV2(h).meta.aiTextSource], ["complete", "template"]);
    assert.match(lines.join("\n"), /late_start/);
  });
});

describe("one model call per order, and the customer always gets a report", () => {
  // A refusal (4xx) is an outage worth an error; anything else is a hiccup worth a warning.
  const refused: Array<[OpenAIMode, string]> = [
    ["http400", "openai_400"],
    ["http401", "openai_401"],
    ["http404", "openai_404"],
    ["http429", "openai_429"],
    ["quota", "openai_429_quota"],
  ];
  for (const [mode, code] of refused) {
    it(`${mode}: one call, the template at once, and an error naming the cause`, async () => {
      const h = harness();
      const b = fakeBackend({ openai: mode });
      try { await runOnce(h); } finally { b.restore(); }
      assert.equal(b.state.openaiCalls, 1);
      assert.deepEqual([h.reports.completeCalls.length, h.reports.failCalls.length], [1, 0]);
      assert.deepEqual([h.order.report?.status, h.order.report?.attempts, storedV2(h).meta.aiTextSource], ["complete", 1, "template"]);
      assert.equal(storedV2(h).meta.model, "gpt-6-astra");
      assert.match(lines.join("\n"), new RegExp(`"level":"error".*"ai_text_unavailable_${code}"`));
      assert.equal(h.order.entitlement?.state, "eligible");
    });
  }

  // [mode, tokens recorded per call]
  const repeated: Array<[OpenAIMode, string, boolean]> = [
    ["http408", "openai_408", false],
    ["http500", "openai_500", false],
    ["network", "openai_unreachable", false],
    ["timeout", "openai_timeout", false],
    ["abort", "openai_timeout", false],
    ["incomplete", "incomplete", true],
    ["refusal", "empty_or_refused", true],
    ["not_json", "invalid_json", true],
    ["bad_report", "text_invalid/mentions_body", true],
  ];
  for (const [mode, code, tokens] of repeated) {
    it(`${mode}: exactly one call, then the template text, with what it cost`, async () => {
      const h = harness();
      const b = fakeBackend({ openai: mode });
      try { await runOnce(h); } finally { b.restore(); }
      assert.equal(b.state.openaiCalls, 1);
      assert.equal(b.state.capHits, 1);
      assert.deepEqual([h.order.report?.status, h.order.report?.attempts, storedV2(h).meta.aiTextSource], ["complete", 1, "template"]);
      const stored = h.order.report!.stored!;
      assert.equal(stored.outputTokens > 0, tokens, "what the call cost is recorded when known");
      if (tokens) assert.equal(stored.inputTokens, 8000);
      assert.match(lines.join("\n"), new RegExp(`"level":"warn".*ai_text_template.*"reason":"${code.replace("/", "\\/")}"`));
      assert.doesNotMatch(lines.join("\n"), /ai_text_unavailable/, "a validator or provider hiccup is not an outage");
    });
  }

  it("never a second call, even when it would have worked: the template instead", async () => {
    const h = harness();
    const b = fakeBackend({ openai: ["bad_report", "ok"] });
    try { await runOnce(h); } finally { b.restore(); }
    assert.deepEqual([b.state.openaiCalls, b.state.capHits], [1, 1]);
    assert.equal(storedV2(h).meta.aiTextSource, "template");
  });

  it("the call gets what is left of the model window, never more than the settings' timeout", async () => {
    const seen: number[] = [];
    const original = AbortSignal.timeout.bind(AbortSignal);
    mock.method(AbortSignal, "timeout", (ms: number) => { seen.push(ms); return original(ms); });
    for (const late of [0, 2_500]) {
      const h = harness({ clock: () => 1_000_000 });
      const b = fakeBackend();
      try { await runOnce(h, 1_000_000 - late); } finally { b.restore(); }
      assert.equal(storedV2(h).meta.aiTextSource, "model");
    }
    const { timeoutMs } = aiTextModelSettings(undefined);
    assert.deepEqual(seen.filter((ms) => ms <= MODEL_DEADLINE_MS), [Math.min(timeoutMs, MODEL_DEADLINE_MS), MODEL_DEADLINE_MS - 2_500]);
  });

  it("an unexpected error once a call may have been made ends the calls, and still delivers", async () => {
    const h = harness();
    h.generation.settings = { ...h.generation.settings, get timeoutMs(): number { throw new Error("bug"); } };
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.deepEqual([h.order.report?.status, storedV2(h).meta.aiTextSource], ["complete", "template"]);
    assert.match(lines.join("\n"), /internal_after_send/);
  });

  it("every later request reads the finished report: an order never makes a second call", async () => {
    const h = harness();
    const b = fakeBackend({ openai: "bad_report" });
    try {
      for (let i = 0; i < 5; i += 1) { await handleReportPost(postRequest({ order: h.order.id }), h.deps); await h.finish(); }
      assert.equal(b.state.openaiCalls, 1);
    } finally { b.restore(); }
    assert.equal((await h.reports.view(OWNER, h.order.id)).state, "complete");
    assert.deepEqual([h.order.report?.attempts, h.reports.completeCalls.length], [1, 1]);
    assert.equal(h.order.entitlement?.state, "eligible");
  });

  it("a later claim (after an interruption or a failed save) uses the template and calls nothing", async () => {
    const h = harness();
    h.reports.completeErrors = Array.from({ length: SAVE_BACKOFF_MS.length }, () => new Error("down"));
    const b = fakeBackend();
    try {
      await runOnce(h);
      assert.deepEqual([h.order.report?.code, h.order.report?.attempts, b.state.openaiCalls], ["save_failed", 1, 1]);
      await runOnce(h);
    } finally { b.restore(); }
    assert.deepEqual([b.state.openaiCalls, b.state.capHits], [1, 1], "no call on the second claim");
    assert.deepEqual([h.order.report?.status, h.order.report?.attempts, storedV2(h).meta.aiTextSource], ["complete", 2, "template"]);
    assert.match(lines.join("\n"), /later_claim/);
  });

  it("logs fixed codes only: no answers, ids, model text, provider text or keys", async () => {
    for (const mode of ["http500", "not_json", "bad_report", "quota", "ok"] as const) {
      const h = harness();
      const b = fakeBackend({ openai: mode });
      try { await handleReportPost(postRequest({ order: h.order.id }), h.deps); await h.finish(); } finally { b.restore(); }
      for (const secret of [h.order.id, TOKEN, OWNER.browserTokenHash, "secret-ish", "SECRET-MODEL-TEXT", "stub-openai", "Test answer"]) {
        assert.ok(!lines.join("\n").includes(secret), `${mode}: ${secret}`);
      }
    }
    assert.ok(lines.some((l) => l.includes("text_invalid/mentions_body")));
    assert.ok(lines.some((l) => l.includes('"source":"model"')) && lines.some((l) => l.includes('"source":"template"')));
  });
});

describe("interruption and recovery", () => {
  it("a killed function never leaves the order generating for ever: the lease ends it and a tap retries", async () => {
    let at = 5_000_000;
    const h = harness({ clock: () => at });
    assert.equal((await handleReportPost(postRequest({ order: h.order.id }), h.deps)).status, 202);
    h.work.length = 0; // The platform killed it: the work never runs.

    at += FUNCTION_LIMIT_SECONDS * 1000;
    assert.equal((await h.reports.view(OWNER, h.order.id)).state, "generating");
    assert.equal((await handleReportPost(postRequest({ order: h.order.id }), h.deps)).status, 202);
    assert.equal(h.work.length, 0, "not claimable while the lease holds");

    at += (LEASE_SECONDS - FUNCTION_LIMIT_SECONDS) * 1000 + 1;
    assert.equal((await h.reports.view(OWNER, h.order.id)).state, "retry");
    const b = fakeBackend();
    try { await handleReportPost(postRequest({ order: h.order.id }), h.deps); await h.finish(); } finally { b.restore(); }
    assert.deepEqual([h.order.report?.status, h.order.report?.attempts], ["complete", 2]);
    // The first claim may have made its calls before it was killed.
    assert.deepEqual([b.state.openaiCalls, storedV2(h).meta.aiTextSource], [0, "template"]);
  });

  it("two interruptions end in a stated dead end, not in generating", async () => {
    let at = 5_000_000;
    const h = harness({ clock: () => at });
    for (let i = 0; i < 2; i += 1) {
      await handleReportPost(postRequest({ order: h.order.id }), h.deps);
      h.work.length = 0;
      at += LEASE_SECONDS * 1000 + 1;
    }
    assert.equal((await h.reports.view(OWNER, h.order.id)).state, "exhausted");
    assert.equal(h.order.entitlement?.state, "eligible");
  });

  it("a late writer whose claim was replaced changes nothing", async () => {
    let at = 5_000_000;
    const h = harness({ clock: () => at });
    const first = await claimed(h);
    at += LEASE_SECONDS * 1000 + 1;
    const second = await claimed(h);
    const b = fakeBackend();
    try {
      await runGeneration(first, h.generation, at);
      assert.equal(h.order.report?.status, "generating", "the second attempt still owns the order");
      await runGeneration(second, h.generation, at);
    } finally { b.restore(); }
    assert.equal(h.order.report?.stored?.claimToken, second.claimToken);
    assert.match(lines.join("\n"), /lost_claim/);
  });

  it("a brief database error while saving does not waste the report", async () => {
    const h = harness();
    h.reports.completeErrors = [new Error("reset"), new Error("reset"), new Error("reset")];
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.equal(b.state.openaiCalls, 1);
    assert.equal(h.reports.completeCalls.length, 4);
    assert.equal(h.order.report?.status, "complete");
  });

  it("if saving keeps failing, the attempt is recorded as failed and one is left", async () => {
    const h = harness();
    h.reports.completeErrors = Array.from({ length: SAVE_BACKOFF_MS.length }, () => new Error("down"));
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.deepEqual([h.order.report?.code, h.order.report?.attempts], ["save_failed", 1]);
    assert.equal(h.reports.failCalls[0].outputTokens, 5000);
    assert.equal((await h.reports.view(OWNER, h.order.id)).state, "retry");
  });

  it("if even the failure cannot be recorded, the lease still ends it, and nothing throws", async () => {
    let at = 5_000_000;
    const h = harness({ clock: () => at });
    h.reports.completeErrors = Array.from({ length: SAVE_BACKOFF_MS.length }, () => new Error("down"));
    h.reports.failError = new Error("down");
    const b = fakeBackend();
    try { await runOnce(h); } finally { b.restore(); }
    assert.equal(h.order.report?.status, "generating");
    at += LEASE_SECONDS * 1000 + 1;
    assert.equal((await h.reports.view(OWNER, h.order.id)).state, "retry");
  });
});

describe("a refund while the report is being written", () => {
  for (const [label, reverse, state] of [
    ["full refund", (h: ReturnType<typeof harness>) => h.reports.refund(h.order, 500), "revoked"],
    ["dispute", (h: ReturnType<typeof harness>) => h.reports.dispute(h.order), "revoked"],
    ["partial refund", (h: ReturnType<typeof harness>) => h.reports.refund(h.order, 200), "complete"],
  ] as const) {
    it(`${label}: the paid-for report is stored, and delivery answers ${state}`, async () => {
      const h = harness();
      const b = fakeBackend({ onOpenAI: () => reverse(h) });
      try { await runOnce(h); } finally { b.restore(); }
      assert.equal(h.order.report?.status, "complete");
      const body = (await (await handleReportGet(getRequest(h.order.id), h.deps)).json()) as { state: string; result?: unknown };
      assert.equal(body.state, state);
      assert.equal(body.result !== undefined, state === "complete");
    });
  }

  it("a partial refund after a failed attempt blocks the retry", async () => {
    const h = harness();
    h.reports.completeErrors = Array.from({ length: SAVE_BACKOFF_MS.length }, () => new Error("down"));
    const b = fakeBackend();
    try {
      await runOnce(h);
      assert.equal(h.order.report?.code, "save_failed");
      h.reports.refund(h.order, 200);
      const res = await handleReportPost(postRequest({ order: h.order.id }), h.deps);
      assert.deepEqual([res.status, ((await res.json()) as { state: string }).state], [409, "review"]);
      assert.equal(b.state.openaiCalls, 1);
    } finally { b.restore(); }
  });
});

// --- sold versions --------------------------------------------------------------------

describe("a score version change cannot silently strand a paid order", () => {
  const datasets = (version: string) => ({
    loadDatasetVersion: async () => ({
      datasetVersionId: DATASET, label: "x", kind: "legacy_mixed_provisional" as const, scoreVersion: version,
      strengthReference: DATASET_ROW.strength_reference, enduranceReference: DATASET_ROW.endurance_reference,
      eligibleSampleSize: DATASET_ROW.eligible_sample_size, confidence: DATASET_ROW.confidence, datasetHash: DATASET_ROW.dataset_hash,
    }),
  });

  it("the current version is listed, and every version ever sold can still be generated", async () => {
    assert.ok(SOLD_SCORE_VERSIONS.includes(LIVE_SCORE_VERSION), "add the new version to SOLD_SCORE_VERSIONS");
    assert.ok(SOLD_SCORE_VERSIONS.includes("2.0.0"), "2.0.0 has been sold: never remove it");
    const orders: Record<string, [Record<string, unknown>, unknown]> = {
      "2.0.0": [{}, datasets("2.0.0")],
      "3.0.0": [
        { sex: "male", endurance_seconds: engineFor("3.0.0").runToStored(6900, "half") },
        { loadDatasetVersion: async () => modelledSnapshot(DATASET) },
      ],
    };
    for (const version of SOLD_SCORE_VERSIONS) {
      assert.ok(orders[version], `add an example ${version} order here`);
      const [fields, loader] = orders[version];
      const r = await prepareBlueprint(frozenSnapshot(rawBenchmark({ score_version: version, ...fields })), loader as never);
      assert.equal(r.ok, true, `${version} was sold, so prepareBlueprint must still generate it`);
    }
  });

  it("if it happens anyway it is loud, uses no attempt, and recovers once the code supports it", async () => {
    let at = 5_000_000;
    const h = harness({ clock: () => at });
    const good = h.order.snapshot;
    h.order.snapshot = frozenSnapshot(rawBenchmark({ score_version: "1.0.0" }));
    const b = fakeBackend();
    try {
      await runOnce(h);
      assert.match(lines.join("\n"), /"level":"error".*score_version_unsupported/);
      at += 700_000;
      assert.equal((await h.reports.view(OWNER, h.order.id)).state, "retry");
      h.order.snapshot = good;
      await runOnce(h);
    } finally { b.restore(); }
    assert.equal(h.order.report?.status, "complete");
  });

  it("snapshots already sold in version 1 stay readable", () => {
    // Frozen text, as stored. If a question or rule changes, this must still pass.
    const sold = JSON.parse(read("./fixtures/soldSnapshotV1.json")) as unknown[];
    assert.equal(sold.length, 4);
    for (const stored of sold) assert.ok(readStoredSnapshot(1, stored), JSON.stringify(stored));
  });

  it("an order sold with the retired timeline answer generates, ignores it, and keeps its row", async () => {
    for (const timeline of ["4_6w", "8_12w", "3_6m", "6_12m", "none"]) {
      const h = harness();
      const current = h.order.snapshot as { answers: Record<string, unknown> };
      const sold = { ...current, answers: { ...current.answers, timeline } };
      h.order.snapshot = sold as never;
      const before = JSON.stringify(sold);
      assert.deepEqual(readStoredSnapshot(1, sold), current, timeline);
      const b = fakeBackend();
      try { await runOnce(h); } finally { b.restore(); }
      assert.equal(h.order.report?.status, "complete", timeline);
      assert.equal(JSON.stringify(h.order.snapshot), before, "the stored row is untouched");
    }
  });

  it("only retired answers are forgiven: any other difference still refuses the row", () => {
    const good = frozenSnapshot() as unknown as { benchmark: object; answers: Record<string, unknown> };
    const answers = { ...good.answers, timeline: "3_6m" };
    assert.ok(readStoredSnapshot(1, { ...good, answers }));
    assert.equal(readStoredSnapshot(1, { ...good, answers: { ...answers, extra: "x" } }), null);
    assert.equal(readStoredSnapshot(1, { ...good, answers, extra: "x" }), null);
    assert.equal(readStoredSnapshot(1, { ...good, answers, timeline: "3_6m" }), null);
    assert.equal(readStoredSnapshot(1, { ...good, answers: { ...answers, ageRange: " 25_34 " } }), null);
    assert.equal(readStoredSnapshot(1, { ...good, answers: null }), null);
  });

  it("whatever free text was sold, the order can be read back without it", () => {
    const base = { ...validAnswers(), mainConstraint: "injury" };
    const current = frozenSnapshot();
    const chunks = ["a", " ", "\t", "\n", "\u0000", "\u200b", "\u00a0", "é", "👍", "\u2028", "x".repeat(50), " ".repeat(30), "<b>", "\\", '"'];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 2000; i += 1) {
      let text = i % 2 ? "w ".repeat(260).slice(next(30)) : "";
      for (let k = next(40); k > 0; k -= 1) text += chunks[next(chunks.length)];
      const sold = { ...current, answers: { ...base, injuryNote: text, holdingBack: text } };
      const back = readStoredSnapshot(1, JSON.parse(JSON.stringify(sold)));
      assert.ok(back, JSON.stringify(text));
      assert.ok(!("injuryNote" in back.answers) && !("holdingBack" in back.answers), "and it is never used");
    }
  });

  it("checkout may not sell an unknown dataset or another score version, and a broken dataset is our error", async () => {
    const ok = datasets(SCORE_VERSION) as never;
    assert.equal(await canSellBlueprint(frozenSnapshot(), ok), true);
    assert.equal(await canSellBlueprint(frozenSnapshot(rawBenchmark({ score_version: "1.0.0" })), ok), false);
    assert.equal(await canSellBlueprint(frozenSnapshot(), { loadDatasetVersion: async () => null }), false);
    const small = datasets(SCORE_VERSION);
    const broken = { loadDatasetVersion: async () => ({ ...(await small.loadDatasetVersion()), eligibleSampleSize: 2, strengthReference: [1, 2], enduranceReference: [1, 2] }) };
    await assert.rejects(canSellBlueprint(frozenSnapshot(), broken as never));
  });
});

// --- the retired route ----------------------------------------------------------------

describe("POST /api/athlete-review is retired", () => {
  it("answers 410 to every caller, with every setting present, touching nothing", async () => {
    const env = { ...process.env };
    Object.assign(process.env, { OPENAI_API_KEY: "sk-fixture", BLUEPRINT_OPENAI_API_KEY: "sk-fixture", NEXT_PUBLIC_SUPABASE_URL: "https://stub.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "stub", ATHLETE_REVIEW_DAILY_CAP: "10", BLUEPRINT_GENERATION_ENABLED: "true" });
    const b = fakeBackend();
    try {
      for (const res of [await retiredReview.POST(), await retiredReview.GET()]) {
        assert.equal(res.status, 410);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.deepEqual(await res.json(), { error: RETIRED_REVIEW_MESSAGE, code: "ENDPOINT_RETIRED" });
      }
      assert.deepEqual(b.state.urls, []);
    } finally { b.restore(); process.env = env; }
    assert.deepEqual(Object.keys(retiredReview).filter((k) => /^[A-Z]+$/.test(k)).sort(), ["GET", "POST"]);
    assert.doesNotMatch(read("../app/api/athlete-review/route.ts"), /openai|supabase|generateReport"|process\.env/i);
  });

  it("the paid route is the only way to the model", () => {
    const importers = ["../lib/server/blueprint/delivery.ts", "../app/api/blueprint/checkout/route.ts"];
    for (const f of importers) assert.match(read(f), /generateReport"/);
    assert.match(read("../lib/server/blueprint/delivery.ts"), /writeAiText\(/);
    assert.doesNotMatch(read("../app/api/blueprint/checkout/route.ts"), /writeAiText|writeReport|OpenAI/);
  });

  it("the deployed report route answers 503 without configuration, and reads nothing", async () => {
    const env = { ...process.env };
    for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "BLUEPRINT_SITE_ORIGIN"]) delete process.env[k];
    const b = fakeBackend();
    try {
      assert.equal((await reportRoute.GET(getRequest())).status, 503);
      assert.equal((await reportRoute.POST(postRequest({ order: UNKNOWN }))).status, 503);
      assert.deepEqual(b.state.urls, []);
    } finally { b.restore(); process.env = env; }
  });
});

// --- the repository -------------------------------------------------------------------

describe("the report repository against the migration's contract", () => {
  const migration = read("../migrations/20261125_01_blueprint_reports.sql");

  it("calls only the four granted functions, with exactly their parameters, and no table", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const answers: Record<string, unknown> = {
      blueprint_report_view: { state: "ready", order_id: UNKNOWN, retry_after_seconds: null },
      blueprint_claim_report: { outcome: "claimed", order_id: UNKNOWN, claim_token: UNKNOWN, attempt: 1, snapshot: {}, snapshot_version: 1 },
      blueprint_complete_report: "stored",
      blueprint_fail_report: "recorded",
    };
    const repo = createSupabaseReportRepository({ rpc: async (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return { data: answers[name], error: null }; } } as never);
    assert.equal((await repo.view(OWNER, null)).state, "ready");
    assert.equal((await repo.claim(OWNER, UNKNOWN, 360)).outcome, "claimed");
    assert.equal(await repo.complete({ orderId: UNKNOWN, claimToken: UNKNOWN, report: {}, schemaVersion: 1, model: "m", promptVersion: "p", datasetVersionId: DATASET, scoreVersion: "2.0.0", inputTokens: 1, outputTokens: 1 }), "stored");
    assert.equal(await repo.fail({ orderId: UNKNOWN, claimToken: UNKNOWN, code: "x", counted: true, retryAfterSeconds: 0, inputTokens: 0, outputTokens: 0 }), "recorded");
    for (const { name, args } of calls) {
      const signature = migration.match(new RegExp(`CREATE FUNCTION public\\.${name}\\(([\\s\\S]*?)\\)\\s*RETURNS`))![1];
      assert.deepEqual(Object.keys(args).sort(), [...signature.matchAll(/\b(p_[a-z_]+)\s/g)].map((m) => m[1]).sort(), name);
      assert.match(migration, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\(`));
    }
    assert.doesNotMatch(read("../lib/server/blueprint/reportRepository.ts"), /\.from\(/);
  });

  it("refuses answers it does not understand", async () => {
    const repo = (data: unknown) => createSupabaseReportRepository({ rpc: async () => ({ data, error: null }) } as never);
    await assert.rejects(repo({ state: "free" }).view(OWNER, null));
    await assert.rejects(repo(null).view(OWNER, null));
    await assert.rejects(repo({ outcome: "claimed" }).claim(OWNER, UNKNOWN, 360));
    await assert.rejects(repo("sure").complete({} as never));
    await assert.rejects(createSupabaseReportRepository({ rpc: async () => ({ data: null, error: new Error("down") }) } as never).view(OWNER, null));
  });

  it("is additive: one new table, no change to any existing object", () => {
    const sql = migration.replace(/--.*$/gm, "");
    assert.deepEqual(sql.match(/CREATE TABLE [^\s(]+/g), ["CREATE TABLE public.blueprint_reports"]);
    assert.doesNotMatch(sql, /ALTER TABLE (?!public\.blueprint_reports ENABLE ROW LEVEL SECURITY)|CREATE OR REPLACE|\bDROP\b|DELETE FROM|TRUNCATE TABLE|(UPDATE|INSERT INTO) public\.(?!blueprint_reports)/);
    assert.match(migration.slice(0, 600), /Applied to production \(rgnwrlivldzqeaxhhvet\)[\s\S]*checked on 2026-12-18/);
    assert.doesNotMatch(migration, /NOT APPLIED ANYWHERE/);
  });
});

// --- the browser's side ---------------------------------------------------------------

describe("the delivery client", () => {
  const SOURCE = read("../app/athlete-review/components/DeliveryScreen.tsx");
  const reply = (payload: unknown, status = 200) => async () => new Response(JSON.stringify(payload), { status });
  const d = (state: DeliveryState, extra: Partial<Delivery> = {}): Delivery => ({ state, orderId: UNKNOWN, retryAfterSeconds: null, result: null, ...extra });

  it("knows exactly the server's states", () => {
    const client = read("../lib/athleteReview/deliveryClient.ts").match(/const SERVER_STATES = \[([\s\S]*?)\]/)![1];
    assert.deepEqual([...client.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]), [...REPORT_STATES]);
    for (const state of REPORT_STATES) assert.equal(interpretDelivery({ state }).state, state);
  });

  it("reads by order id or newest, and sends only the order id to start", async () => {
    const seen: Array<[string, RequestInit]> = [];
    const fetchImpl = async (url: string, init: RequestInit) => { seen.push([url, init]); return new Response('{"state":"generating"}'); };
    await fetchDelivery(UNKNOWN, { fetchImpl });
    await fetchDelivery(null, { fetchImpl });
    await startGeneration(UNKNOWN, { fetchImpl });
    assert.deepEqual(seen.map(([url, init]) => [init.method, url, init.body]), [
      ["GET", `${REPORT_ENDPOINT}?order=${UNKNOWN}`, undefined],
      ["GET", REPORT_ENDPOINT, undefined],
      ["POST", REPORT_ENDPOINT, JSON.stringify({ order: UNKNOWN })],
    ]);
  });

  it("never invents access: anything unexpected is unavailable, and a lost answer is not repeated", async () => {
    for (const bad of [null, [], "complete", {}, { state: "paid" }, { state: 1 }]) assert.equal(interpretDelivery(bad).state, "unavailable");
    assert.equal(interpretDelivery({ state: "ready", result: { report: {}, computed: {}, diagnosis: {}, scenarios: [] } }).result, null);
    assert.equal(interpretDelivery({ state: "complete", result: { report: {} } }).result, null);
    let calls = 0;
    const lost = async () => { calls += 1; throw new TypeError("network"); };
    assert.equal((await startGeneration(UNKNOWN, { fetchImpl: lost })).state, "unreachable");
    assert.equal(calls, 1);
    assert.equal((await fetchDelivery(null, { fetchImpl: reply("<html>", 502) })).state, "unavailable");
  });

  it("has something to say and a way forward for every state, and never claims a charge or a result it cannot know", () => {
    for (const state of [...REPORT_STATES, "unavailable", "rate_limited", "unreachable"] as DeliveryState[]) {
      if (state === "complete" || state === "generating") continue;
      const n = deliveryNotice(d(state));
      assert.ok(n.title && n.message && n.label && n.action !== "none", state);
      assert.doesNotMatch(`${n.title} ${n.message}`, /thank you|success|US\$|\$5|guarantee|email/i, state);
    }
    assert.match(deliveryNotice(d("retry")).message, /purchase is safe.*doesn’t charge you/);
    assert.match(deliveryNotice(d("cooldown", { retryAfterSeconds: 61 })).message, /in 2 minutes/);
    assert.match(deliveryNotice(d("cooldown", { retryAfterSeconds: 60 })).message, /in 1 minute\./);
    assert.match(deliveryNotice(d("cooldown", { retryAfterSeconds: 20 * 3600 })).message, /in about 20 hours/);
    assert.match(deliveryNotice(d("exhausted")).message, /don’t buy another/);
  });

  it("starts by itself only for a confirmed order nothing was started for; every retry is a tap", () => {
    assert.equal((SOURCE.match(/startGeneration\(/g) ?? []).length, 1);
    assert.match(SOURCE, /d\.state === "ready" && d\.orderId && !started\.current/);
    assert.equal((SOURCE.match(/tryAgain\(id\)/g) ?? []).length, 1);
    assert.match(SOURCE, /onClick=\{\(\) => tryAgain\(id\)\}/);
    assert.doesNotMatch(SOURCE, /setInterval/);
  });

  it("offers no retake, which would be another purchase, and keeps the report out of session recordings", () => {
    // No onRetake: the only props are the result and its saved link.
    assert.match(SOURCE, /<ReportView result=\{delivery\.result\} savedLink=\{savedLink \?\? undefined\} \/>/);
    assert.match(SOURCE, /ph-no-capture/);
  });
});
