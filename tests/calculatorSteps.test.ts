// The three-step calculator (Dec 2026): the lb/kg switch, when a step is ready,
// and the phone's time wheel. The wheel and the steps are checked through the
// real request builder, so what reaches scoring is what typing always sent.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import BasicsStep from "../app/tool/components/BasicsStep";
import StepPhotos from "../app/tool/components/StepPhotos";
import TimeWheel from "../app/tool/components/TimeWheel";
import type { UnitSystem } from "../lib/scoring/core";
import { REPS_MISSING_MESSAGE, REPS_TOO_HIGH_MESSAGE, estimatedMaxInput } from "../lib/scoring/oneRepMax";
import { EMPTY_RUN_TIME, boxesToText } from "../lib/tool/runTimeBoxes";
import { buildScoreRequestDraft, type ScoreFormValues } from "../lib/tool/scoreSubmission";
import { bodyweightProblem, liftProblem, stepProblem, type StepForm } from "../lib/tool/stepCheck";
import { WHEEL_STOP_MS, moveWheel, setWheel, wheelColumn, wheelDigit, wheelKey, wheelMax, wheelValue } from "../lib/tool/timeWheel";
import { FIELDS_ON_STEP, convertWeightText, switchUnits, type ConvertedFrom, type Weights } from "../lib/tool/unitSwitch";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const tool = read("../app/tool/page.tsx");

const W = (bodyweight: string, bench = "", squat = "", deadlift = ""): Weights => ({ bodyweight, bench, squat, deadlift });
const state = (unit: UnitSystem, weights: Weights, converted: ConvertedFrom = {}) => ({ unit, weights, converted });

describe("lb/kg switch", () => {
  it("on step 1, bodyweight keeps its value and only the unit changes", () => {
    const next = switchUnits(state("lb", W("180")), "kg", FIELDS_ON_STEP[1]);
    assert.equal(next.unit, "kg");
    assert.equal(next.weights.bodyweight, "180");
  });

  it("on step 2, a 180 lb bodyweight never silently becomes 180 kg", () => {
    const next = switchUnits(state("lb", W("180", "225", "315", "405")), "kg", FIELDS_ON_STEP[2]);
    assert.deepEqual(next.weights, W("81.6", "225", "315", "405"));
  });

  it("on step 1, lifts already entered are converted", () => {
    const next = switchUnits(state("kg", W("80", "100", "140", "180")), "lb", FIELDS_ON_STEP[1]);
    assert.deepEqual(next.weights, W("80", "220.5", "308.6", "396.8"));
  });

  it("rounds to one decimal with the one existing conversion", () => {
    assert.equal(convertWeightText("180", "kg"), "81.6");
    assert.equal(convertWeightText("81.6", "lb"), "179.9");
    assert.equal(convertWeightText("100", "lb"), "220.5");
    assert.doesNotMatch(read("../lib/tool/unitSwitch.ts"), /2\.2|0\.453/);
  });

  it("switching back and forth without editing returns exactly what was typed", () => {
    for (const typed of ["180", "181.4", "187.45", "80", "399", "95.25"]) {
      for (const unit of ["lb", "kg"] as const) {
        const other = unit === "lb" ? "kg" : "lb";
        let s = state(unit, W(typed, "225", "315", "405"));
        for (let i = 0; i < 5; i++) {
          s = switchUnits(s, other, FIELDS_ON_STEP[2]);
          s = switchUnits(s, unit, FIELDS_ON_STEP[2]);
          assert.equal(s.weights.bodyweight, typed);
        }
      }
    }
  });

  it("also returns it when switched back from the other step", () => {
    const converted = switchUnits(state("lb", W("180", "225")), "kg", FIELDS_ON_STEP[2]);
    const back = switchUnits(converted, "lb", FIELDS_ON_STEP[1]);
    assert.equal(back.weights.bodyweight, "180");
    // …and the lifts, now out of sight, still weigh the same: 225 kg.
    assert.equal(back.weights.bench, "496");
  });

  it("an edited number is the athlete's own again", () => {
    const converted = switchUnits(state("lb", W("180")), "kg", FIELDS_ON_STEP[2]);
    const edited = { ...converted, weights: { ...converted.weights, bodyweight: "82" } };
    assert.equal(switchUnits(edited, "lb", FIELDS_ON_STEP[2]).weights.bodyweight, "180.8");
  });

  it("leaves empty and unreadable boxes alone, and ignores a tap on the chosen unit", () => {
    const next = switchUnits(state("lb", W("", "", "abc", "0")), "kg", FIELDS_ON_STEP[1]);
    assert.deepEqual(next.weights, W("", "", "abc", "0"));
    const same = state("lb", W("180"));
    assert.equal(switchUnits(same, "lb", FIELDS_ON_STEP[2]), same);
  });

  it("the page switches by step and forgets conversions on Start again", () => {
    assert.match(tool, /FIELDS_ON_STEP\[step === 1 \? 1 : 2\]/);
    assert.match(tool.slice(tool.indexOf("function resetForm()")), /setConverted\(\{\}\)/);
  });
});

const FORM: ScoreFormValues = {
  displayName: "",
  unitSystem: "lb",
  sex: "male",
  bodyweight: "195",
  bench: "275",
  squat: "365",
  deadlift: "425",
  runDistance: "5k",
  runSeconds: 1350,
  runTimeText: "22:30",
  visibility: "private",
};
const EMPTY: ScoreFormValues = { ...FORM, sex: null, bodyweight: "", bench: "", squat: "", deadlift: "", runSeconds: null, runTimeText: "" };
const MAXES = { bench: null, squat: null, deadlift: null };
const form = (over: Partial<ScoreFormValues> = {}, reps: Partial<StepForm["reps"]> = {}): StepForm => ({
  form: { ...FORM, ...over },
  reps: { ...MAXES, ...reps },
});

describe("when a step is ready", () => {
  it("an empty form is not ready on any step", () => {
    const empty = { form: EMPTY, reps: MAXES };
    assert.ok(stepProblem(1, empty));
    assert.ok(stepProblem(2, empty));
    assert.ok(stepProblem(3, empty));
  });

  it("a step never complains about a step that has not been reached", () => {
    const basics = { form: { ...EMPTY, sex: "male" as const, bodyweight: "195" }, reps: MAXES };
    assert.equal(stepProblem(1, basics), null);
    assert.equal(stepProblem(2, { ...basics, form: { ...basics.form, bench: "275", squat: "365", deadlift: "425" } }), null);
  });

  it("a complete form is ready on every step", () => {
    for (const step of [1, 2, 3] as const) assert.equal(stepProblem(step, form()), null);
  });

  it("sex must be chosen", () => {
    assert.equal(stepProblem(1, form({ sex: null }))?.field, "sex");
  });

  it("uses the submission's own message for every field", () => {
    const cases: Array<[1 | 2 | 3, Partial<ScoreFormValues>]> = [
      [1, { bodyweight: "" }],
      [1, { bodyweight: "900" }],
      [2, { bench: "9000" }],
      [2, { squat: "5" }],
      [2, { deadlift: "" }],
      [3, { runSeconds: null, runTimeText: "" }],
      [3, { runSeconds: 60, runTimeText: "1:00" }],
      [3, { runDistance: "half", runSeconds: 600, runTimeText: "10:00" }],
    ];
    for (const [step, over] of cases) {
      const built = buildScoreRequestDraft({ ...FORM, ...over });
      assert.ok(!built.ok, JSON.stringify(over));
      const problem = stepProblem(step, form(over));
      assert.equal(problem?.message, built.error.message);
      assert.equal(problem?.field, built.error.field);
    }
  });

  it("a set needs its reps before its weight is judged", () => {
    const set = (weight: string, reps: string) =>
      form({ bench: estimatedMaxInput(weight, reps) }, { bench: reps });
    assert.equal(stepProblem(2, set("225", ""))?.message, REPS_MISSING_MESSAGE);
    assert.equal(stepProblem(2, set("225", "12"))?.message, REPS_TOO_HIGH_MESSAGE);
    assert.equal(stepProblem(2, set("225", "12"))?.field, "bench_reps");
    assert.equal(stepProblem(2, set("225", "5")), null);
    assert.equal(stepProblem(2, set("9000", "5"))?.field, "bench");
  });

  it("checks one number on its own, for the message when leaving it", () => {
    assert.equal(bodyweightProblem({ form: { ...EMPTY, bodyweight: "195" }, reps: MAXES }), null);
    assert.equal(bodyweightProblem({ form: { ...EMPTY, bodyweight: "9" }, reps: MAXES })?.field, "bodyweight");
    assert.equal(liftProblem("squat", form({ bench: "", squat: "365" })), null);
    assert.equal(liftProblem("squat", form({ bench: "", squat: "5000" }))?.field, "squat");
  });
});

describe("time wheel", () => {
  it("fills the same boxes as typing", () => {
    let time = setWheel(EMPTY_RUN_TIME, "m", 22);
    time = setWheel(time, "s", 30);
    assert.deepEqual(time, { h: "", m: "22", s: "30" });
    assert.equal(boxesToText(time), "22:30");
    assert.equal(boxesToText(setWheel(setWheel(time, "m", 5), "h", 1)), "1:05:30");
  });

  it("all zeros is no time, so the step starts empty and greyed out", () => {
    assert.deepEqual(setWheel({ h: "", m: "01", s: "00" }, "m", 0), EMPTY_RUN_TIME);
    assert.equal(wheelValue(EMPTY_RUN_TIME, "m"), 0);
  });

  it("reaches every accepted time and shows a carried-over one that is too long", () => {
    assert.equal(wheelMax("m", "5k", 0), 99);
    assert.equal(wheelMax("m", "half", 0), 59);
    assert.equal(wheelMax("h", "marathon", 0), 12);
    assert.equal(wheelMax("s", "5k", 0), 59);
    assert.equal(wheelMax("m", "5k", 105), 105);
  });

  it("works from a keyboard", () => {
    assert.equal(wheelKey("ArrowUp", 22, 59), 23);
    assert.equal(wheelKey("ArrowDown", 0, 59), 0);
    assert.equal(wheelKey("PageUp", 55, 59), 59);
    assert.equal(wheelKey("Home", 30, 59), 0);
    assert.equal(wheelKey("End", 30, 59), 59);
    assert.equal(wheelKey("Tab", 30, 59), null);
    assert.equal(wheelDigit("", "4", 59), "4");
    assert.equal(wheelDigit("4", "2", 59), "42");
    assert.equal(wheelDigit("7", "5", 59), "5");
    assert.equal(wheelDigit("42", "1", 59), "1");
  });

  it("tells a screen reader what each column is and says", () => {
    const html = renderToStaticMarkup(
      createElement(TimeWheel, {
        id: "t",
        labelledBy: "l",
        invalid: false,
        distance: "half",
        value: { h: "1", m: "45", s: "30" },
        onChange: () => {},
      }),
    );
    assert.equal(html.match(/role="spinbutton"/g)?.length, 3);
    assert.match(html, /aria-label="Hours"[^>]*aria-valuenow="1"[^>]*aria-valuetext="1 hour"/);
    assert.match(html, /aria-label="Minutes"[^>]*aria-valuenow="45"[^>]*aria-valuetext="45 minutes"/);
  });
});

describe("time wheel, both columns at once", () => {
  const ROW = 50;

  /** The two columns and the page's time, wired as TimeWheel does. The page redraws only when `draw` is called. */
  function wheels(start = EMPTY_RUN_TIME) {
    let time = start;
    const column = (box: "m" | "s") => {
      const el = { scrollTop: 0 };
      const wheel = wheelColumn(ROW);
      return {
        el,
        wheel,
        draw: () => wheel.show(el, wheelValue(time, box)),
        scrollTo(row: number) {
          el.scrollTop = row * ROW;
          const next = wheel.scrolled(el);
          if (next !== null) time = moveWheel(box, next)(time);
        },
      };
    };
    const m = column("m");
    const s = column("s");
    const draw = () => [m, s].forEach((c) => c.draw());
    draw();
    return { m, s, draw, time: () => time, set: (next: typeof time) => (time = next) };
  }
  const clock = (t: TestContext) => t.mock.timers.enable({ apis: ["setTimeout"] });

  it("keeps both numbers when both columns move before the page redraws", (t) => {
    clock(t);
    const w = wheels();
    w.m.scrollTo(22);
    w.s.scrollTo(30);
    w.draw();
    assert.deepEqual(w.time(), { h: "", m: "22", s: "30" });
    t.mock.timers.tick(WHEEL_STOP_MS * 3);
    assert.deepEqual([w.m.el.scrollTop, w.s.el.scrollTop], [22 * ROW, 30 * ROW]);
  });

  it("keeps up with a column that turns back before the page redraws", (t) => {
    clock(t);
    const w = wheels({ h: "", m: "22", s: "30" });
    w.m.scrollTo(23);
    w.m.scrollTo(22);
    w.draw();
    assert.equal(w.time().m, "22");
  });

  it("changes nothing, not even the object, when the number is the same", () => {
    const time = { h: "", m: "22", s: "30" };
    assert.equal(moveWheel("m", 22)(time), time);
    assert.equal(moveWheel("s", 0)(EMPTY_RUN_TIME), EMPTY_RUN_TIME);
  });

  it("never moves a column while it is still being scrolled", (t) => {
    clock(t);
    const w = wheels();
    w.m.scrollTo(10);
    // The phone has scrolled on, and the page redraws with the number from before.
    w.m.el.scrollTop = 14 * ROW + 20;
    w.draw();
    assert.equal(w.m.el.scrollTop, 14 * ROW + 20);
    // Too busy to report it in time: still not stopped, so still not moved.
    t.mock.timers.tick(WHEEL_STOP_MS);
    assert.equal(w.m.el.scrollTop, 14 * ROW + 20);
    w.m.scrollTo(15);
    w.draw();
    t.mock.timers.tick(WHEEL_STOP_MS * 3);
    assert.equal(w.m.el.scrollTop, 15 * ROW);
    assert.equal(w.time().m, "15");
  });

  it("nor while a finger is resting on it, but catches up afterwards", (t) => {
    clock(t);
    const w = wheels();
    w.m.wheel.hold(true);
    w.m.scrollTo(10);
    w.set({ h: "", m: "12", s: "00" });
    w.draw();
    t.mock.timers.tick(5000);
    assert.equal(w.m.el.scrollTop, 10 * ROW);
    w.m.wheel.hold(false);
    t.mock.timers.tick(WHEEL_STOP_MS);
    assert.equal(w.m.el.scrollTop, 12 * ROW);
  });

  it("a move made by the page is not mistaken for the person's scrolling", () => {
    const w = wheels();
    w.set({ h: "", m: "05", s: "00" });
    w.draw();
    assert.equal(w.m.wheel.scrolled(w.m.el), null);
    // So the next key press shows at once.
    w.set({ h: "", m: "06", s: "00" });
    w.draw();
    assert.equal(w.m.el.scrollTop, 6 * ROW);
  });

  it("the wheel hands the page a change to the latest time, never a finished time", () => {
    const source = read("../app/tool/components/TimeWheel.tsx");
    assert.match(source, /onChange=\{\(next\) => onChange\(moveWheel\(box, next\)\)\}/);
    assert.match(tool, /onTime=\{\(next\) => \{\s*setRunTime\(next\);/);
  });
});

describe("calculator page", () => {
  it("starts empty with no sex chosen", () => {
    assert.match(tool, /useState<Sex \| null>\(null\)/);
    const html = renderToStaticMarkup(
      createElement(BasicsStep, {
        unit: "lb",
        sex: null,
        onSex: () => {},
        sexError: null,
        weight: "",
        onWeight: () => {},
        onWeightLeave: () => {},
        weightError: null,
        name: "",
        onName: () => {},
        nameHint: "Shown on your athlete card.",
        nameError: null,
      }),
    );
    assert.doesNotMatch(html, /aria-pressed="true"/);
    assert.equal(html.match(/value=""/g)?.length, 2);
  });

  it("records nothing typed, tapped or shown in PostHog", () => {
    assert.match(tool, /<div className="tool ph-no-capture">/);
  });

  it("reports three steps to analytics, with no numbers", () => {
    const calls = [...tool.matchAll(/"calculator_step_completed", (\{[^}]*\})/g)].map((m) => m[1]);
    assert.deepEqual(calls, ["{ step: from }", "{ step: 3 }"]);
    assert.match(tool, /function advance\(from: 1 \| 2\)/);
  });

  it("only offers phones phone photos, unseen by screen readers, with the next step's ready", () => {
    const html = renderToStaticMarkup(createElement(StepPhotos, { step: 1 }));
    assert.match(html, /^<div class="steps-photo" aria-hidden="true">/);
    assert.match(html, /step-1-phone/);
    assert.match(html, /step-2-phone/);
    assert.doesNotMatch(html, /step-3/);
    for (const source of html.match(/<source[^>]*-desktop[^>]*>/g) ?? []) assert.match(source, /media="\(min-width: 1024px\)"/);
    for (const img of html.match(/<img[^>]*>/g) ?? []) {
      assert.match(img, /alt=""/);
      assert.match(img, /-phone\.webp/);
    }
  });

  it("an old share link fills the form in but does not skip a step", () => {
    const load = tool.slice(tool.indexOf("Older share links"), tool.indexOf("// The Blueprint handoff"));
    assert.match(load, /setWeight\(sharedBw\)/);
    assert.doesNotMatch(load, /setStep\(|setScreen\(/);
  });

  it("a results link that does not work says so on the first step", () => {
    assert.match(tool, /findResults: state !== "rate_limited" && state !== "unavailable"/);
    assert.match(tool, /status\.findResults \? [\s\S]{0,200}href="\/find-my-results"/);
  });
});
