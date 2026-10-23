// Group 2 real-AI quality corrections (ar-v7), from the first real report:
// running that starts from the athlete's evidence, a week-8 retest the plan
// allows, one job per report section, and no invented weekdays.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import ReportView from "../app/athlete-review/components/ReportView";
import { FAIR_COMPARISON } from "../app/athlete-review/components/report/Retest";
import { liftingExperience, retestPlan, runningContext } from "../lib/athleteReview/coachingContext";
import { describesMaxRunTest } from "../lib/athleteReview/planChecks";
import { planLimits } from "../lib/athleteReview/planLimits";
import { buildAthleteReviewInput } from "../lib/athleteReview/prompt";
import { validateReport } from "../lib/athleteReview/reportSchema";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import { FIXTURE_ANSWERS, FIXTURE_REPORT, fixtureResponse } from "./fixtures/blueprint";

const answers = (over: Partial<AssessmentAnswers>): AssessmentAnswers => ({ ...FIXTURE_ANSWERS, ...over });
const run5k = (min: number, sec = 0) => ({ distance: "5k", seconds: min * 60 + sec });
const start = (a: AssessmentAnswers, run = run5k(29, 10)) => runningContext(a, planLimits(a), run).startingPoint;

// The three harness profiles, by the answers that matter here.
const P1 = answers({ trainingYears: "10p", background: "strength", strengthSessions: 3, enduranceSessions: 1, weeklyRunVolume: "u10", consistency: "very", daysAvailable: 4, mainConstraint: "time", sleepQuality: "fair" });
const P2 = answers({ trainingYears: "6_9", background: "running", strengthSessions: 1, enduranceSessions: 5, weeklyRunVolume: "36_50", consistency: "very", daysAvailable: 6, primaryGoal: "strength", priorityLift: "squat", mainConstraint: "programming" });
const P3 = answers({ trainingYears: "u1", background: "general", strengthSessions: 1, enduranceSessions: 1, weeklyRunVolume: "u10", consistency: "inconsistent", daysAvailable: 3, sleepHours: "5_6", sleepQuality: "poor", stress: "high", recovery: "below_avg", mainConstraint: "recovery" });

describe("running starts from the athlete's evidence, taken together", () => {
  it("an experienced, consistent lifter with a 29-minute 5K and little running runs continuously — low distance alone is not run/walk", () => {
    const c = runningContext(P1, planLimits(P1), run5k(29, 10));
    assert.deepEqual(c, { startingPoint: "continuous_short", benchmarkRunMinutes: 29, benchmarkDateKnown: false });
  });

  it("a regular runner is established; a beginner with poor recovery starts with run/walk", () => {
    assert.equal(start(P2, { distance: "10k", seconds: 41 * 60 + 30 }), "established");
    assert.equal(start(P3, run5k(33)), "run_walk");
  });

  it("run/walk whenever the evidence does not support continuous running", () => {
    assert.equal(start({ ...P1, weeklyRunVolume: "none" }), "run_walk", "not running now");
    assert.equal(start({ ...P1, mainConstraint: "injury" }), "run_walk", "injury or limitation");
    assert.equal(start({ ...P1, consistency: "returning" }), "run_walk", "returning");
    assert.equal(start({ ...P1, consistency: "inconsistent" }), "run_walk", "inconsistent with a low base");
    assert.equal(start(P1, run5k(45)), "run_walk", "a 45-minute 5K likely included walking");
    assert.equal(start(P1, run5k(42)), "continuous_short");
  });

  it("good weekly distance but one run or inconsistent weeks is not yet established", () => {
    assert.equal(start({ ...P2, enduranceSessions: 1 }), "continuous_short");
    assert.equal(start({ ...P2, consistency: "inconsistent" }), "continuous_short");
  });

  it("never claims to know when the reported run happened", () => {
    assert.equal(runningContext(P2, planLimits(P2), null).benchmarkRunMinutes, null);
    assert.equal(runningContext(P2, planLimits(P2), null).benchmarkDateKnown, false);
  });
});

const LIFTS = ["Bench", "Squat", "Deadlift"];
const plan = (a: AssessmentAnswers, run: string | null) => {
  const l = planLimits(a);
  return retestPlan(l, liftingExperience(a, l), run, LIFTS);
};

describe("the week-8 retest fits the plan's own limits", () => {
  it("a timed run only where hard running is allowed; otherwise an easy-effort check", () => {
    assert.equal(plan(P1, "5K").run, "effort_check");
    assert.equal(plan(P2, "10K").run, "time_trial");
    assert.equal(plan(P3, "5K").run, "effort_check");
  });

  it("no lift retest is ever a max: a fixed week-1 weight, heavier only for experienced lifters without limits", () => {
    assert.equal(plan(P1, "5K").lifts, "working_set");
    // An experienced runner who lifts once a week is not an experienced lifter.
    assert.equal(plan(P2, "10K").lifts, "rep_check");
    assert.equal(plan(P3, "5K").lifts, "rep_check");
  });

  it("rep checks with an injury, limited recovery, under a year of training, or a developing history", () => {
    for (const a of [answers({ mainConstraint: "injury" }), answers({ stress: "high" }), answers({ trainingYears: "u1" }), answers({ trainingYears: "1_2" }), answers({ consistency: "inconsistent" })]) {
      assert.equal(plan(a, "5K").lifts, "rep_check");
    }
  });

  it("detects a maximal run test, and nothing else", () => {
    for (const t of [
      "In week 8, run a 5K time trial on a flat route.",
      "Run your 5K as fast as you can.",
      "Don't warm up for long, then run the loop all-out.",
      "Race a local 5K.",
    ]) assert.equal(describesMaxRunTest(t), true, t);
    for (const t of [
      "Cover the same loop at conversational effort and rate how hard it felt from 1 to 10. This is not a race or a time trial.",
      "Test rested, not the day after a hard session.",
      "Squat: work up to a heavy single at max effort with a spotter.",
      "Record your time and effort from 1 to 10.",
    ]) assert.equal(describesMaxRunTest(t), false, t);
  });

  it("the validator requires a protocol, and rejects a timed run where hard running is not allowed", () => {
    const limitsP1 = planLimits(FIXTURE_ANSWERS); // low running base: no hard runs
    assert.equal(limitsP1.allowHardRuns, false);
    const ok = validateReport(FIXTURE_REPORT, { limits: limitsP1, focus: "endurance_push" });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const { protocol: _omit, ...noProtocol } = FIXTURE_REPORT.retest;
    void _omit;
    assert.deepEqual(validateReport({ ...FIXTURE_REPORT, retest: noProtocol }, { limits: limitsP1 }), { ok: false, error: "retest" });
    const trial = { ...FIXTURE_REPORT, retest: { ...FIXTURE_REPORT.retest, protocol: "In week 8, after two easy days, run a 5K time trial on a flat route and record your time." } };
    assert.deepEqual(validateReport(trial, { limits: limitsP1, focus: "endurance_push" }), { ok: false, error: "hard_run_not_allowed" });
    assert.equal(validateReport(trial, { limits: { ...limitsP1, allowHardRuns: true }, focus: "endurance_push" }).ok, true);
  });
});

describe("the prompt", () => {
  const input = (a: AssessmentAnswers, run: { distance: string; seconds: number } | null) => {
    const r = fixtureResponse({ answers: a });
    return buildAthleteReviewInput({
      computed: { ...r.computed, overallPercentile: 0 } as never,
      benchmark: { bodyweightKg: 80, benchKg: 100, squatKg: 140, deadliftKg: 180 },
      scenarios: r.scenarios,
      diagnosis: r.diagnosis,
      answers: a,
      unitSystem: "lb",
      run,
    });
  };
  const { system, user } = input(FIXTURE_ANSWERS, run5k(28));
  const data = JSON.parse(user.replace(/^DATA:\n/, ""));

  it("carries the running starting point and the retest plan as data", () => {
    assert.deepEqual(data.running, { startingPoint: "continuous_short", benchmarkRunMinutes: 28, benchmarkDateKnown: false });
    assert.deepEqual(data.retestPlan, {
      run: "effort_check",
      runDistance: "5K",
      lifts: "working_set",
      liftsTested: ["Bench", "Squat", "Deadlift"],
      measures: ["Easy loop: time and effort", "Bench: reps at your week-1 weight", "Squat: reps at your week-1 weight", "Deadlift: reps at your week-1 weight"],
    });
  });

  it("explains each running starting point and treats the benchmark's date as unknown", () => {
    assert.match(system, /RUNNING STARTING POINT — DATA\.running:/);
    for (const s of ['"established"', '"continuous_short"', '"run_walk"']) assert.ok(system.includes(s), s);
    assert.match(system, /Low weekly distance on its own does not mean the athlete cannot run continuously, and a reported run does not prove current fitness/);
    assert.match(system, /Do not invent running history Strendex does not have/);
    assert.match(system, /Never pad a run with walking to fill a duration/);
    assert.match(system, /add about 5 minutes to ONE run .* no more than about 10 minutes a week/);
  });

  it("keeps the protections: limits, no hard running when disallowed, conservative steps for recovery, injury and new athletes", () => {
    assert.match(system, /every step stays inside DATA\.planLimits/);
    assert.match(system, /no hard running at all when allowHardRuns is false/);
    assert.match(system, /With recoveryLimited, injury or newToTraining, take smaller steps or hold longer/);
    assert.match(system, /With lowRunBase, grow easy running time steadily in those small steps, and never add intensity/);
  });

  it("asks for a repeatable retest protocol per DATA.retestPlan, never a maximal run where it is not allowed", () => {
    assert.match(system, /retest\.protocol: the fixed check, following DATA\.retestPlan/);
    assert.match(system, /run "effort_check": no timed hard effort this block/);
    assert.match(system, /lifts "rep_check": no max attempts/);
    assert.match(system, /never the expected result of these eight weeks/);
    assert.match(system, /record any baseline the retest needs, inside planned sessions/);
  });

  it("gives every section one job and forbids invented weekdays", () => {
    assert.match(system, /EACH SECTION HAS ONE JOB/);
    assert.match(system, /insight: what the athlete's numbers and training history show, and why their profile looks this way\. Not the plan\./);
    assert.match(system, /Shared instructions, such as a warm-up or an effort rule, go once in weekPlan\.arrangement/);
    assert.match(system, /never name weekdays or dates unless the athlete's own free-text answer names them/);
    assert.match(system, /Avoid training jargon such as exposure, allocation, stimulus, modality, submaximal and adaptation/);
  });
});

describe("the rendered retest and plan", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const page = text(renderToStaticMarkup(createElement(ReportView, { result: fixtureResponse(), onRetake: () => {} })));

  it("shows how to retest, in the model's protocol", () => {
    assert.match(page, /How to retest/);
    assert.ok(page.includes(FIXTURE_REPORT.retest.protocol.slice(0, 60)));
  });

  it("the fixed comparison advice no longer assumes a timed run of the entered distance", () => {
    for (const line of FAIR_COMPARISON) {
      assert.doesNotMatch(line, /same distance and lifts you entered/);
      assert.equal(describesMaxRunTest(line), false, line);
    }
  });

  it("numbers sessions as an order, never as days", () => {
    assert.match(page, /Session 1 Strength/);
    assert.doesNotMatch(page, /\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/);
  });
});
