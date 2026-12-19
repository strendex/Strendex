// 2.0.0 is frozen. Results and paid Blueprints made with it are rebuilt from
// their inputs, so every number it gives must stay exactly the same for ever.
//
// If this test fails, the change belongs in a newer version. Do not update the
// fingerprints below.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  RUN_DISTANCES,
  RUN_DISTANCE_IDS,
  canonicalScoreFromPercentiles,
  computeEnduranceIndex,
  computeStrengthIndex,
  getArchetype,
  getTier,
  percentileMidrank,
  toCanonicalEnduranceSeconds,
} from "../lib/scoring/core";
import { fromCanonicalEnduranceSeconds } from "../lib/athleteReview/targets";

const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

test("2.0.0 run conversion and endurance index", () => {
  const out: unknown[] = [];
  for (const d of RUN_DISTANCE_IDS) {
    const { minSeconds, maxSeconds } = RUN_DISTANCES[d];
    for (let i = 0; i <= 200; i++) {
      const s = Math.round(minSeconds + ((maxSeconds - minSeconds) * i) / 200);
      const c = toCanonicalEnduranceSeconds(s, d);
      out.push([d, s, c, computeEnduranceIndex(c), fromCanonicalEnduranceSeconds(c, d)]);
    }
  }
  assert.equal(fingerprint(out), "45e871b6b94c8fc9");
});

test("2.0.0 strength index", () => {
  const out: number[] = [];
  for (let bw = 40; bw <= 180; bw += 7)
    for (let b = 20; b <= 240; b += 22)
      for (const [s, d] of [[1.1, 1.3], [1.4, 1.8], [1.9, 2.2]])
        out.push(computeStrengthIndex({ bodyweightKg: bw, benchKg: b, squatKg: b * s, deadliftKg: b * d }));
  assert.equal(fingerprint(out), "27f632cb835c5ca3");
});

test("2.0.0 percentile, score, tier and athlete type", () => {
  const group = Array.from({ length: 97 }, (_, i) => ((i * 37) % 101) * 0.9);
  const out: unknown[] = [];
  for (let s = 0; s <= 100; s += 2.5)
    for (let e = 0; e <= 100; e += 2.5) {
      const score = canonicalScoreFromPercentiles(s, e);
      out.push([percentileMidrank(group, s), score, getTier(score), getArchetype(s, e)]);
    }
  assert.equal(fingerprint(out), "a239940f53936f75");
});
