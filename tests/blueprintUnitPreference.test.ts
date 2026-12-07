// The report's remembered units (lib/blueprint/unitPreference.ts): valid values
// round-trip, anything else — or storage that throws — falls back to defaults.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { UNITS_STORAGE_KEY, loadUnits, parseUnits, readSavedUnits, saveUnits } from "../lib/blueprint/unitPreference";

const DEFAULTS = { weight: "kg", run: "km" } as const;

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

const broken = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

describe("remembered report units", () => {
  it("round-trips a choice", () => {
    const storage = memoryStorage();
    saveUnits(storage, { weight: "lb", run: "mi" });
    assert.equal(storage.data.get(UNITS_STORAGE_KEY), '{"weight":"lb","run":"mi"}');
    assert.deepEqual(loadUnits(storage, DEFAULTS), { weight: "lb", run: "mi" });
  });

  it("falls back to the defaults when nothing valid is saved", () => {
    assert.deepEqual(loadUnits(memoryStorage(), DEFAULTS), DEFAULTS);
    assert.deepEqual(loadUnits(null, DEFAULTS), DEFAULTS);
    for (const raw of ["", "not json", "null", "[]", '{"weight":"kg"}', '{"weight":"st","run":"km"}', '{"weight":"kg","run":"yd"}']) {
      assert.equal(parseUnits(raw), null, raw);
    }
  });

  it("never throws when storage is blocked", () => {
    assert.equal(readSavedUnits(broken), null);
    assert.deepEqual(loadUnits(broken, DEFAULTS), DEFAULTS);
    assert.doesNotThrow(() => saveUnits(broken, { weight: "lb", run: "mi" }));
  });
});
