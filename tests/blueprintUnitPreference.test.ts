// The report's remembered units (lib/blueprint/unitPreference.ts): valid values
// round-trip, anything else — or storage that throws — falls back to defaults.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import BlueprintReport from "../app/athlete-review/components/blueprint-v2/BlueprintReport";
import { sampleResult } from "../lib/blueprint/devSample";
import { defaultUnits } from "../lib/blueprint/reportView";
import {
  MILE_REGIONS,
  UNITS_STORAGE_KEY,
  browserRunUnit,
  loadUnits,
  parseUnits,
  readSavedUnits,
  regionOf,
  runUnitForLanguage,
  saveUnits,
} from "../lib/blueprint/unitPreference";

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

describe("the distance unit the report opens on, from the browser's region", () => {
  it("reads the region from a language tag", () => {
    const cases: Array<[string | null | undefined, string | null]> = [
      ["en-US", "US"], ["en-us", "US"], ["en_US", "US"], ["es-US", "US"], ["zh-Hant-TW", "TW"], ["es-419", "419"],
      ["my-MM", "MM"], ["en-LR", "LR"], ["en-GB", "GB"], ["en", null], ["", null], ["  ", null], [null, null], [undefined, null],
    ];
    for (const [tag, region] of cases) assert.equal(regionOf(tag), region, String(tag));
  });

  it("is miles only for the US, Liberia and Myanmar, and kilometres everywhere else or when unknown", () => {
    assert.deepEqual([...MILE_REGIONS], ["US", "LR", "MM"]);
    for (const tag of ["en-US", "es-US", "en-us", "en_US", "en-LR", "my-MM", "my-Mymr-MM"]) assert.equal(runUnitForLanguage(tag), "mi", tag);
    for (const tag of ["en-GB", "en-CA", "fr-CA", "en-AU", "de-DE", "es-419", "en", "zh-Hant-TW", "", "not a tag!", undefined, null]) {
      assert.equal(runUnitForLanguage(tag), "km", String(tag));
    }
  });

  it("reads navigator.language in a browser, and nothing on the server", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", { value: { language: "en-US" }, configurable: true });
      assert.equal(browserRunUnit(), "mi");
      Object.defineProperty(globalThis, "navigator", { value: { language: "en-GB" }, configurable: true });
      assert.equal(browserRunUnit(), "km");
      Object.defineProperty(globalThis, "navigator", {
        get() { throw new Error("blocked"); },
        configurable: true,
      });
      assert.equal(browserRunUnit(), null);
      Object.defineProperty(globalThis, "navigator", { value: undefined, configurable: true });
      assert.equal(browserRunUnit(), null);
    } finally {
      if (original) Object.defineProperty(globalThis, "navigator", original);
      else delete (globalThis as { navigator?: unknown }).navigator;
    }
  });

  it("opens on the athlete's weight unit and the browser's distance unit; a saved choice still wins", () => {
    const b = sampleResult("b").plan; // lb, mi
    const a = sampleResult("a").plan; // kg, km
    assert.deepEqual(defaultUnits(a), { weight: "kg", run: "km" });
    assert.deepEqual(defaultUnits(a, "mi"), { weight: "kg", run: "mi" });
    assert.deepEqual(defaultUnits(b, "km"), { weight: "lb", run: "km" });
    assert.deepEqual(defaultUnits(b, null), { weight: "lb", run: "mi" });
    // The page's order: a saved choice, else these defaults.
    const saved = parseUnits('{"weight":"kg","run":"km"}');
    assert.deepEqual(saved ?? defaultUnits(b, "mi"), { weight: "kg", run: "km" });
  });

  it("the server render keeps the plan's own distance unit whatever the browser says", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", { value: { language: "en-US" }, configurable: true });
      const html = renderToStaticMarkup(createElement(BlueprintReport, { result: sampleResult("a") }));
      assert.match(html, /aria-label="Units: kg · km"/);
    } finally {
      if (original) Object.defineProperty(globalThis, "navigator", original);
      else delete (globalThis as { navigator?: unknown }).navigator;
    }
  });
});
