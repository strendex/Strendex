// Group 4 — global daily Blueprint attempt cap, single attempt, and allow-list
// logging. The real generation code runs with global fetch replaced: Supabase
// and OpenAI are fakes. No network, no paid call.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  REVIEW_CAP_KEY,
  parseReviewDailyCap,
  reserveReviewAttempt,
  utcDayBucket,
} from "../lib/server/reviewCap";
import { LEASE_SECONDS, runGeneration } from "../lib/server/blueprint/delivery";
import { hashBrowserToken } from "../lib/server/payments/browserSession";
import { createSupabaseScoreRepository } from "../lib/server/scoreRepository";
import { FakeReports, fakeBackend } from "./helpers/blueprint";
import {
  AI_TEXT_MAX_TOKENS,
  AI_TEXT_REASONING_ALLOWANCE,
  DEFAULT_REVIEW_MODEL,
  REASONING_TOKEN_ALLOWANCE,
  REPORT_MAX_TOKENS,
  aiTextModelSettings,
  isReasoningModel,
  reviewModelSettings,
} from "../lib/athleteReview/modelSettings";
import type { BlueprintV2Result } from "../lib/blueprint/reportTypes";

// --- configuration ------------------------------------------------------------------

describe("ATHLETE_REVIEW_DAILY_CAP parsing", () => {
  it("fails closed when absent: there is no default", () => {
    assert.deepEqual(parseReviewDailyCap(undefined), { enabled: false, reason: "unset" });
  });
  it("accepts a plain positive integer", () => {
    assert.deepEqual(parseReviewDailyCap("1"), { enabled: true, cap: 1 });
    assert.deepEqual(parseReviewDailyCap("250"), { enabled: true, cap: 250 });
    assert.deepEqual(parseReviewDailyCap(" 30 "), { enabled: true, cap: 30 });
  });
  it("zero disables generation", () => {
    assert.deepEqual(parseReviewDailyCap("0"), { enabled: false, reason: "disabled" });
  });
  for (const bad of ["", "   ", "-1", "-0", "1.5", "2.0", "abc", "50abc", "1e3", "0x10", "NaN", "Infinity", "+5", "99999999999999999999"]) {
    it(`fails closed on ${JSON.stringify(bad)}`, () => {
      assert.deepEqual(parseReviewDailyCap(bad), { enabled: false, reason: "invalid" });
    });
  }
});

describe("UTC-day bucket", () => {
  it("changes exactly at UTC midnight and nowhere else", () => {
    const before = Date.parse("2026-09-29T23:59:59.999Z");
    const after = Date.parse("2026-09-30T00:00:00.000Z");
    assert.equal(utcDayBucket(before) + 1, utcDayBucket(after));
    assert.equal(utcDayBucket(Date.parse("2026-09-29T00:00:00Z")), utcDayBucket(before));
  });
});

describe("the cap counter key cannot collide with per-IP counters", () => {
  it("no per-IP key, for any IP string, equals the cap key", () => {
    const ips = ["global", "cap:global", "-cap:global", "review-cap:global", "unknown", "203.0.113.7", "::1", "", ":"];
    for (const ip of ips) {
      for (const scope of ["review", "rank", "submit", "score", "checkout", "report"]) {
        assert.notEqual(`${scope}:${ip}`, REVIEW_CAP_KEY, `${scope}:${ip}`);
      }
    }
    // Every per-IP key starts with "<scope>:"; the cap key starts with "review-cap:".
    assert.ok(REVIEW_CAP_KEY.startsWith("review-cap:"));
  });
  it("the per-IP code paths build keys only as <scope>:<ip>", () => {
    const rl = readFileSync(new URL("../lib/server/rateLimit.ts", import.meta.url), "utf8");
    assert.match(rl, /const key = `\$\{options\.scope\}:\$\{options\.ip\}`;/);
    assert.match(rl, /type RateLimitScope = "rank" \| "submit" \| "score" \| "review"/);
  });
});

// --- reservation --------------------------------------------------------------------

function rpcClient(respond: (args: Record<string, unknown>) => unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return respond(args);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe("reserveReviewAttempt", () => {
  const NOW = Date.parse("2026-09-29T15:00:00Z");

  it("increments the shared UTC-day counter under the cap key", async () => {
    const { client, calls } = rpcClient(() => ({ data: 1, error: null }));
    assert.deepEqual(await reserveReviewAttempt(client, 50, NOW), { ok: true, used: 1 });
    assert.deepEqual(calls, [{ name: "ai_rl_hit", args: { p_ip: REVIEW_CAP_KEY, p_bucket: "day", p_bucket_id: utcDayBucket(NOW) } }]);
  });

  it("allows exactly up to the cap, refuses one over", async () => {
    for (const [used, ok] of [[49, true], [50, true], [51, false], [1000, false]] as const) {
      const r = await reserveReviewAttempt(rpcClient(() => ({ data: used, error: null })).client, 50, NOW);
      assert.equal(r.ok, ok, `used ${used}`);
      if (!r.ok) assert.equal(r.reason, "cap_reached");
    }
  });

  for (const [label, respond] of [
    ["an RPC error", () => ({ data: null, error: { message: "boom" } })],
    ["a thrown error", () => { throw new Error("network"); }],
    ["null", () => ({ data: null, error: null })],
    ["zero", () => ({ data: 0, error: null })],
    ["a negative number", () => ({ data: -3, error: null })],
    ["a fraction", () => ({ data: 1.5, error: null })],
    ["NaN", () => ({ data: Number.NaN, error: null })],
    ["a non-numeric string", () => ({ data: "lots", error: null })],
    ["an object", () => ({ data: { count: 1 }, error: null })],
  ] as const) {
    it(`fails closed on ${label}`, async () => {
      const r = await reserveReviewAttempt(rpcClient(respond as (a: Record<string, unknown>) => unknown).client, 50, NOW);
      assert.deepEqual(r, { ok: false, reason: "counter_failed" });
    });
  }

  it("accepts the numeric-string form PostgREST may return", async () => {
    assert.deepEqual(await reserveReviewAttempt(rpcClient(() => ({ data: "7", error: null })).client, 50, NOW), { ok: true, used: 7 });
  });
});

// --- paid generation, end to end, fetch replaced --------------------------------------

/** One claimed attempt on a paid order, with the cap it was started under. */
async function attempt(cap: number, token = "a".repeat(43)) {
  const client = createClient("https://stub-project.supabase.co", "stub-service-role", { auth: { persistSession: false, autoRefreshToken: false } });
  const owner = { browserTokenHash: hashBrowserToken(token), livemode: false };
  const reports = new FakeReports();
  const order = reports.add({ browserTokenHash: owner.browserTokenHash });
  const claim = await reports.claim(owner, order.id, LEASE_SECONDS);
  assert.ok(claim.outcome === "claimed");
  await runGeneration(claim, {
    reports,
    datasets: createSupabaseScoreRepository(client),
    reserveAttempt: () => reserveReviewAttempt(client, cap),
    openaiApiKey: "stub-openai",
    settings: aiTextModelSettings(undefined),
    sleep: async () => {},
  }, Date.now());
  return { order, reports };
}

const sourceOf = (order: Awaited<ReturnType<typeof attempt>>["order"]) =>
  (order.report?.stored?.report as BlueprintV2Result | undefined)?.meta.aiTextSource;

describe("paid generation: global cap, and at most two calls per order", () => {
  let b: ReturnType<typeof fakeBackend>;
  beforeEach(() => { for (const level of ["log", "warn", "error"] as const) mock.method(console, level, () => {}); });
  afterEach(() => { b.restore(); mock.restoreAll(); });

  it("the call at the cap is allowed; past it nothing reaches OpenAI and the order gets the template text", async () => {
    b = fakeBackend({ capStart: 9 });
    const first = await attempt(10);
    assert.deepEqual([first.order.report?.status, sourceOf(first.order)], ["complete", "model"]);
    assert.equal(b.state.openaiCalls, 1);
    const capped = await attempt(10);
    assert.deepEqual([capped.order.report?.status, sourceOf(capped.order)], ["complete", "template"]);
    assert.equal(capped.reports.completeCalls[0].model, "none");
    assert.equal(b.state.openaiCalls, 1);
  });

  it("concurrent orders near the cap: exactly the remaining calls reach OpenAI, and every order is delivered", async () => {
    b = fakeBackend({ capStart: 2, delayMs: () => Math.floor(Math.random() * 15) });
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => attempt(5, String(i).repeat(43))));
    assert.equal(results.filter((r) => r.order.report?.status === "complete").length, 8);
    assert.equal(results.filter((r) => sourceOf(r.order) === "model").length, 3, "5 - 2 already used");
    assert.equal(results.filter((r) => sourceOf(r.order) === "template").length, 5);
    assert.equal(b.state.openaiCalls, 3);
    assert.equal(b.state.capHits, 8);
  });

  for (const mode of ["http500", "network", "timeout", "abort"] as const) {
    it(`after ${mode}: exactly one more call, each with its own reservation, then the template`, async () => {
      b = fakeBackend({ openai: mode });
      const { order } = await attempt(10);
      assert.deepEqual([order.report?.status, sourceOf(order)], ["complete", "template"]);
      assert.equal(b.state.openaiCalls, 2);
      assert.equal(b.state.capHits, 2);
    });
  }

  it("the second call needs a cap slot of its own", async () => {
    b = fakeBackend({ capStart: 9, openai: ["http500", "ok"] });
    const { order } = await attempt(10);
    assert.deepEqual([sourceOf(order), b.state.openaiCalls, b.state.capHits], ["template", 1, 2]);
  });

  it("sends gpt-6-astra at medium effort, a bounded output limit, strict schema and no sampling parameters", async () => {
    b = fakeBackend();
    const { reports } = await attempt(10);
    const sent = b.state.openaiBody!;
    assert.equal(sent.model, "gpt-6-astra");
    assert.deepEqual(sent.reasoning, { effort: "medium" });
    assert.equal(sent.max_output_tokens, AI_TEXT_MAX_TOKENS + AI_TEXT_REASONING_ALLOWANCE);
    assert.equal(sent.store, false);
    const format = (sent.text as { format: { strict: boolean; name: string } }).format;
    assert.deepEqual([format.strict, format.name], [true, "blueprint_ai_text"]);
    for (const k of ["temperature", "top_p", "top_logprobs", "include", "background", "previous_response_id"]) assert.equal(k in sent, false, k);
    assert.equal(reports.completeCalls[0].model, "gpt-6-astra");
  });

  it("keeps a bounded output-token limit and SDK retries off; the only repeat is delivery's bounded loop", () => {
    b = fakeBackend();
    const generate = readFileSync(new URL("../lib/server/blueprint/generateReport.ts", import.meta.url), "utf8");
    const delivery = readFileSync(new URL("../lib/server/blueprint/delivery.ts", import.meta.url), "utf8");
    assert.match(generate, /max_output_tokens: settings\.maxOutputTokens/);
    assert.match(generate, /maxRetries: 0/);
    assert.equal((generate.match(/openai\.responses\.create\(/g) ?? []).length, 1);
    assert.equal((delivery.match(/writeAiText\(/g) ?? []).length, 1);
    assert.match(delivery, /claim\.attempt === 1 && call < MAX_MODEL_CALLS/);
    assert.ok(delivery.indexOf("readStoredSnapshot(claim") < delivery.indexOf("deps.reserveAttempt("), "validate before reserving");
    assert.ok(delivery.indexOf("deps.reserveAttempt(") < delivery.indexOf("writeAiText(prepared"), "reserve before the call");
  });
});

describe("Blueprint model settings", () => {
  it("defaults to gpt-6-astra at medium effort, with room for reasoning and a timeout inside maxDuration", () => {
    assert.equal(DEFAULT_REVIEW_MODEL, "gpt-6-astra");
    for (const override of [undefined, "", "   "]) {
      const s = reviewModelSettings(override);
      assert.equal(s.model, "gpt-6-astra");
      assert.deepEqual(s.reasoning, { effort: "medium" });
      assert.equal(s.maxOutputTokens, REPORT_MAX_TOKENS + REASONING_TOKEN_ALLOWANCE);
      assert.ok(s.timeoutMs > 60_000 && s.timeoutMs < 300_000, "inside the route's 300 s maxDuration");
    }
  });

  it("a rollback to a non-reasoning model sends no reasoning settings and keeps the 4,500-token cap", () => {
    const s = reviewModelSettings("gpt-4.1-mini");
    assert.deepEqual(s, { model: "gpt-4.1-mini", reasoning: null, maxOutputTokens: REPORT_MAX_TOKENS, timeoutMs: 60_000 });
    assert.equal(REPORT_MAX_TOKENS, 4500);
  });

  it("the v2 text: gpt-6-astra at medium effort, a small output limit, and two calls that fit the model deadline", () => {
    const s = aiTextModelSettings(undefined);
    assert.deepEqual(s, {
      model: "gpt-6-astra",
      reasoning: { effort: "medium" },
      maxOutputTokens: AI_TEXT_MAX_TOKENS + AI_TEXT_REASONING_ALLOWANCE,
      timeoutMs: 90_000,
    });
    assert.equal(s.maxOutputTokens, 3000);
    assert.deepEqual(aiTextModelSettings("gpt-4.1-mini"), { model: "gpt-4.1-mini", reasoning: null, maxOutputTokens: AI_TEXT_MAX_TOKENS, timeoutMs: 90_000 });
  });

  it("recognises reasoning families only", () => {
    for (const m of ["gpt-6-astra", "gpt-6-sol", "gpt-5.2", "o4-mini"]) assert.equal(isReasoningModel(m), true, m);
    for (const m of ["gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o"]) assert.equal(isReasoningModel(m), false, m);
  });

  it("the generic OPENAI_MODEL no longer selects the Blueprint model", () => {
    const src = readFileSync(new URL("../app/api/blueprint/report/route.ts", import.meta.url), "utf8");
    assert.equal(src.includes("OPENAI_MODEL"), false);
    assert.match(src, /aiTextModelSettings\(process\.env\.OPENAI_REVIEW_MODEL\)/);
  });
});

describe("the paid routes log through the allow-list only", () => {
  it("no direct console calls", () => {
    for (const f of ["../app/api/blueprint/report/route.ts", "../lib/server/blueprint/delivery.ts", "../lib/server/blueprint/generateReport.ts", "../lib/server/blueprint/reportRepository.ts"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      assert.equal(/console\.(log|warn|error|info)\(/.test(src), false, f);
    }
  });
});
