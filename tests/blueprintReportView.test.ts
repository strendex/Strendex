// Blueprint v2 screen: what each section shows, from the six sample athletes.
// lib/blueprint/reportView.ts — pure, so every value on the page is checked here.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SAMPLE_IDS, sampleResult } from "../lib/blueprint/devSample";
import { isBlueprintV2Result } from "../lib/blueprint/reportTypes";
import {
  afterWeek8Cards,
  formatHours,
  glanceView,
  goalView,
  hasRunUnits,
  introSentence,
  liftCards,
  ordinal,
  paceCards,
  pacesIntro,
  planBRows,
  recoveryCards,
  scenarioRows,
  summaryBars,
  weekView,
} from "../lib/blueprint/reportView";
import { interpretDelivery } from "../lib/athleteReview/deliveryClient";
import { fixtureResponse } from "./fixtures/blueprint";

const A = sampleResult("a");
const ALL = SAMPLE_IDS.map((id) => ({ id, r: sampleResult(id) }));

describe("formatting", () => {
  it("writes percentiles as ordinals", () => {
    assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 62, 98, 98.4, 100].map(ordinal), [
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "62nd", "98th", "98th", "100th",
    ]);
  });

  it("writes training time as hours and minutes", () => {
    assert.equal(formatHours(275), "4h 35m");
    assert.equal(formatHours(55), "55m");
    assert.equal(formatHours(120), "2h 00m");
  });
});

describe("reference athlete (sample a)", () => {
  it("introduces the plan from its template and goal", () => {
    assert.equal(introSentence(A.plan), "An 8-week plan built around your bench goal, with your running held steady.");
  });

  it("shows ordinal percentiles for strength and running", () => {
    const bars = summaryBars(A);
    assert.deepEqual(bars.map((b) => b.label), ["Strength", "Running"]);
    for (const b of bars) assert.match(b.text, /^\d+(st|nd|rd|th) percentile$/);
  });

  it("puts the bench goal first, rounded to the step", () => {
    const g = goalView(A.plan)!;
    assert.equal(g.big, "107.5 kg");
    assert.equal(g.caption, "bench press, up from 100 kg");
    assert.deepEqual(g.rows, [
      { label: "Squat", value: "140 kg → 142.5 kg" },
      { label: "Deadlift", value: "180 kg → 185 kg" },
      { label: "5K", value: "hold 22:30, test in week 8" },
    ]);
  });

  it("builds week 1 from the plan, in km or mi", () => {
    const km = weekView(A.plan, 0, "km");
    assert.equal(km.range, "Phase 1 of 3 · weeks 1–2");
    assert.equal(km.title, "Week 1 · Find your footing");
    assert.deepEqual(km.tiles.map((t) => t.value), ["77.5 kg", "24 km", "55 min", "4h 35m"]);
    assert.deepEqual(km.tiles.map((t) => t.label), ["bench weight", "running this week", "long run", "total training"]);
    assert.deepEqual(km.sessions.map((s) => s.title), ["Bench + squat", "Easy run", "Tempo run", "Bench + deadlift", "Rest", "Bench + light legs", "Long run"]);
    assert.deepEqual(km.sessions.map((s) => s.dot), ["lift", "run", "run", "lift", "rest", "lift", "run"]);
    assert.equal(km.sessions[4].mins, "");
    const mi = weekView(A.plan, 0, "mi");
    assert.equal(mi.tiles[1].value, "15 mi");
    assert.equal(mi.sessions[1].items[1].spec, "9:15–9:55 /mi");
    assert.equal(weekView(A.plan, 7, "km").tiles[0].value, "Test");
  });

  it("numbers how-to steps only when there are several", () => {
    const w = weekView(A.plan, 0, "km");
    assert.match(w.sessions[0].how[0], /^1\. Ramp-up/);
    assert.equal(weekView(A.plan, 1, "km").sessions[6].how[0], "Start slower than feels necessary and stay easy to the end.");
  });

  it("switches the at-a-glance table between km and mi", () => {
    const total = (u: "km" | "mi") => glanceView(A.plan, u).find((r) => r.kind === "total")!;
    assert.equal(total("km").sub, "per week · km");
    assert.equal(total("mi").sub, "per week · mi");
    assert.equal(total("km").cells[0], "24");
    assert.equal(total("mi").cells[0], "15");
  });

  it("shows only the paces the plan uses, with the days they're used", () => {
    const cards = paceCards(A.plan, "km");
    assert.deepEqual(cards.map((c) => [c.label, c.value, c.suffix]), [
      ["Easy · Tue and Sun", "5:45–6:10", " /km"],
      ["Tempo · Wednesday", "4:45–4:55", " /km"],
      ["5K pace · week 8 test", "4:30", " /km"],
    ]);
    assert.equal(paceCards(A.plan, "mi")[0].value, "9:15–9:55");
    assert.match(pacesIntro(A.plan), /^Worked out from your 5K of 22:30\. Paces are a guide/);
  });

  it("gives each lift a week-1 warm-up from the empty bar", () => {
    const cards = liftCards(A.plan);
    assert.deepEqual(cards.map((c) => c.name), ["Bench press", "Squat", "Deadlift"]);
    assert.deepEqual(cards[0].steps, [
      { w: "20 kg bar", r: "× 10" },
      { w: "47.5 kg", r: "× 5" },
      { w: "62.5 kg", r: "× 3" },
    ]);
    for (const c of cards) assert.equal(c.cues.length, 3);
  });

  it("names this plan's own days in the fixed advice", () => {
    const rows = planBRows(A.plan);
    assert.equal(rows.find((r) => r.title === "Feeling run down")!.text, "Do one less set on each lift and make Wednesday an easy run. Back to normal next week.");
    assert.equal(
      rows.find((r) => r.title === "Travelling or busy")!.text,
      "Keep Monday's bench session, Wednesday's tempo and Sunday's long run. Those three matter most.",
    );
    const recovery = recoveryCards(A.plan, A.recoveryAnswers);
    assert.equal(recovery[0].text, "Aim for 7–9 hours. You said your sleep is fair, so this is your easiest win.");
    assert.deepEqual(recovery[2], { title: "Rest day", text: "Friday is part of the plan. A walk is fine. Extra training is not." });
  });

  it("lists what would move the score, marking this plan", () => {
    const { rows, note } = scenarioRows(A);
    assert.ok(rows.length >= 2);
    const mine = rows.find((r) => r.isPlan)!;
    assert.match(mine.label, /^This plan: bench 107\.5 kg/);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].to >= rows[i].to);
    assert.ok(note === null || /This plan/.test(note));
  });

  it("writes after-week-8 outcomes for this plan's lift and run", () => {
    assert.deepEqual(afterWeek8Cards(A).map((c) => c.kicker), ["More bench reps, 5K held", "Bench up, 5K slower", "Little change"]);
  });
});

describe("every sample athlete", () => {
  it("shows no empty sections and only the paces its sessions use", () => {
    for (const { id, r } of ALL) {
      const p = r.plan;
      const cards = paceCards(p, "km");
      assert.deepEqual(cards.map((c) => c.zone), p.paces?.used.filter((z) => z !== "test" || p.paces?.test) ?? [], id);
      for (const c of cards) assert.ok(c.value && c.text, id);
      for (let w = 0; w < 8; w++) {
        const v = weekView(p, w, "km");
        assert.ok(v.tiles.length >= 1 && v.note.length > 0, id);
        for (const t of v.tiles) assert.doesNotMatch(t.value, /undefined|NaN|null/, id);
        for (const s of v.sessions) {
          for (const it of s.items) assert.ok(it.name && it.spec, `${id} ${s.day}`);
          assert.ok(s.line.length > 0, `${id} ${s.day}`);
        }
      }
      for (const c of liftCards(p)) assert.ok(c.cues.length === 3, id);
      assert.ok(planBRows(p).every((row) => row.text.length > 0), id);
      assert.ok(afterWeek8Cards(r).length >= 2, id);
      const goal = goalView(p);
      assert.ok(goal && goal.big && goal.caption, id);
    }
  });

  it("hides the km / mi switch and pace cards when there are no running numbers to switch", () => {
    const e = sampleResult("e");
    assert.deepEqual(paceCards(e.plan, "km"), []);
    assert.equal(e.plan.flags.runWalk, true);
    assert.equal(hasRunUnits(e.plan), e.plan.weeks.some((w) => w.totals.runDistance !== null));
    assert.ok(hasRunUnits(A.plan));
  });

  it("shows the endurance runner's run as the goal", () => {
    const g = goalView(sampleResult("c").plan)!;
    assert.equal(g.big, "46:05");
    assert.equal(g.caption, "10K, down from 48:00");
  });

  it("uses lb and 5 lb steps for the lb lifter", () => {
    const b = sampleResult("b");
    assert.equal(goalView(b.plan)!.big, "340 lb");
    assert.deepEqual(liftCards(b.plan)[0].steps[0], { w: "45 lb bar", r: "× 10" });
    assert.equal(weekView(b.plan, 0, "mi").tiles[1].value.endsWith(" mi"), true);
  });
});

describe("report formats", () => {
  it("recognises a v2 report and leaves the original format to ReportView", () => {
    assert.equal(isBlueprintV2Result(A), true);
    assert.equal(isBlueprintV2Result(fixtureResponse()), false);
    assert.equal(isBlueprintV2Result({ ...A, plan: { ...A.plan, version: 2 } }), false);
  });

  it("delivers either format to the page", () => {
    const v2 = interpretDelivery({ state: "complete", orderId: "x", result: JSON.parse(JSON.stringify(A)) });
    assert.ok(v2.result && isBlueprintV2Result(v2.result));
    const v1 = interpretDelivery({ state: "complete", orderId: "x", result: fixtureResponse() });
    assert.ok(v1.result && !isBlueprintV2Result(v1.result));
  });
});
