import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MAX_ESTIMATE_REPS,
  REPS_INVALID_MESSAGE,
  REPS_MISSING_MESSAGE,
  REPS_TOO_HIGH_MESSAGE,
  estimateOneRepMax,
  estimatedMaxInput,
  parseReps,
} from "../lib/scoring/oneRepMax";

describe("estimateOneRepMax (Epley)", () => {
  it("returns the weight itself for a single rep", () => {
    assert.equal(estimateOneRepMax(225, 1), 225);
    assert.equal(estimateOneRepMax(102.5, 1), 102.5);
  });

  it("applies weight × (1 + reps / 30)", () => {
    assert.equal(estimateOneRepMax(300, 3), 330);
    assert.equal(estimateOneRepMax(225, 10), 300);
    assert.ok(Math.abs(estimateOneRepMax(100, 5) - 116.6667) < 1e-3);
  });

  it("is unit-agnostic (kg in, kg out)", () => {
    assert.equal(estimateOneRepMax(150, 3), 165);
  });
});

describe("parseReps", () => {
  it("accepts whole numbers 1 to 10", () => {
    for (let r = 1; r <= MAX_ESTIMATE_REPS; r++) assert.deepEqual(parseReps(String(r)), { ok: true, reps: r });
    assert.deepEqual(parseReps(" 5 "), { ok: true, reps: 5 });
  });

  it("rejects more than 10 reps with the agreed message", () => {
    assert.deepEqual(parseReps("11"), { ok: false, message: REPS_TOO_HIGH_MESSAGE });
    assert.deepEqual(parseReps("25"), { ok: false, message: REPS_TOO_HIGH_MESSAGE });
    assert.equal(REPS_TOO_HIGH_MESSAGE, "Use a set of 10 reps or fewer");
  });

  it("rejects empty, zero, decimals and junk", () => {
    assert.deepEqual(parseReps(""), { ok: false, message: REPS_MISSING_MESSAGE });
    assert.deepEqual(parseReps("0"), { ok: false, message: REPS_INVALID_MESSAGE });
    assert.deepEqual(parseReps("2.5"), { ok: false, message: REPS_INVALID_MESSAGE });
    assert.deepEqual(parseReps("-3"), { ok: false, message: REPS_INVALID_MESSAGE });
    assert.deepEqual(parseReps("abc"), { ok: false, message: REPS_INVALID_MESSAGE });
  });
});

describe("estimatedMaxInput", () => {
  it("rounds a real estimate to a whole unit", () => {
    assert.equal(estimatedMaxInput("250", "4"), "283"); // 283.33
    assert.equal(estimatedMaxInput("100", "5"), "117"); // 116.67
  });

  it("passes the weight through unchanged for one rep", () => {
    assert.equal(estimatedMaxInput("287.5", "1"), "287.5");
  });

  it("is empty until both values are usable", () => {
    assert.equal(estimatedMaxInput("", "5"), "");
    assert.equal(estimatedMaxInput("200", ""), "");
    assert.equal(estimatedMaxInput("200", "12"), "");
    assert.equal(estimatedMaxInput("0", "5"), "");
    assert.equal(estimatedMaxInput("-100", "5"), "");
  });
});
