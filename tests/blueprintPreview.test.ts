// The paywall's "A look inside" card: POST /api/blueprint/preview. The real
// handler, validation and plan engine run; Supabase is a fake fetch. No AI
// call, no database write, and nothing beyond the card's rows in the response.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";

import LookInsideCard from "../app/athlete-review/components/LookInsideCard";
import { sampleResult } from "../lib/blueprint/devSample";
import { PREVIEW_ENDPOINT, fetchLookInside, interpretPreview } from "../lib/athleteReview/previewClient";
import { prepareBlueprint } from "../lib/server/blueprint/generateReport";
import { handlePreview, lookInside, type PreviewDeps } from "../lib/server/blueprint/preview";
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
  it("returns only the first session's first rows and the session count", async () => {
    const b = fakeBackend();
    let res: Response;
    try {
      res = await handlePreview(request(valid()), deps().d);
    } finally {
      b.restore();
    }
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = (await res.json()) as { state: string; session: NonNullable<ReturnType<typeof lookInside>> };
    const plan = await fullPlan();
    assert.deepEqual(body, { state: "ok", session: lookInside(plan) });

    // The whole response, key by key: nothing else leaves the server.
    assert.deepEqual(Object.keys(body.session).sort(), ["day", "items", "kind", "totalSessions"]);
    assert.ok(body.session.items.length >= 1 && body.session.items.length <= 3);
    for (const item of body.session.items) assert.deepEqual(Object.keys(item).sort(), ["name", "spec"]);
    assert.equal(body.session.totalSessions, plan.weeks.flatMap((w) => w.days).filter((d) => d.kind !== "rest").length);
    assert.deepEqual(interpretPreview(body), body.session);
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
    const ok = await fetchLookInside(snapshot, validAnswers(), {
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
      async () => new Response(JSON.stringify({ state: "ok", session: { day: "Monday", kind: "lift", items: [], totalSessions: 48 } }), { status: 200 }),
      async () => {
        throw new TypeError("offline");
      },
    ]) {
      assert.equal(await fetchLookInside(snapshot, validAnswers(), { fetchImpl }), null);
    }
  });
});

describe("the first session's rows", () => {
  it("writes lifts as sets × reps · weight, in the entered unit", () => {
    assert.deepEqual(lookInside(sampleResult("a").plan), {
      day: "Monday",
      kind: "lift",
      items: [
        { name: "Bench press", spec: "4 × 5–8 · 77.5 kg" },
        { name: "Squat", spec: "3 × 5 · 110 kg" },
      ],
      totalSessions: 48,
    });
    assert.deepEqual(lookInside(sampleResult("b").plan)?.items, [
      { name: "Squat", spec: "4 × 5–8 · 245 lb" },
      { name: "Bench press", spec: "3 × 5 · 175 lb" },
    ]);
  });

  it("stops at three rows", () => {
    const f = lookInside(sampleResult("f").plan)!;
    assert.deepEqual(f.items.map((i) => i.name), ["Squat", "Bench press", "Deadlift"]);
    assert.equal(f.totalSessions, 8);
  });

  it("writes a run as distance · pace, and a lift with no weight by feel", () => {
    const plan = structuredClone(sampleResult("a").plan);
    plan.weeks[0].days = plan.weeks[0].days.filter((d) => d.kind === "run");
    const easy = lookInside(plan)!;
    assert.equal(easy.kind, "run");
    assert.equal(easy.day, "Tuesday");
    assert.deepEqual(easy.items, [
      { name: "Easy run", spec: "about 7.5 km · 5:45–6:10 /km" },
      { name: "Time", spec: "45 min, no stopping" },
    ]);
    plan.weeks[0].days.shift();
    assert.deepEqual(lookInside(plan)!.items, [
      { name: "Warm-up", spec: "10 min easy" },
      { name: "Main set", spec: "2 × 8 min at 4:45–4:55 /km" },
      { name: "Between", spec: "3 min easy jog" },
    ]);

    const unentered = structuredClone(sampleResult("a").plan);
    unentered.weeks[0].days.find((d) => d.lift)!.lift!.sets[0].weight = null;
    assert.equal(lookInside(unentered)!.items[0].spec, "4 × 5–8 · 2–3 reps in reserve");
  });
});

describe("the look-inside card", () => {
  const render = (session: Parameters<typeof LookInsideCard>[0]["session"]) =>
    renderToStaticMarkup(createElement(LookInsideCard, { session }));

  it("names the day and kind, fades only the third row, and counts the other sessions", () => {
    const html = render(lookInside(sampleResult("c").plan)!);
    assert.match(html.replace(/<!-- -->/g, ""), /A look inside: Week 1, Monday/);
    assert.match(html, /text-strength"[^>]*>Lifting</);
    const rows = html.match(/<li[^>]*>/g)!;
    assert.deepEqual(rows.map((r) => r.includes("opacity-45")), [false, false, true]);
    assert.match(html.replace(/<!-- -->/g, ""), /\+ 47 more sessions, all built from your numbers/);
    assert.doesNotMatch(html, /<button|aria-haspopup/, "no units menu");
    assert.match(render({ day: "Tuesday", kind: "run", items: [{ name: "Easy run", spec: "x" }], totalSessions: 8 }), /text-endurance"[^>]*>Running</);
  });

  it("sits below the price card and renders only once loaded, so nothing above it moves", () => {
    const source = read("../app/athlete-review/components/PaywallScreen.tsx");
    assert.match(source, /\{session \? <LookInsideCard session=\{session\} \/> : null\}/);
    assert.ok(source.indexOf("<PaymentAction") < source.indexOf("<LookInsideCard"));
    assert.ok(source.indexOf("<LookInsideCard") < source.indexOf("BLUEPRINT_DELIVERABLES.map"));
    assert.doesNotMatch(source, /sticky-glass|LockedWeeks|Skeleton/);
  });
});
