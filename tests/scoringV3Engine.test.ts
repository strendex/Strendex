// Score version 3.0.0 as a whole: run conversion, athlete types, the approved
// people, and a Blueprint order on each version. 3.0.0 is the live version;
// 2.0.0 is frozen and still used for results and orders made with it.

import assert from "node:assert/strict";
import { test } from "node:test";

import { buildCheckoutRequest } from "../lib/athleteReview/checkoutClient";
import { scenarioTargets } from "../lib/athleteReview/targets";
import {
  DATASET_KINDS,
  RUN_DISTANCES,
  RUN_DISTANCE_IDS,
  SCORE_VERSION,
  assertDatasetUsable,
  computeCanonicalScore,
  engineFor,
  parseCanonicalBenchmark,
  strengthScoreFromRatio,
  type RunDistance,
  type Sex,
} from "../lib/scoring/core";
import { FIVE_K_SECONDS_V3, fromFiveKSecondsV3, toFiveKSecondsV3 } from "../lib/scoring/core/v3/endurance";
import { getArchetypeV3 } from "../lib/scoring/core/v3/labels";
import { canSellBlueprint, prepareBlueprint, SOLD_SCORE_VERSIONS } from "../lib/server/blueprint/generateReport";
import { computeDatasetHash, computeRequestFingerprint } from "../lib/server/hashing";
import { buildSnapshot, readStoredSnapshot, snapshotSchemaVersion } from "../lib/server/payments/questionnaire";
import type { PersistResultInput, ScoreRepository } from "../lib/server/scoreRepository";
import { createCanonicalResult, scoreRequestFields } from "../lib/server/scoreService";
import { buildScoreRequestDraft, type ScoreFormValues } from "../lib/tool/scoreSubmission";
import { modelledSnapshot } from "../scripts/lib/modelledDataset";
import { validAnswers } from "./helpers/blueprint";

const ID = "33333333-3333-4333-8333-333333333333";
const DATASET = modelledSnapshot(ID);
const V3 = "3.0.0";

const score = (sex: Sex, bodyweight: number, lifts: [number, number, number], runDistance: RunDistance, runSeconds: number) =>
  computeCanonicalScore(
    parseCanonicalBenchmark(
      { sex, unitSystem: "kg", bodyweight, bench: lifts[0], squat: lifts[1], deadlift: lifts[2], runDistance, runSeconds },
      V3,
    ),
    DATASET,
    V3,
  );

test("new results use 3.0.0, and orders made with 2.0.0 are still honoured", () => {
  assert.equal(SCORE_VERSION, V3);
  assert.deepEqual([...SOLD_SCORE_VERSIONS], ["2.0.0", V3]);
  assert.ok(!scoreRequestFields("2.0.0").includes("sex"));
  assert.ok(scoreRequestFields(V3).includes("sex"));
});

// Base Builder's text is about low scores only, so nobody with something left
// to fill in may ever be given a type.
test("no athlete type without every entry, in either version", () => {
  const raw = { sex: "male", unitSystem: "kg", bodyweight: 80, bench: 100, squat: 140, deadlift: 180, runDistance: "5k", runSeconds: 1500 };
  for (const version of ["2.0.0", V3]) {
    assert.ok(parseCanonicalBenchmark(raw, version));
    for (const field of ["bodyweight", "bench", "squat", "deadlift", "runDistance", "runSeconds"])
      for (const empty of [undefined, null, "", 0]) {
        assert.throws(() => parseCanonicalBenchmark({ ...raw, [field]: empty }, version), { name: "ScoringError" }, `${version} ${field}`);
      }
  }
  const form: ScoreFormValues = {
    displayName: "", unitSystem: "kg", sex: "male", bodyweight: "80", bench: "100", squat: "140", deadlift: "180",
    runDistance: "5k", runSeconds: 1500, visibility: "private",
  };
  assert.ok(buildScoreRequestDraft(form).ok);
  for (const gap of [{ sex: null }, { bodyweight: "" }, { bench: "" }, { squat: "" }, { deadlift: "" }, { runSeconds: null }]) {
    assert.equal(buildScoreRequestDraft({ ...form, ...gap }).ok, false, JSON.stringify(gap));
  }
});

test("a missing sex is caught on the first step, after bodyweight", () => {
  const empty: ScoreFormValues = {
    displayName: "", unitSystem: "kg", sex: null, bodyweight: "", bench: "", squat: "", deadlift: "",
    runDistance: "5k", runSeconds: null, visibility: "private",
  };
  const first = buildScoreRequestDraft(empty);
  assert.ok(!first.ok && first.error.field === "bodyweight");
  const second = buildScoreRequestDraft({ ...empty, bodyweight: "80" });
  assert.ok(!second.ok && second.error.field === "sex" && second.error.message === "Sex is required.");
});

test("sex travels from the result to checkout, and a 2.0.0 result still has none", () => {
  const inputs = {
    bodyweightKg: 70, benchKg: 60, squatKg: 80, deadliftKg: 100, enduranceSeconds: toFiveKSecondsV3(3000, "10k"),
    runDistance: "10k", runTimeText: "50:00", runSeconds: 3000, unitSystem: "kg" as const,
  };
  const snapshot = (extra: object, scoreVersion: string) =>
    ({ v: 1, savedAt: 0, inputs: { ...inputs, ...extra }, benchmark: { datasetVersionId: ID, scoreVersion }, display: {} }) as never;
  const sent = buildCheckoutRequest(snapshot({ sex: "female" }, V3), validAnswers());
  const built = buildSnapshot(sent.benchmark, validAnswers());
  assert.ok(built.ok && built.snapshot.benchmark.sex === "female");
  assert.ok(!("sex" in buildCheckoutRequest(snapshot({}, "2.0.0"), validAnswers()).benchmark));
});

test("the result chart puts lifts and run on one scale", () => {
  const v3 = engineFor(V3);
  for (const [sex, bodyweightKg, benchKg, squatKg, deadliftKg] of [
    ["male", 80, 80, 100, 120], ["male", 80, 100, 140, 180], ["male", 80, 130, 180, 220], ["female", 65, 50, 75, 95],
  ] as const) {
    const bars = v3.liftBars({ sex, bodyweightKg, benchKg, squatKg, deadliftKg });
    const overall = score(sex, bodyweightKg, [benchKg, squatKg, deadliftKg], "5k", 1500).strengthPercentile;
    const mean = (bars.bench + bars.squat + bars.deadlift) / 3;
    assert.ok(Math.abs(mean - overall) < 12, `bars average ${mean}, strength ${overall}`);
  }
  assert.equal(v3.runBar({ enduranceIndex: 82, endurancePercentile: 54.5 }), 54.5);
  // 2.0.0 results are drawn as before.
  assert.equal(engineFor("2.0.0").runBar({ enduranceIndex: 59.1, endurancePercentile: 27.5 }), 59.1);
  assert.deepEqual(
    engineFor("2.0.0").liftBars({ bodyweightKg: 80, benchKg: 100, squatKg: 140, deadliftKg: 180 }),
    {
      bench: strengthScoreFromRatio(100 / 80, 0.75, 1.25, 1.75),
      squat: strengthScoreFromRatio(140 / 80, 1.0, 1.75, 2.5),
      deadlift: strengthScoreFromRatio(180 / 80, 1.25, 2.25, 3.0),
    },
  );
});

test("every accepted run converts to a 5K time on the endurance scale, and back", () => {
  for (const d of RUN_DISTANCE_IDS) {
    const { minSeconds, maxSeconds } = RUN_DISTANCES[d];
    let last = 0;
    for (let s = minSeconds; s <= maxSeconds; s += 7) {
      const five = toFiveKSecondsV3(s, d);
      assert.ok(five >= FIVE_K_SECONDS_V3.top && five <= FIVE_K_SECONDS_V3.bottom, `${d} ${s} -> ${five}`);
      assert.ok(five >= last, `${d}: a slower run never converts to a faster 5K`);
      last = five;
      // Whole 5K seconds are coarser than marathon seconds, so allow that much.
      assert.ok(Math.abs(fromFiveKSecondsV3(five, d) - s) <= s / five, `${d} ${s} came back as ${fromFiveKSecondsV3(five, d)}`);
    }
  }
  assert.equal(toFiveKSecondsV3(1500, "5k"), 1500);
});

test("outside the runners the fit was made on, the pace relationship is held", () => {
  const slowest = toFiveKSecondsV3(13053, "10k") / 13053;
  assert.ok(Math.abs(slowest - toFiveKSecondsV3(4537, "10k") / 4537) < 0.0003);
});

test("the dataset: 20,000 people per sex, checked as a whole", () => {
  assertDatasetUsable(DATASET, V3);
  assert.ok((DATASET_KINDS as readonly string[]).includes(DATASET.kind));
  assert.equal(DATASET.eligibleSampleSize, 20_000);
  const hash = (d: typeof DATASET) => computeDatasetHash({ ...d, datasetKind: d.kind });
  assert.equal(hash(DATASET), DATASET.datasetHash);
  const female = { ...DATASET.female!, enduranceReference: [1, ...DATASET.female!.enduranceReference.slice(1)] };
  assert.notEqual(hash({ ...DATASET, female }), DATASET.datasetHash, "women's values are part of the hash");

  assert.throws(() => assertDatasetUsable({ ...DATASET, female: undefined }, V3), /integrity/);
  assert.throws(() => assertDatasetUsable({ ...DATASET, scoreVersion: "2.0.0" }, "2.0.0"), /integrity/);
  assert.throws(() => assertDatasetUsable(DATASET, "2.0.0"), /different scoring version/, "never used for 2.0.0");
});

test("the six approved people", () => {
  const people: Array<[Parameters<typeof score>, number, number, string]> = [
    [["male", 80, [80, 100, 120], "5k", 1680], 13, 54.5, "BASE BUILDER"],
    [["male", 80, [100, 140, 180], "5k", 1440], 64, 74.5, "ENDURANCE-LEANING HYBRID"],
    [["male", 80, [130, 180, 220], "5k", 1200], 91, 90, "POWER HYBRID"],
    [["female", 65, [35, 50, 70], "5k", 1980], 7, 53, "BASE BUILDER"],
    [["female", 65, [50, 75, 95], "5k", 1680], 45, 84, "ENDURANCE MACHINE"],
    [["female", 65, [70, 105, 130], "5k", 1380], 89, 96, "POWER HYBRID"],
  ];
  for (const [args, strength, run, label] of people) {
    const r = score(...args);
    assert.ok(Math.abs(r.endurancePercentile - run) <= 1, `run ${r.endurancePercentile}`);
    assert.ok(Math.abs(r.strengthPercentile - strength) <= 1, `strength ${r.strengthPercentile}`);
    assert.equal(r.archetype, label);
  }
});

test("sex is needed, and the same numbers rank differently", () => {
  const raw = { unitSystem: "kg", bodyweight: 70, bench: 60, squat: 80, deadlift: 100, runDistance: "5k", runSeconds: 1680 };
  assert.throws(() => parseCanonicalBenchmark(raw, V3), /Sex/);
  assert.throws(() => parseCanonicalBenchmark({ ...raw, sex: "x" }, V3), /Sex/);
  assert.ok(!("sex" in parseCanonicalBenchmark({ ...raw, sex: "male" }, "2.0.0")), "2.0.0 ignores it");
  const man = score("male", 70, [60, 80, 100], "5k", 1680);
  const woman = score("female", 70, [60, 80, 100], "5k", 1680);
  assert.ok(woman.strengthPercentile > man.strengthPercentile && woman.endurancePercentile > man.endurancePercentile);
});

test("athlete types follow the approved gates", () => {
  const cases: Array<[number, number, string]> = [
    [24.9, 24.9, "BASE BUILDER"], [25, 25, "BASE BUILDER"], [39.9, 39.9, "BASE BUILDER"], [40, 32, "BALANCED HYBRID"], [32, 40, "BALANCED HYBRID"], [75, 75, "POWER HYBRID"], [74.9, 75, "BALANCED HYBRID"],
    [60, 25, "STRENGTH BEAST"], [59.9, 24.9, "BASE BUILDER"], [25, 60, "ENDURANCE-LEANING HYBRID"],
    [24.9, 60, "BASE BUILDER"], [24.9, 74.9, "BASE BUILDER"], [24.9, 75, "ENDURANCE MACHINE"], [25, 74.9, "ENDURANCE-LEANING HYBRID"],
    [40, 75, "ENDURANCE MACHINE"], [40.1, 75, "ENDURANCE-LEANING HYBRID"], [7, 53, "BASE BUILDER"],
    [40, 25, "STRENGTH-LEANING HYBRID"], [39.9, 25, "BASE BUILDER"], [40, 24.9, "BASE BUILDER"], [25, 40, "ENDURANCE-LEANING HYBRID"],
    [50, 42, "BALANCED HYBRID"], [100, 0, "STRENGTH BEAST"], [0, 0, "BASE BUILDER"], [100, 100, "POWER HYBRID"],
  ];
  for (const [s, e, label] of cases) assert.equal(getArchetypeV3(s, e), label, `${s}/${e}`);
});

// A name with praise in it must not be lost by getting better.
test("improving one side never gives a worse type", () => {
  for (const step of [5, 1])
    for (let s = 0; s <= 100; s += step)
      for (let e = 0; e <= 100; e += step)
        for (const [s2, e2] of [[s + step, e], [s, e + step]]) {
          if (s2 > 100 || e2 > 100) continue;
          const [from, to] = [getArchetypeV3(s, e), getArchetypeV3(s2, e2)];
          const worse = (to === "BASE BUILDER" && from !== to) || (from === "POWER HYBRID" && to !== from);
          assert.ok(!worse, `${s}/${e} ${from} > ${s2}/${e2} ${to}`);
        }
});

test("a 3.0.0 result is scored, fingerprinted and saved with sex", async () => {
  let saved: PersistResultInput | undefined;
  const asked: string[] = [];
  const repository = {
    loadActiveDataset: async (v: string) => (asked.push(v), DATASET),
    persistResult: async (input: PersistResultInput) => ((saved = input), { result: input as never, replayed: false }),
    loadPlacement: async () => null,
  } as unknown as ScoreRepository;
  const fields = {
    idempotency_key: "key-000001", unit_system: "kg", bodyweight: 70, bench: 60, squat: 80, deadlift: 100,
    run_distance: "10k", run_seconds: 3000, sex: "female",
  };
  const { result } = await createCanonicalResult(repository, fields, V3);
  assert.deepEqual(asked, [V3]);
  assert.equal(result.scoreVersion, V3);
  assert.equal(saved!.sex, "female");
  assert.equal(saved!.canonicalEnduranceSeconds, toFiveKSecondsV3(3000, "10k"));
  const female = saved!.requestFingerprint;
  await createCanonicalResult(repository, { ...fields, sex: "male" }, V3);
  assert.notEqual(saved!.requestFingerprint, female, "another sex is another request");
  await assert.rejects(createCanonicalResult(repository, { ...fields, sex: undefined }, V3), /Sex/);
});

test("request and dataset hashes made before 3.0.0 are unchanged", () => {
  assert.equal(
    computeRequestFingerprint({
      scoreVersion: "2.0.0", displayName: "Test", unitSystem: "kg", bodyweight: 80, bench: 100, squat: 140, deadlift: 180,
      runDistance: "5k", runSeconds: 1500, visibility: "private",
    }),
    "d6d1164ff3e840affafc79e03a2d49651f5cf827ba91065c738b7bb1683a133d",
  );
  const values = Array.from({ length: 40 }, (_, i) => i * 2);
  assert.equal(
    computeDatasetHash({
      scoreVersion: "2.0.0", datasetKind: "legacy_mixed_provisional", eligibleSampleSize: 40,
      strengthReference: values, enduranceReference: values,
    }),
    "61a9d3d79d2a5187f334f24ea5db866f53b26909e8699a6a8cb242df3e43fe2b",
  );
});

// --- Blueprint orders ---------------------------------------------------------

const order = (over: Record<string, unknown> = {}) => ({
  sex: "female", bodyweight_kg: 70, bench_kg: 60, squat_kg: 80, deadlift_kg: 100, run_distance: "10k", run_seconds: 3000,
  endurance_seconds: toFiveKSecondsV3(3000, "10k"), unit_system: "kg", dataset_version_id: ID, score_version: V3, ...over,
});

test("an order keeps the rules of its own version, and is read back unchanged", () => {
  const built = buildSnapshot(order(), validAnswers());
  assert.ok(built.ok);
  assert.equal(built.snapshot.benchmark.sex, "female");
  assert.equal(snapshotSchemaVersion(built.snapshot), 2);
  assert.deepEqual(readStoredSnapshot(2, built.snapshot), built.snapshot);
  assert.equal(readStoredSnapshot(1, built.snapshot), null);

  for (const bad of [{ sex: undefined }, { sex: "x" }, { bench_kg: null }, { endurance_seconds: engineFor("2.0.0").runToStored(3000, "10k") }]) {
    assert.equal(buildSnapshot(order(bad), validAnswers()).ok, false, JSON.stringify(bad));
  }
  const old = { ...order({ score_version: "2.0.0", endurance_seconds: engineFor("2.0.0").runToStored(3000, "10k") }) };
  assert.equal(buildSnapshot(old, validAnswers()).ok, false, "2.0.0 never took sex");
  delete (old as Record<string, unknown>).sex;
  const v1 = buildSnapshot(old, validAnswers());
  assert.ok(v1.ok);
  assert.equal(snapshotSchemaVersion(v1.snapshot), 1);
  assert.ok(!("sex" in v1.snapshot.benchmark));
});

test("a 3.0.0 Blueprint: ranked within sex, with targets in the athlete's own distance", async () => {
  const built = buildSnapshot(order(), validAnswers());
  assert.ok(built.ok);
  const loader = { loadDatasetVersion: async () => DATASET };
  assert.equal(await canSellBlueprint(built.snapshot, loader), true);

  const r = await prepareBlueprint(built.snapshot, loader);
  assert.ok(r.ok);
  const direct = score("female", 70, [60, 80, 100], "10k", 3000);
  assert.deepEqual(
    [r.prepared.computed.strengthPercentile, r.prepared.computed.endurancePercentile, r.prepared.computed.hq, r.prepared.computed.archetype],
    [direct.strengthPercentile, direct.endurancePercentile, direct.hybridScore, direct.archetype],
  );
  const push = r.prepared.scenarios.find((s) => s.id === "endurance_push")!;
  const cut = scenarioTargets(push, {
    unitSystem: "kg", benchKg: 60, squatKg: 80, deadliftKg: 100, run: { distance: "10k", seconds: 3000 }, scoreVersion: V3,
  })!.run!.fasterBySeconds!;
  assert.equal(r.prepared.diagnosis.scenarioTargets.endurance_push!.run!.fasterBySeconds, cut);
  assert.ok(cut > 80 && cut < 160, `about 4% off a 50:00 10K, got ${cut} s`);
  for (const s of r.prepared.scenarios) if (s.projected) assert.ok(s.projected.hqDelta >= 0, s.id);
});

test("the fastest runner in the reference has nothing left to gain", async () => {
  const built = buildSnapshot(order({ sex: "male", run_distance: "5k", run_seconds: 800, endurance_seconds: 800 }), validAnswers());
  assert.ok(built.ok);
  const r = await prepareBlueprint(built.snapshot, { loadDatasetVersion: async () => DATASET });
  assert.ok(r.ok);
  assert.equal(r.prepared.scenarios.find((s) => s.id === "endurance_push")!.unavailableReason, "endurance_at_cap");
});
