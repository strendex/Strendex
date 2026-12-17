// Strength for 3.0.0: the approved calibration, fairness across bodyweight, and
// proof that the saved reference population belongs to the saved model.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { VALIDATION_BOUNDS, percentileMidrank } from "../lib/scoring/core";
import { strengthIndexV3, type Sex } from "../lib/scoring/core/v3/strength";

const reference = JSON.parse(
  readFileSync(new URL("../data/scoring/3.0.0/strength.json", import.meta.url), "utf8"),
) as Record<Sex, number[]> & { people: number; competitorShare: number };

const pct = (sex: Sex, bodyweightKg: number, benchKg: number, squatKg: number, deadliftKg: number) =>
  percentileMidrank(reference[sex], strengthIndexV3({ sex, bodyweightKg, benchKg, squatKg, deadliftKg }));

test("the six approved calibration people keep their approved strength percentiles", () => {
  const people: [Sex, number, number, number, number, number][] = [
    ["male", 80, 80, 100, 120, 13],
    ["male", 80, 100, 140, 180, 64],
    ["male", 80, 130, 180, 220, 91],
    ["female", 65, 35, 50, 70, 7],
    ["female", 65, 50, 75, 95, 45],
    ["female", 65, 70, 105, 130, 89],
  ];
  for (const [sex, bw, b, s, d, want] of people) {
    assert.ok(Math.abs(pct(sex, bw, b, s, d) - want) <= 1, `${sex} ${b}/${s}/${d}: ${pct(sex, bw, b, s, d)}`);
  }
});

test("the reference is 20,000 people per sex, centred on 50 and inside 0-100", () => {
  for (const sex of ["male", "female"] as const) {
    const values = reference[sex];
    assert.equal(values.length, 20_000);
    assert.ok(values.every((v, i) => v >= 0 && v <= 100 && (i === 0 || v >= values[i - 1])));
    assert.ok(Math.abs(values[10_000] - 50) < 1.5, `${sex} middle ${values[10_000]}`);
  }
  assert.equal(reference.competitorShare, 0.25);
});

test("more weight on any lift never lowers strength", () => {
  for (const sex of ["male", "female"] as const) {
    const base = { sex, bodyweightKg: 70, benchKg: 60, squatKg: 80, deadliftKg: 100 };
    for (const lift of ["benchKg", "squatKg", "deadliftKg"] as const) {
      assert.ok(strengthIndexV3({ ...base, [lift]: base[lift] + 5 }) > strengthIndexV3(base));
    }
  }
});

test("at the same lifts, being heavier never raises strength, at any accepted bodyweight", () => {
  const { min, max } = VALIDATION_BOUNDS.bodyweightKg;
  for (const sex of ["male", "female"] as const) {
    let last = Infinity;
    for (let bodyweightKg = min; bodyweightKg <= max; bodyweightKg++) {
      const now = strengthIndexV3({ sex, bodyweightKg, benchKg: 60, squatKg: 80, deadliftKg: 100 });
      assert.ok(now <= last, `${sex} ${bodyweightKg} kg`);
      last = now;
    }
  }
});

test("the same lifts rank a woman higher than a man, and sex is required", () => {
  assert.ok(pct("female", 70, 60, 90, 110) > pct("male", 70, 60, 90, 110));
  assert.throws(
    () => strengthIndexV3({ sex: undefined as unknown as Sex, bodyweightKg: 70, benchKg: 60, squatKg: 90, deadliftKg: 110 }),
    /Sex must be/,
  );
});
