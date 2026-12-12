// The paywall's week 1 preview: POST /api/blueprint/preview. The real handler,
// validation and plan engine run; Supabase is a fake fetch. No AI call, no
// database write, and nothing from weeks 2–8 in the response.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";

import { LockedWeeks, PREVIEW_SKELETON_HEIGHT, WeekOne, WeekOneSkeleton } from "../app/athlete-review/components/PaywallPreview";
import { weekView } from "../lib/blueprint/reportView";
import { PREVIEW_ENDPOINT, fetchWeekOnePreview, interpretPreview } from "../lib/athleteReview/previewClient";
import { prepareBlueprint } from "../lib/server/blueprint/generateReport";
import { PREVIEW_UNITS, handlePreview, unitsKey, weekOnePreview, type PreviewDeps } from "../lib/server/blueprint/preview";
import { createSupabaseScoreRepository } from "../lib/server/scoreRepository";
import { fakeBackend, frozenSnapshot, rawBenchmark, validAnswers } from "./helpers/blueprint";

const SITE = "https://strendex-blueprint-sandbox.vercel.app";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

beforeEach(() => {
  for (const level of ["log", "warn", "error"] as const) mock.method(console, level, () => {});
});
afterEach(() => mock.restoreAll());

function deps(opts: { limited?: boolean } = {}) {
  const client = createClient("https://stub-project.supabase.co", "stub-service-role", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const limitCalls: string[] = [];
  const d: PreviewDeps = {
    siteOrigin: SITE,
    datasets: createSupabaseScoreRepository(client),
    enforceRateLimit: async (ip) => {
      limitCalls.push(ip);
      return opts.limited ? { ok: false, reason: "wait", bucket: "minute" } : { ok: true };
    },
  };
  return { d, limitCalls };
}

const request = (payload: unknown, headers: Record<string, string> = {}) =>
  new Request(`${SITE}${PREVIEW_ENDPOINT}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", origin: SITE, ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });

const valid = () => ({ benchmark: rawBenchmark(), answers: validAnswers() });

async function fullPlan() {
  const b = fakeBackend();
  try {
    const prepared = await prepareBlueprint(frozenSnapshot(), deps().d.datasets);
    assert.ok(prepared.ok);
    return prepared.prepared.plan;
  } finally {
    b.restore();
  }
}

describe("POST /api/blueprint/preview", () => {
  it("returns week 1 of the athlete's own plan in all four unit combinations", async () => {
    const b = fakeBackend();
    let res: Response;
    try {
      res = await handlePreview(request(valid()), deps().d);
    } finally {
      b.restore();
    }
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = (await res.json()) as { state: string; week: ReturnType<typeof weekOnePreview> };
    assert.equal(body.state, "ok");

    const plan = await fullPlan();
    for (const u of PREVIEW_UNITS) assert.deepEqual(body.week.views[unitsKey(u)], weekView(plan, 0, u));
    assert.deepEqual(Object.keys(body.week).sort(), ["defaults", "showRun", "showWeight", "views"]);
    assert.ok(interpretPreview(body));
  });

  it("never sends weeks 2–8: no other week's title, note or sessions", async () => {
    const b = fakeBackend();
    let text: string;
    try {
      text = await (await handlePreview(request(valid()), deps().d)).text();
    } finally {
      b.restore();
    }
    const plan = await fullPlan();
    for (let i = 1; i < 8; i++) {
      assert.ok(!text.includes(`"Week ${plan.weeks[i].week} ·`), `week ${i + 1} title`);
      if (plan.weeks[i].note !== plan.weeks[0].note) assert.ok(!text.includes(JSON.stringify(plan.weeks[i].note)), `week ${i + 1} note`);
    }
    assert.doesNotMatch(text, /atAGlance|"weeks"|"paces"|"guidance"|"prompt"|"facts"/);
  });

  it("makes no AI call and writes nothing: the only reads are the dataset and the rate limit", async () => {
    const b = fakeBackend();
    try {
      await handlePreview(request(valid()), deps().d);
      assert.equal(b.state.openaiCalls, 0);
      assert.ok(b.state.urls.every((u) => u.includes("/rest/v1/scoring_dataset_versions")), b.state.urls.join(" "));
    } finally {
      b.restore();
    }
    const source = read("../lib/server/blueprint/preview.ts");
    assert.doesNotMatch(source, /writeAiText|openai|orders|reports\.|insert|upsert/i);
  });

  it("validates exactly like checkout: unknown fields, bad answers and bad benchmarks are refused", async () => {
    const { d, limitCalls } = deps();
    for (const [payload, status] of [
      ["not json", 400],
      [{ ...valid(), idempotency_key: "x" }, 400],
      [{ benchmark: rawBenchmark(), answers: {} }, 400],
      [{ benchmark: rawBenchmark({ bench_kg: -1 }), answers: validAnswers() }, 400],
    ] as const) {
      const res = await handlePreview(request(payload), d);
      assert.equal(res.status, status, JSON.stringify(payload));
      assert.deepEqual(await res.json(), { state: "invalid" });
    }
    const cross = await handlePreview(request(valid(), { origin: "https://evil.example" }), d);
    assert.equal(cross.status, 403);
    assert.equal(limitCalls.length, 0, "invalid requests are refused before the rate limit");
  });

  it("is rate limited", async () => {
    const { d, limitCalls } = deps({ limited: true });
    const res = await handlePreview(request(valid()), d);
    assert.deepEqual([res.status, await res.json()], [429, { state: "rate_limited" }]);
    assert.equal(limitCalls.length, 1);
  });

  it("the route has its own scope, like the other public routes", () => {
    const route = read("../app/api/blueprint/preview/route.ts");
    assert.match(route, /scope: "preview"/);
    assert.match(route, /perMinute: 10,/);
    assert.match(route, /perDay: 60,/);
  });
});

describe("the preview client", () => {
  it("sends checkout's benchmark and answers, and returns null on any failure", async () => {
    const b = fakeBackend();
    let body: unknown;
    try {
      body = await (await handlePreview(request(valid()), deps().d)).json();
    } finally {
      b.restore();
    }
    const snapshot = {
      inputs: { bodyweightKg: 90, benchKg: 110, squatKg: 150, deadliftKg: 190, enduranceSeconds: 6900, runDistance: "half", runSeconds: 6900, unitSystem: "kg" },
      benchmark: { datasetVersionId: "d", scoreVersion: "s" },
    } as never;
    const ok = await fetchWeekOnePreview(snapshot, validAnswers(), {
      fetchImpl: async (url, init) => {
        assert.equal(url, PREVIEW_ENDPOINT);
        assert.deepEqual(Object.keys(JSON.parse(String(init.body))).sort(), ["answers", "benchmark"]);
        return new Response(JSON.stringify(body), { status: 200 });
      },
    });
    assert.ok(ok);
    for (const fetchImpl of [
      async () => new Response(JSON.stringify({ state: "unavailable" }), { status: 503 }),
      async () => new Response("nonsense", { status: 200 }),
      async () => {
        throw new TypeError("offline");
      },
    ]) {
      assert.equal(await fetchWeekOnePreview(snapshot, validAnswers(), { fetchImpl }), null);
    }
  });
});

describe("the paywall preview", () => {
  it("renders week 1 with the report's own week panel and the units switch", async () => {
    const preview = weekOnePreview(await fullPlan());
    const html = renderToStaticMarkup(createElement(WeekOne, { preview }));
    assert.ok(html.includes(preview.views["kg-km"].title));
    assert.match(html, /aria-haspopup|kg · km|Units/);
  });

  it("the skeleton reserves a fixed height, and the locked weeks are static filler with no lime", () => {
    const skeleton = renderToStaticMarkup(createElement(WeekOneSkeleton));
    assert.match(skeleton, new RegExp(`height:${PREVIEW_SKELETON_HEIGHT}px`));
    const locked = renderToStaticMarkup(createElement(LockedWeeks));
    assert.match(locked, /Weeks 2–8 open after payment/);
    assert.match(locked, /aria-hidden="true"/);
    assert.doesNotMatch(locked, /DFFF00|bp-lime/);
  });

  it("the paywall keeps the payment button in place and collapses a failed preview", () => {
    const source = read("../app/athlete-review/components/PaywallScreen.tsx");
    assert.match(source, /preview\.status === "failed" \? null/);
    assert.match(source, /window\.scrollBy\(0, after - before\)/);
    assert.match(source, /className="sticky-glass lg:hidden"/);
  });
});
