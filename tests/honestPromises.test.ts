// What the Blueprint promises, and to whom: who may buy, what they must accept
// first, what a typed target turns into, and what the report says about
// injuries and symptoms. The wording was approved by the owner, so it is
// checked word for word.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import AssessmentStep from "../app/athlete-review/components/AssessmentStep";
import BlueprintReport from "../app/athlete-review/components/blueprint-v2/BlueprintReport";
import PaywallScreen from "../app/athlete-review/components/PaywallScreen";
import ReviewScreen from "../app/athlete-review/components/ReviewScreen";
import { confirmationsFor } from "../lib/athleteReview/confirmations";
import { allowedView, viewFromSearch } from "../lib/athleteReview/flow";
import { goalProblem } from "../lib/athleteReview/goalCheck";
import {
  QUESTIONS,
  STEPS,
  STEP_META,
  isQuestionnaireComplete,
  optionLabel,
  validateAnswers,
  visibleQuestions,
} from "../lib/athleteReview/questions";
import { saleProblem } from "../lib/athleteReview/saleCheck";
import type { AssessmentAnswers, ResultSnapshotV1 } from "../lib/athleteReview/types";
import { answersFor, athleteInput, sampleResult, type AthleteSpec } from "../lib/blueprint/devSample";
import { goalView } from "../lib/blueprint/reportView";
import { buildTrainingPlan } from "../lib/blueprint/trainingPlan";
import { readStoredSnapshot } from "../lib/server/payments/questionnaire";
import { frozenSnapshot, rawBenchmark, validAnswers } from "./helpers/blueprint";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([.,])/g, "$1");

type Answers = Partial<AssessmentAnswers>;

const SYMPTOMS =
  "Stop and get medical help right away if you have chest pain, faintness or unusual shortness of breath while training. If you’ve ever had any of these during exercise, see a doctor before you start.";
const INJURY_NOTE =
  "Your lifting has not been adapted to your injury. Your runs start gently, but the lifts are the same as in any other plan. Check with a doctor or physiotherapist before you start, and leave out anything they’ve told you to avoid.";

const RESULT: ResultSnapshotV1 = {
  v: 1,
  savedAt: 0,
  inputs: {
    bodyweightKg: 82, benchKg: 100, squatKg: 140, deadliftKg: 180, enduranceSeconds: 1500,
    runDistance: "5k", runTimeText: "25:00", runSeconds: 1500, unitSystem: "kg",
  },
  benchmark: { datasetVersionId: "8bd76e2f-4cfb-47f0-8407-e5b812a6709d", scoreVersion: "3.0.0" },
  display: {
    hybridScore: 61, strengthPercentile: 72, endurancePercentile: 54, strengthIndex: 70, enduranceIndex: 55,
    tier: "ADVANCED", archetype: "BALANCED HYBRID", rank: null, totalAthletes: null, betterThanPercent: null,
  },
} as ResultSnapshotV1;

const step = (n: 1 | 2 | 3 | 4, answers: Answers, goalError: { id: "targetTime" | "targetLiftValue"; message: string } | null = null) =>
  text(
    renderToStaticMarkup(
      createElement(AssessmentStep, {
        step: n, answers, unitSystem: "lb", runUnit: "mi", missing: [], goalError,
        onChange: () => {}, onRunUnitChange: () => {}, onContinue: () => {},
      }),
    ),
  );
const paywall = (answers: Answers) =>
  text(renderToStaticMarkup(createElement(PaywallScreen, { snapshot: RESULT, answers, onBack: () => {} })));

describe("the questionnaire is four steps", () => {
  it("has four steps, each with at least one required question", () => {
    assert.deepEqual([...STEPS], [1, 2, 3, 4]);
    assert.deepEqual(Object.keys(STEP_META), ["1", "2", "3", "4"]);
    for (const s of STEPS) assert.ok(QUESTIONS.some((q) => q.step === s && q.required), String(s));
  });

  it("says four, never five", () => {
    for (const f of ["../app/athlete-review/components/screens.tsx", "../app/athlete-review/components/primitives.tsx", "../app/athlete-review/page.tsx"]) {
      assert.doesNotMatch(read(f), /\b[Ff]ive (?:quick )?steps|of 5\b/, f);
    }
    assert.match(read("../app/athlete-review/components/screens.tsx"), /Four quick steps/);
  });

  it("an old link to step 5 opens the check screen", () => {
    assert.deepEqual(viewFromSearch("?step=5"), { phase: "review" });
  });

  it("asks for nothing the plan does not use: no notes, no target Hybrid Score, no weight for overall strength", () => {
    const ids = QUESTIONS.map((q) => q.id as string);
    for (const gone of ["injuryNote", "holdingBack", "targetHybridScore"]) assert.ok(!ids.includes(gone), gone);
    assert.ok(QUESTIONS.every((q) => ["options", "count", "number", "shorttext"].includes(q.kind)));
    const step3 = (a: Answers) => visibleQuestions(3, a).map((q) => q.id);
    assert.ok(!step3({ primaryGoal: "strength", priorityLift: "overall" }).includes("targetLiftValue"));
    assert.ok(step3({ primaryGoal: "strength", priorityLift: "bench" }).includes("targetLiftValue"));
    assert.ok(!step3({ primaryGoal: "race_prep", targetEvent: "hyrox" }).includes("targetTime"));
    assert.ok(!step3({ primaryGoal: "endurance", targetEvent: "general" }).includes("targetTime"));
    assert.ok(step3({ primaryGoal: "race_prep", targetEvent: "marathon" }).includes("targetTime"));
  });
});

describe("age", () => {
  it("offers Under 16 and 16–17, and still reads the older stored value", () => {
    assert.deepEqual(QUESTIONS[0].options!.slice(0, 3).map((o) => o.label), ["Under 16", "16–17", "18–24"]);
    assert.equal(optionLabel(QUESTIONS[0], "u18"), "16–17");
    assert.match(step(1, {}), /You must be 16 or older to use Strendex\./);
  });

  it("declines politely under 16, with no way on, and no price", () => {
    const page = step(1, { ageRange: "u16" });
    assert.match(page, /You’ll need to be 16 first/);
    assert.match(page, /Thanks for being honest\. Strendex is for people aged 16 and over, so we can’t build you a plan yet\. We’d love to see you back when you’re 16\./);
    assert.doesNotMatch(page, /How long have you been training|Continue|\$|US\$/);
    assert.doesNotMatch(step(1, { ageRange: "u18" }), /You’ll need to be 16 first/);
  });

  it("never reaches the check screen or the paywall, even by URL or with every answer given", () => {
    const answers = { ...answersFor(), ageRange: "u16" as const };
    assert.equal(isQuestionnaireComplete(answers), false);
    const first = { phase: "assessment", step: 1, editing: false };
    for (const view of ["?step=2", "?step=4", "?step=check", "?step=get", "?checkout=cancelled"]) {
      assert.deepEqual(allowedView(viewFromSearch(view), false, 1), first, view);
    }
  });

  it("is refused by checkout itself", () => {
    assert.match(saleProblem(answersFor({ ageRange: "u16" }), RESULT.inputs as never)!, /aged 16 and over/);
  });
});

describe("ticks before paying", () => {
  const BENCH = { ...RESULT.inputs, run: { distance: "5k", seconds: 1500 } } as never;
  const cases: [string, Answers, string, string, string][] = [
    ["16–17", { ageRange: "u18" }, "guardianAgrees", "I’m 16 or 17. My parent or guardian agrees to this purchase and is paying with their own payment method.", "A parent or guardian needs to agree first."],
    ["injury", { mainConstraint: "injury" }, "injuryAccepted", "I understand my lifting won’t be adapted to my injury.", "Tick this box to continue."],
    ["equipment", { mainConstraint: "equipment" }, "equipmentAccepted", "I understand I need a barbell, plates, a squat rack and a bench.", "Tick this box to continue."],
  ];

  for (const [name, answer, id, label, error] of cases) {
    it(`${name}: shown on the paywall above the button, and insisted on by checkout`, () => {
      assert.ok(paywall(answersFor(answer)).includes(label));
      assert.equal(saleProblem(answersFor(answer), BENCH), error);
      assert.equal(saleProblem(answersFor({ ...answer, [id]: true }), BENCH), null);
      const r = validateAnswers(answersFor({ ...answer, [id]: true }));
      assert.ok(r.ok && (r.answers as Record<string, unknown>)[id] === true, "the tick is kept with the order");
      assert.equal(validateAnswers({ ...answersFor({ ...answer }), [id]: false }).ok, false);
    });
  }

  it("nobody else is asked, and an unexpected tick is refused", () => {
    const usual = answersFor({ ageRange: "25_34", mainConstraint: "time" });
    assert.deepEqual(confirmationsFor(usual), []);
    assert.equal(saleProblem(usual, BENCH), null);
    assert.equal(validateAnswers({ ...usual, injuryAccepted: true }).ok, false);
  });

  it("a 16-year-old with an injury ticks both", () => {
    const both = answersFor({ ageRange: "u18", mainConstraint: "injury" });
    assert.deepEqual(confirmationsFor(both).map((c) => c.id), ["guardianAgrees", "injuryAccepted"]);
    assert.notEqual(saleProblem({ ...both, guardianAgrees: true }, BENCH), null);
  });
});

describe("what this plan assumes", () => {
  it("says so under the limiter question, when injury or equipment is chosen", () => {
    const injury = "We can’t adapt your plan to an injury yet. Choosing this makes your running gentler. Your lifting stays the same.";
    const equipment = "We can’t adapt your plan to limited equipment yet. It needs a barbell, plates, a squat rack and a bench.";
    assert.ok(step(4, { mainConstraint: "injury" }).includes(injury));
    assert.ok(step(4, { mainConstraint: "equipment" }).includes(equipment));
    assert.doesNotMatch(step(4, { mainConstraint: "time" }), /We can’t adapt/);
  });

  it("is on the check screen, directly above Continue, with the symptoms warning and no hint of a price", () => {
    const page = text(
      renderToStaticMarkup(createElement(ReviewScreen, { snapshot: RESULT, answers: answersFor(), runUnit: "km", onEditStep: () => {}, onContinue: () => {} })),
    );
    const parts = [
      "What this plan assumes",
      "You have a barbell, plates, a squat rack and a bench. There are no dumbbell, machine or bodyweight versions.",
      "You can safely bench press, squat, deadlift and run. The lifting is not adapted to injuries or movement limitations.",
      "If either isn’t true for you, this plan isn’t right for you yet.",
      SYMPTOMS,
      "Continue",
    ].map((p) => page.lastIndexOf(p));
    assert.ok(parts.every((i) => i >= 0), JSON.stringify(parts));
    assert.deepEqual([...parts].sort((a, b) => a - b), parts);
    assert.doesNotMatch(page, /\$|\bpay\b|payment|price|purchase|\bbuy/i);
  });

  it("is at the top of step 1 for everyone, before the first question, and on no other step", () => {
    const page = step(1, {});
    const at = page.indexOf("For barbell training and running.");
    assert.ok(page.indexOf("Your experience sets what's realistic.") > 0);
    assert.ok(at > page.indexOf("Your experience sets what's realistic.") && at < page.indexOf("How old are you?"), page.slice(0, 300));
    for (const n of [2, 3, 4] as const) assert.ok(!step(n, answersFor()).includes("For barbell training and running."), String(n));
  });

  it("is on the paywall above the pay button, and on the intro", () => {
    assert.ok(paywall(answersFor()).includes("Needs a barbell, plates, a squat rack and a bench. Not adapted to injuries."));
    const source = read("../app/athlete-review/components/PaywallScreen.tsx");
    assert.ok(source.indexOf("{PAYWALL_ASSUMPTIONS}") < source.indexOf("<PaymentAction"));
    assert.equal(read("../app/athlete-review/components/screens.tsx").match(/\{BARBELL_LINE\}/g)?.length, 2);
  });
});

describe("a typed target is checked against the athlete's own numbers", () => {
  const lb = { bodyweightKg: 86.2, benchKg: 102.06, squatKg: 142.88, deadliftKg: 183.7, unitSystem: "lb", run: { distance: "5k", seconds: 1500 } } as never;
  const run = (targetTime: string, targetEvent: AssessmentAnswers["targetEvent"] = "5k") =>
    goalProblem({ primaryGoal: "endurance", targetEvent, targetTime }, lb)?.message ?? null;
  const squat = (targetLiftValue: number) => goalProblem({ primaryGoal: "strength", priorityLift: "squat", targetLiftValue }, lb)?.message ?? null;

  const NOT_TIME = "Enter a time like 22:30, or 3:30:00 for longer races.";
  const NOT_FASTER = "Your current 5K is 25:00. Enter a faster time, or leave this blank.";
  const NOT_HEAVIER = "Your current squat is 315 lb. Enter a higher weight, or leave this blank.";
  const RANGE = "Check this number. It’s outside the range we accept.";

  it("run times", () => {
    assert.equal(run("banana"), NOT_TIME);
    assert.equal(run("22"), NOT_TIME);
    assert.equal(run("40:00"), NOT_FASTER);
    assert.equal(run("25:00"), NOT_FASTER);
    assert.equal(run("9:00"), RANGE);
    assert.equal(run("22:30"), null);
    assert.equal(run("3:30:00", "marathon"), null);
  });

  it("lifts", () => {
    assert.equal(squat(20), NOT_HEAVIER);
    assert.equal(squat(315), NOT_HEAVIER);
    assert.equal(squat(900), RANGE);
    assert.equal(squat(340), null);
  });

  it("shows the message on the step, blocks the paywall, and is refused by checkout", () => {
    const answers = answersFor({ primaryGoal: "endurance", targetEvent: "5k", targetTime: "banana" });
    assert.ok(step(3, answers, { id: "targetTime", message: NOT_TIME }).includes(NOT_TIME));
    assert.deepEqual(allowedView({ phase: "paywall" }, true, 3), { phase: "assessment", step: 3, editing: false });
    assert.equal(saleProblem(answers, lb), NOT_TIME);
  });
});

describe("the week-8 goal is capped at what the plan builds", () => {
  const plan = (spec: AthleteSpec) => buildTrainingPlan(athleteInput(spec));
  const OWNER: AthleteSpec = {
    unit: "kg", bodyweight: 75, bench: 75, squat: 105, deadlift: 135, run: { distance: "half", time: "1:52:00" },
    answers: { primaryGoal: "strength", priorityLift: "bench", targetLiftValue: 135 },
  };
  const RUNNER: AthleteSpec = {
    unit: "lb", bodyweight: 190, bench: 225, squat: 315, deadlift: 405, run: { distance: "5k", time: "25:00" },
    answers: { primaryGoal: "endurance", targetEvent: "5k" },
  };
  const withTime = (targetTime?: string): AthleteSpec => ({ ...RUNNER, answers: { ...RUNNER.answers, targetTime } });

  it("the owner's order: a 135 kg (300 lb) bench becomes 80 kg / 180 lb, with their own target beside it", () => {
    const p = plan(OWNER);
    assert.equal(goalView(p, "kg")!.big, "80 kg");
    assert.equal(goalView(p, "lb")!.big, "180 lb");
    assert.match(goalView(p, "kg")!.note!, /^Your own target is 135 kg\. That’s further than 8 weeks, so this is the next step\./);
    assert.match(goalView(p, "lb")!.note!, /^Your own target is 300 lb\./);
    const { weeks } = plan({ ...OWNER, answers: { ...OWNER.answers, targetLiftValue: undefined } });
    assert.deepEqual(p.weeks, weeks, "the sessions are those of the capped goal");
  });

  it("a 9:00 5K in an older order is ignored: goal 24:00, test pace 4:50–5:00 /km", () => {
    const p = plan(withTime("9:00"));
    assert.deepEqual(p.goal.run!.target, { label: "5K", time: "24:00", source: "scenario" });
    assert.equal(p.goal.run!.ownTarget, null);
    assert.match(JSON.stringify(p.paces!.test!.display), /4:50–5:00/);
    assert.match(JSON.stringify(p.paces!.test!.display), /7:45–8:05/);
    assert.deepEqual(p, plan(withTime()), "exactly the plan without a typed time");
  });

  it("an ambitious but possible 20:00 does not move the goal or the test pace either", () => {
    const p = plan(withTime("20:00"));
    assert.equal(goalView(p, "lb")!.big, "24:00");
    assert.match(goalView(p, "lb")!.note!, /Your own target is 20:00\. That’s further than 8 weeks, so this is the next step\./);
    assert.deepEqual(p.paces!.test, plan(withTime()).paces!.test);
  });

  it("a target inside the cap is used as typed, and sets the test pace", () => {
    const p = plan(withTime("24:30"));
    assert.deepEqual(p.goal.run!.target, { label: "5K", time: "24:30", source: "athlete" });
    assert.equal(p.goal.run!.ownTarget, null);
    assert.notDeepEqual(p.paces!.test, plan(withTime()).paces!.test);
  });

  it("another race is named, and said not to be what this plan tests", () => {
    const p = plan({ ...RUNNER, answers: { primaryGoal: "race_prep", targetEvent: "marathon", targetTime: "3:30:00" } });
    assert.match(goalView(p, "lb")!.note!, /Your own target is a 3:30:00 marathon\. This plan doesn’t set or test that\./);
    assert.doesNotMatch(goalView(p, "lb")!.big, /3:30:00/);
  });

  it("never sets a goal above +7.5% on the lift or about 4% on the run, whatever is typed", () => {
    for (const squat of [60, 100, 140, 200]) {
      for (const target of [squat + 1, squat * 1.05, squat * 1.5, squat * 2]) {
        const p = plan({ unit: "kg", bodyweight: 85, bench: 80, squat, deadlift: 180, run: { distance: "5k", time: "25:00" }, answers: { primaryGoal: "strength", priorityLift: "squat", targetLiftValue: target } });
        const g = p.goal.lifts.find((l) => l.lift === "squat")!;
        // One plate step of rounding on top of 7.5%.
        assert.ok(g.target!.kg <= squat * 1.075 + 1.25, `${squat} → ${target}: ${g.target!.kg}`);
        assert.ok(g.target!.kg >= squat);
      }
    }
    for (const typed of ["12:00", "15:00", "20:00", "23:00"]) assert.equal(plan(withTime(typed)).goal.run!.target!.time, "24:00", typed);
  });
});

describe("orders already sold keep working", () => {
  it("reads an order with every retired answer, and one with a goal or age checkout would now refuse", () => {
    const base = frozenSnapshot();
    const sold = (answers: Record<string, unknown>) =>
      readStoredSnapshot(1, JSON.parse(JSON.stringify({ ...base, answers: { ...validAnswers(), ...answers } })));
    const cases: Record<string, unknown>[] = [
      { injuryNote: "Knee.", mainConstraint: "injury" },
      { holdingBack: "Time.", targetHybridScore: 75 },
      { primaryGoal: "strength", priorityLift: "overall", targetLiftValue: 200 },
      { primaryGoal: "race_prep", targetEvent: "hyrox", targetTime: "1:10:00" },
      { primaryGoal: "endurance", targetEvent: "5k", targetTime: "banana" },
      { primaryGoal: "endurance", targetEvent: "5k", targetTime: "9:00" },
      { ageRange: "u18" },
      { mainConstraint: "equipment" },
    ];
    for (const c of cases) assert.ok(sold(c), JSON.stringify(c));
    assert.ok(base.benchmark && rawBenchmark());
  });
});

describe("the report's own notes", () => {
  const page = (id: "a" | "e") => text(renderToStaticMarkup(createElement(BlueprintReport, { result: sampleResult(id) })));

  it("shows the injury note above week 1 only to someone who chose injury, and the symptoms warning to everyone", () => {
    const injured = page("e");
    const other = page("a");
    assert.ok(injured.includes(INJURY_NOTE));
    assert.ok(!other.includes("has not been adapted to your injury"));
    for (const p of [injured, other]) assert.ok(p.includes(SYMPTOMS));
    const source = read("../app/athlete-review/components/blueprint-v2/BlueprintReport.tsx");
    assert.ok(source.indexOf("<SafetyNotes") < source.indexOf("<WeekPicker"));
  });

  it("claims nowhere to work around an injury", () => {
    for (const p of [page("e"), page("a")]) assert.doesNotMatch(p, /works? around|around your injury/i);
  });

  it("a report stored before these fields existed still opens", () => {
    const old = JSON.parse(JSON.stringify(sampleResult("a")));
    delete old.plan.flags.injury;
    for (const g of [...old.plan.goal.lifts, old.plan.goal.run]) delete g.ownTarget;
    const p = text(renderToStaticMarkup(createElement(BlueprintReport, { result: old })));
    assert.ok(p.includes(SYMPTOMS) && !p.includes("has not been adapted"));
  });
});
