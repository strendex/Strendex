// Blueprint v2 screen: server-rendered markup for all six sample athletes, the
// original report format still rendering with ReportView, and the design
// preview's production lock.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import BlueprintReport from "../app/athlete-review/components/blueprint-v2/BlueprintReport";
import ReportView from "../app/athlete-review/components/ReportView";
import { SAMPLE_IDS, sampleResult } from "../lib/blueprint/devSample";
import { previewAllowed } from "../lib/blueprint/previewAccess";
import { DISCLAIMER } from "../lib/blueprint/reportView";
import type { ReportUnits } from "../lib/blueprint/types";
import { fixtureResponse } from "./fixtures/blueprint";

type RenderOptions = { initialUnits?: ReportUnits; initialUnitsOpen?: boolean };
const render = (id: (typeof SAMPLE_IDS)[number], initialWeek = 0, options: RenderOptions = {}) =>
  renderToStaticMarkup(createElement(BlueprintReport, { result: sampleResult(id), initialWeek, ...options }));

const SECTIONS = [
  "Your Performance Blueprint",
  "Your training, week by week",
  "All 8 weeks at a glance",
  "Why the plan is built this way",
  "Lifting well",
  "When things don&#x27;t go to plan",
  "Recovery basics",
  "After week 8",
  "What would move your score most?",
  "Scores and the plan are calculated by Strendex. Two short passages may be written by AI from your results and answers. Training guidance, not medical advice.",
];

describe("Blueprint v2 report markup", () => {
  it("renders every section, in order, for every sample", () => {
    for (const id of SAMPLE_IDS) {
      const html = render(id);
      let at = -1;
      for (const s of SECTIONS) {
        const i = html.indexOf(s);
        assert.ok(i > at, `${id}: "${s}" missing or out of order`);
        at = i;
      }
      assert.doesNotMatch(html, /undefined|NaN|\{\{|\[object Object\]/, id);
    }
  });

  it("renders the reference athlete's week 1 and its paces", () => {
    const html = render("a");
    for (const text of [
      "Week 1 · Find your footing",
      "Bench + squat",
      "4 sets of 5–8 reps at 77.5 kg",
      "Your one hard run of the week. This keeps your speed.",
      "5:45–6:10",
      "Your running paces",
      "Tempo · Wednesday",
      "th percentile",
      "107.5 kg",
    ]) {
      assert.ok(html.includes(text), text);
    }
    assert.ok(!html.includes("Intervals ·"), "no interval pace card without interval sessions");
  });

  it("has no box on how it was made, and closes in the paywall's words", () => {
    assert.doesNotMatch(render("a"), /How this Blueprint was made|Fitness and technology/);
    const paywall = readFileSync(new URL("../app/athlete-review/components/PaywallScreen.tsx", import.meta.url), "utf8");
    assert.ok(paywall.replace(/\s+/g, " ").includes(DISCLAIMER));
  });

  it("opens any week", () => {
    assert.ok(render("a", 7).includes("Week 8 · Peak and test"));
    assert.ok(render("a", 7).includes("Bench, squat + deadlift test"));
  });

  it("hides the pace cards for a run/walk athlete", () => {
    assert.ok(!render("e").includes("Your running paces"));
  });

  it("keeps its surfaces on its own wrapper and takes strength and endurance from the site", () => {
    const html = render("a");
    assert.match(html, /--bp-panel:#16191F/i);
    assert.match(html, /--bp-inner:#121419/i);
    assert.match(html, /--bp-track:#23272F/i);
    const globals = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
    assert.doesNotMatch(globals, /--bp-/i);
    assert.match(globals, /--strength:\s*#6E9BFF/i);
    assert.match(globals, /--endurance:\s*#FF9F4A/i);
    assert.doesNotMatch(html, /6E9BFF|FF9F4A|DFFF00/i, "no second copy of the site's colours");
    assert.match(html, /var\(--strength\)/);
    assert.match(html, /var\(--endurance\)/);
  });

  it("still renders the original report format with ReportView", () => {
    const html = renderToStaticMarkup(createElement(ReportView, { result: fixtureResponse(), onRetake: () => {} }));
    assert.ok(html.includes("Your Performance Blueprint"));
    assert.ok(!html.includes("All 8 weeks at a glance"));
  });
});

describe("units control", () => {
  it("replaces the km / mi switch with one closed pill showing the athlete's units", () => {
    const html = render("a");
    assert.ok(!html.includes('aria-label="Running units"'), "old km / mi switch is gone");
    assert.match(html, /aria-expanded="false"[^>]*aria-label="Units: kg · km"|aria-label="Units: kg · km"[^>]*aria-expanded="false"/);
    assert.ok(!html.includes('role="dialog"'));
    assert.match(render("b"), /aria-label="Units: lb · mi"/);
  });

  it("opens a popover with Weight and Distance rows of real buttons", () => {
    const html = render("a", 0, { initialUnitsOpen: true });
    assert.match(html, /aria-expanded="true"/);
    assert.match(html, /role="dialog" aria-label="Units"/);
    assert.ok(html.includes(">Weight<") && html.includes(">Distance<"));
    assert.equal((html.match(/<button[^>]*aria-pressed="true"[^>]*>(kg|km)<\/button>/g) ?? []).length, 2);
    assert.equal((html.match(/<button[^>]*aria-pressed="false"[^>]*>(lb|mi)<\/button>/g) ?? []).length, 2);
  });

  it("applies the weight unit to the whole report", () => {
    const html = render("a", 0, { initialUnits: { weight: "lb", run: "km" } });
    for (const text of ["4 sets of 5–8 reps at 170 lb", "235 lb", "45 lb bar", "4 × 5–8 · lb", "This plan: bench 235 lb", "24 km"]) {
      assert.ok(html.includes(text), text);
    }
    assert.doesNotMatch(html, /\d kg\b/, "no kg weight left anywhere on the page");
  });

  it("shows only the weight row when the plan has no running distances", () => {
    const html = render("e", 0, { initialUnitsOpen: true });
    assert.match(html, /aria-label="Units: kg"/);
    assert.ok(html.includes(">Weight<") && !html.includes(">Distance<"));
  });
});

describe("design preview lock", () => {
  it("allows only a Vercel preview or next dev", () => {
    assert.equal(previewAllowed({ VERCEL_ENV: "preview", NODE_ENV: "production" }), true);
    assert.equal(previewAllowed({ NODE_ENV: "development" }), true);
    assert.equal(previewAllowed({ VERCEL_ENV: "production", NODE_ENV: "production" }), false);
    assert.equal(previewAllowed({ NODE_ENV: "production" }), false);
    assert.equal(previewAllowed({ NODE_ENV: "test" }), false);
    assert.equal(previewAllowed({}), false);
  });

  it("checks the lock before doing anything, on every request", () => {
    const src = readFileSync(new URL("../app/blueprint-preview/page.tsx", import.meta.url), "utf8");
    assert.match(src, /export const dynamic = "force-dynamic"/);
    assert.match(src, /index: false/);
    const body = src.slice(src.indexOf("export default async function"));
    const lock = body.indexOf("if (!previewAllowed(process.env)) notFound();");
    assert.ok(lock > 0 && lock < body.indexOf("await searchParams") && lock < body.indexOf("sampleResult("));
  });
});
