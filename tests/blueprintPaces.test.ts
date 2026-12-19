// Blueprint plan engine: paces, Riegel conversion and distance rounding.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  equivalentSeconds,
  fiveKEquivalentSeconds,
  formatClock,
  parseClock,
  planDistance,
  sumDistances,
  zoneRange,
} from "../lib/blueprint/paces";
import { RIEGEL_EXPONENT } from "../lib/scoring/core";

describe("5K equivalent (Riegel)", () => {
  it("passes a 5K through unchanged", () => {
    assert.equal(fiveKEquivalentSeconds({ distance: "5k", seconds: 1350 }), 1350);
  });

  it("converts other distances with the scoring engine's exponent", () => {
    assert.equal(
      fiveKEquivalentSeconds({ distance: "10k", seconds: 2880 }),
      2880 * Math.pow(0.5, RIEGEL_EXPONENT),
    );
    // 3 mi in 21:00 → 1307.6 s as a 5K.
    assert.equal(Math.round(fiveKEquivalentSeconds({ distance: "3mi", seconds: 1260 }) * 10) / 10, 1307.6);
    assert.ok(equivalentSeconds({ distance: "5k", seconds: 1500 }, "10k") > 3000);
  });
});

describe("pace zones", () => {
  const base = 1350 / 5; // 22:30 5K → 4:30 /km

  it("matches the reference check in km", () => {
    assert.equal(zoneRange(base, "easy").display.km, "5:45–6:10 /km");
    assert.equal(zoneRange(base, "tempo").display.km, "4:45–4:55 /km");
    assert.equal(zoneRange(base, "interval").display.km, "4:25–4:35 /km");
  });

  it("works out miles from the unrounded pace, not the rounded km value", () => {
    assert.equal(zoneRange(base, "easy").display.mi, "9:15–9:55 /mi");
    assert.equal(zoneRange(base, "tempo").display.mi, "7:40–7:55 /mi");
    assert.equal(zoneRange(base, "interval").display.mi, "7:10–7:25 /mi");
  });

  it("orders easy slower than tempo slower than intervals, with no overlap, in both units", () => {
    for (let p = 150; p <= 700; p += 3) {
      const e = zoneRange(p, "easy");
      const t = zoneRange(p, "tempo");
      const i = zoneRange(p, "interval");
      for (const r of [e, t, i]) {
        for (const v of [r.fastSecPerKm, r.slowSecPerKm, r.fastSecPerMi, r.slowSecPerMi]) assert.equal(v % 5, 0);
        assert.ok(r.fastSecPerKm <= r.slowSecPerKm && r.fastSecPerMi <= r.slowSecPerMi);
      }
      assert.ok(e.fastSecPerKm > t.slowSecPerKm && t.fastSecPerKm > i.slowSecPerKm, `km at ${p}`);
      assert.ok(e.fastSecPerMi > t.slowSecPerMi && t.fastSecPerMi > i.slowSecPerMi, `mi at ${p}`);
    }
  });
});

describe("distances and clocks", () => {
  it("rounds a distance to the nearest half unit in km and in mi", () => {
    const d = planDistance(7.34);
    assert.deepEqual([d.km, d.mi], [7.5, 4.5]);
    assert.deepEqual(d.display, { km: "≈7.5 km", mi: "≈4.5 mi" });
    assert.equal(planDistance(9.2).display.km, "≈9 km");
  });

  it("rounds a weekly total once, from the unrounded session estimates", () => {
    const total = sumDistances([planDistance(7.55), planDistance(7.34), planDistance(9.23)])!;
    assert.equal(total.km, 24);
    assert.equal(total.mi, 15);
    assert.equal(sumDistances([]), null);
  });

  it("formats and parses clock times", () => {
    assert.equal(formatClock(270), "4:30");
    assert.equal(formatClock(3725), "1:02:05");
    assert.equal(parseClock("22:30"), 1350);
    assert.equal(parseClock("1:45:00"), 6300);
    assert.equal(parseClock("sub 20"), null);
  });
});
