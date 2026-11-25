// Group 3 — the Athlete Review re-scores against the dataset the SAVED result
// was scored against, never whichever dataset is active now.
//
// The generation test drives the real pipeline with global fetch replaced by a
// fake that answers Supabase and OpenAI. No network request is made and no
// OpenAI call is paid for.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  RECALCULATE_MESSAGE,
  validateBenchmark,
} from "../lib/athleteReview/benchmarkValidation";
import { reviewModelSettings } from "../lib/athleteReview/modelSettings";
import { describeTargets } from "../lib/athleteReview/targets";
import { loadSnapshot, saveSnapshot, snapshotHasBenchmark } from "../lib/athleteReview/snapshot";
import { computeScore } from "../lib/scoring";
import { SCORE_VERSION, ScoringError, datasetConfidence } from "../lib/scoring/core";
import { computeDatasetHash } from "../lib/server/hashing";
import { prepareBlueprint, writeReport } from "../lib/server/blueprint/generateReport";
import { buildSnapshot } from "../lib/server/payments/questionnaire";
import { createSupabaseScoreRepository } from "../lib/server/scoreRepository";
import { fakeBackend, frozenSnapshot, validAnswers } from "./helpers/blueprint";

const DATASET_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa"; // saved result's (now retired)
const DATASET_B = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb"; // active now

function population(center: number, spread: number): number[] {
  return Array.from({ length: 60 }, (_, i) => Math.max(0, Math.min(100, center + ((i % 21) - 10) * spread)));
}

function datasetRow(id: string, strength: number[], endurance: number[], lifecycle: string) {
  return {
    id,
    label: `dataset ${id.slice(0, 1)}`,
    kind: "legacy_mixed_provisional",
    score_version: SCORE_VERSION,
    strength_reference: strength,
    endurance_reference: endurance,
    eligible_sample_size: strength.length,
    confidence: datasetConfidence(strength.length),
    lifecycle,
    dataset_hash: computeDatasetHash({
      scoreVersion: SCORE_VERSION,
      datasetKind: "legacy_mixed_provisional",
      eligibleSampleSize: strength.length,
      strengthReference: strength,
      enduranceReference: endurance,
    }),
  };
}

// Deliberately different populations, so A and B give different percentiles.
const ROW_A = datasetRow(DATASET_A, population(40, 3), population(40, 3), "retired");
const ROW_B = datasetRow(DATASET_B, population(75, 2), population(75, 2), "active");

// --- request validation ------------------------------------------------------------

function benchmark(extra: Record<string, unknown> = {}) {
  return {
    bodyweight_kg: 90,
    bench_kg: 110,
    squat_kg: 150,
    deadlift_kg: 190,
    endurance_seconds: 6900,
    // The run as entered: a 1:55:00 half converts to exactly 6900 s.
    run_distance: "half",
    run_seconds: 6900,
    unit_system: "kg",
    dataset_version_id: DATASET_A,
    score_version: SCORE_VERSION,
    ...extra,
  };
}

describe("review request must name its saved benchmark", () => {
  it("accepts and returns the dataset and score version", () => {
    const r = validateBenchmark(benchmark({ dataset_version_id: DATASET_A.toUpperCase() }));
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.benchmark.datasetVersionId, DATASET_A);
      assert.equal(r.benchmark.scoreVersion, SCORE_VERSION);
    }
  });

  for (const [label, extra] of [
    ["missing dataset id", { dataset_version_id: undefined }],
    ["null dataset id", { dataset_version_id: null }],
    ["malformed dataset id", { dataset_version_id: "not-a-uuid" }],
    ["numeric dataset id", { dataset_version_id: 42 }],
    ["missing score version", { score_version: undefined }],
    ["empty score version", { score_version: "" }],
  ] as const) {
    it(`asks to recalculate on a ${label}`, () => {
      const body = benchmark(extra);
      for (const [k, v] of Object.entries(body)) if (v === undefined) delete (body as Record<string, unknown>)[k];
      const r = validateBenchmark(body);
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.recalculate, true);
        assert.equal(r.error, RECALCULATE_MESSAGE);
      }
    });
  }
});

// --- snapshot -------------------------------------------------------------------------

describe("the stored snapshot carries the benchmark", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    };
  });
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  const inputs = {
    bodyweightKg: 90, benchKg: 110, squatKg: 150, deadliftKg: 190, enduranceSeconds: 6900,
    runDistance: "5k", runTimeText: "25:00", runSeconds: 1500, unitSystem: "kg" as const,
  };
  const display = {
    hybridScore: 50, strengthPercentile: 50, endurancePercentile: 50, strengthIndex: 66.9,
    enduranceIndex: 59.1, tier: "INTERMEDIATE", archetype: "BALANCED HYBRID",
    rank: null, totalAthletes: null, betterThanPercent: null,
  };

  it("round-trips the dataset and score version", () => {
    saveSnapshot({ inputs, display, benchmark: { datasetVersionId: DATASET_A, scoreVersion: SCORE_VERSION } });
    const snap = loadSnapshot();
    assert.deepEqual(snap?.benchmark, { datasetVersionId: DATASET_A, scoreVersion: SCORE_VERSION });
    assert.equal(snapshotHasBenchmark(snap!), true);
  });

  it("a pre-Group-3 snapshot loads without one, and is flagged for recalculation", () => {
    store.set("strendex_ar_snapshot_v1", JSON.stringify({ v: 1, savedAt: Date.now(), inputs, display }));
    const snap = loadSnapshot();
    assert.ok(snap);
    assert.deepEqual(snap.benchmark, { datasetVersionId: null, scoreVersion: null });
    assert.equal(snapshotHasBenchmark(snap), false);
  });
});

// --- repository: dataset by id --------------------------------------------------------

describe("loading a specific frozen dataset version", () => {
  function fake(rows: Record<string, unknown>[]) {
    const calls: Array<[string, unknown[]]> = [];
    let idFilter: unknown = null;
    const builder: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "limit", "maybeSingle"]) {
      builder[m] = (...args: unknown[]) => {
        calls.push([m, args]);
        if (m === "eq" && args[0] === "id") idFilter = args[1];
        return builder;
      };
    }
    builder.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: rows.find((r) => r.id === idFilter) ?? null, error: null }).then(ok);
    const client = { from: () => builder } as unknown as SupabaseClient;
    return { client, calls };
  }

  it("returns the saved result's RETIRED dataset even though another is active", async () => {
    const { client, calls } = fake([ROW_A, ROW_B]);
    const ds = await createSupabaseScoreRepository(client).loadDatasetVersion(DATASET_A);
    assert.equal(ds?.datasetVersionId, DATASET_A);
    assert.deepEqual(ds?.strengthReference, ROW_A.strength_reference);
    assert.deepEqual(calls.filter(([m]) => m === "eq").map(([, a]) => a), [["id", DATASET_A], ["frozen", true]]);
    assert.deepEqual(calls.find(([m]) => m === "in")?.[1], ["lifecycle", ["active", "retired"]]);
  });

  it("returns null for an unknown id, and never queries for a non-UUID", async () => {
    const unknown = fake([ROW_B]);
    assert.equal(await createSupabaseScoreRepository(unknown.client).loadDatasetVersion(DATASET_A), null);
    const bad = fake([ROW_A]);
    assert.equal(await createSupabaseScoreRepository(bad.client).loadDatasetVersion("'; drop"), null);
    assert.equal(bad.calls.length, 0);
  });

  it("refuses a dataset whose content no longer matches its hash", async () => {
    const tampered = { ...ROW_A, strength_reference: [...ROW_A.strength_reference.slice(1), 1] };
    await assert.rejects(
      () => createSupabaseScoreRepository(fake([tampered]).client).loadDatasetVersion(DATASET_A),
      (e: unknown) => e instanceof ScoringError && e.code === "DATASET_CORRUPT",
    );
  });
});

// --- generation, with fetch replaced ---------------------------------------------------

describe("a Blueprint is scored against the saved dataset", () => {
  const client = createClient("https://stub-project.supabase.co", "stub-service-role", { auth: { persistSession: false, autoRefreshToken: false } });

  async function call(bench: Record<string, unknown>, datasets: Record<string, unknown>[] = [ROW_A, ROW_B]) {
    const backend = fakeBackend({ datasets });
    try {
      const prepared = await prepareBlueprint(frozenSnapshot(bench), createSupabaseScoreRepository(client));
      const written = prepared.ok
        ? await writeReport(prepared.prepared, { apiKey: "stub-openai", settings: reviewModelSettings(undefined) })
        : null;
      return { prepared, written, state: backend.state };
    } finally {
      backend.restore();
    }
  }

  it("saved dataset A is used although B is active — percentiles match A, not B", async () => {
    const { written, state } = await call(benchmark());
    assert.ok(written?.ok, JSON.stringify(written));
    const body = written.response;

    const input = { bodyweightKg: 90, benchKg: 110, squatKg: 150, deadliftKg: 190, enduranceSeconds: 6900 };
    const onA = computeScore(input, { strengthScores: ROW_A.strength_reference, enduranceScores: ROW_A.endurance_reference });
    const onB = computeScore(input, { strengthScores: ROW_B.strength_reference, enduranceScores: ROW_B.endurance_reference });
    assert.notEqual(onA.hq, onB.hq, "fixture: the two datasets must disagree");

    assert.equal(body.computed.hq, onA.hq);
    assert.equal(body.computed.strengthPercentile, onA.strengthPercentile);
    assert.equal(body.computed.endurancePercentile, onA.endurancePercentile);
    assert.equal(body.meta.datasetVersionId, DATASET_A);
    assert.equal(body.meta.scoreVersion, SCORE_VERSION);

    const datasetCalls = state.urls.filter((u) => u.includes("scoring_dataset_versions"));
    assert.equal(datasetCalls.length, 1);
    assert.match(datasetCalls[0], new RegExp(`id=eq.${DATASET_A}`));
    assert.doesNotMatch(datasetCalls[0], /lifecycle=eq\.active/, "never looks up the active dataset");
    assert.equal(state.openaiCalls, 1, "one mocked OpenAI call");

    // The report's diagnosis is built on the server from the same score and
    // scenarios, and the model is handed exactly those findings.
    assert.equal(body.diagnosis.hybridScore, onA.hq);
    assert.equal(body.diagnosis.strengthPercentile, onA.strengthPercentile);
    const primary = body.scenarios.find((s) => s.isPrimary);
    assert.equal(body.diagnosis.bestFit?.id ?? null, primary?.projected ? primary.id : null);
    const sent = state.openaiBody as { input: { role: string; content: string }[] };
    const userMessage = sent.input.find((m) => m.role === "user")!.content;
    const data = JSON.parse(userMessage.replace(/^DATA:\n/, ""));
    // The model gets the best fit's numbers and its targets in the athlete's
    // own run and units — not the internal change description.
    for (const k of ["id", "projectedHybridScore", "projectedGain", "projectedTier", "horizonWeeks"] as const) {
      assert.deepEqual(data.diagnosis.bestFit[k], body.diagnosis.bestFit![k], k);
    }
    assert.deepEqual(data.diagnosis.bestFit.performanceTargets, describeTargets(body.diagnosis.bestFit!.targets));
    assert.equal("description" in data.diagnosis.bestFit, false);
    assert.deepEqual(data.diagnosis.nextTier, body.diagnosis.nextTier);
    assert.doesNotMatch(userMessage, /HalfMarathonEquivalent|canonical|enduranceIndex|strengthIndex/i);
  });

  for (const [label, bench, code] of [
    ["an unknown dataset id", benchmark({ dataset_version_id: "cccccccc-3333-4333-8333-cccccccccccc" }), "dataset_missing"],
    ["another score version", benchmark({ score_version: "1.0.0" }), "score_version_unsupported"],
  ] as const) {
    it(`${label} → refused, no fallback to the active dataset, no OpenAI call`, async () => {
      const { prepared, state } = await call(bench);
      assert.deepEqual(prepared, { ok: false, code });
      assert.ok(!state.urls.some((u) => /lifecycle=eq\.active/.test(u)), "must not fall back to the active dataset");
      assert.equal(state.openaiCalls, 0);
    });
  }

  for (const [label, bench] of [
    ["no dataset id", (() => { const b = benchmark(); delete (b as Record<string, unknown>).dataset_version_id; return b; })()],
    ["a malformed dataset id", benchmark({ dataset_version_id: "nope" })],
  ] as const) {
    it(`${label} → cannot be frozen, so it can never be sold or generated`, () => {
      const built = buildSnapshot(bench, validAnswers());
      assert.ok(!built.ok && built.code === "RECALCULATE");
    });
  }
});
