// Group 2 report-quality corrections (ar-v8), from the second real report
// (ar-v7, GPT-6 Astra, harness profile p1 — a fictional experienced lifter).
// That report passed validation but:
//   - listed the retest metric "Squat load and reps distance into work laptop";
//   - told the athlete to "repeat each lift's original measurement method",
//     which Strendex does not know and which may mean max attempts;
//   - said "Only those two lift sessions may be hard" while every session in
//     the week was labelled moderate.
// The REAL_AR_V7 text below is that model output, copied verbatim.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import ReportView from "../app/athlete-review/components/ReportView";
import { RETEST_SCORE_NOTE } from "../app/athlete-review/components/report/Retest";
import { retestPlan, retestPlanFor, runningContext, trainingExperience } from "../lib/athleteReview/coachingContext";
import { assignsHardEffort, describesHardRunningClause, describesMaxLiftTest } from "../lib/athleteReview/planChecks";
import { planLimits } from "../lib/athleteReview/planLimits";
import { buildAthleteReviewInput } from "../lib/athleteReview/prompt";
import { REPORT_JSON_SCHEMA, validateReport } from "../lib/athleteReview/reportSchema";
import type { AssessmentAnswers, AthleteReviewReport } from "../lib/athleteReview/types";
import { FIXTURE_ANSWERS, FIXTURE_REPORT, fixtureResponse } from "./fixtures/blueprint";

/** Harness profile p1: 10+ years, strength background, 3 lifting + 1 endurance session, 4 days, time-limited. */
const P1: AssessmentAnswers = {
  ageRange: "35_44",
  trainingYears: "10p",
  background: "strength",
  strengthSessions: 3,
  enduranceSessions: 1,
  weeklyRunVolume: "u10",
  sessionDuration: "46_60",
  programming: "self_planned",
  consistency: "very",
  primaryGoal: "raise_score",
  timeline: "8_12w",
  daysAvailable: 4,
  sleepHours: "7_8",
  sleepQuality: "fair",
  stress: "moderate",
  recovery: "good",
  mainConstraint: "time",
  holdingBack: "Work and two kids leave me about four hours a week. My running has always been an afterthought.",
};
const P1_LIMITS = planLimits(P1);
const LIFTS = ["Bench", "Squat", "Deadlift"];
const P1_PLAN = retestPlan(P1_LIMITS, trainingExperience(P1, P1_LIMITS), "5K", LIFTS);
const P1_CONTEXT = { limits: P1_LIMITS, focus: "endurance_push" as const, retest: P1_PLAN };

const GARBLED_METRIC = "Squat load and reps distance into work laptop";

/** The ar-v7 model output for p1, verbatim (disclaimer omitted: the server adds it). */
const REAL_AR_V7 = {
  headline: "Move one lifting day to easy running while holding your strength performance.",
  insight:
    "Your strength-leading profile fits more than a decade of training with a strength background. Your reported 5K in 29:10 shows a different level of development on the endurance side, rather than a lack of overall training experience.",
  strengths: [
    {
      title: "A dependable training routine",
      detail: "You already follow a clear plan reliably, so this block can change the balance of your training without first rebuilding the habit.",
      evidence: "Very consistent; self-programmed with a clear plan.",
    },
  ],
  limiters: [
    {
      title: "Little room for extra training",
      detail: "Work and two kids leave about four hours weekly. Any endurance progression needs to replace existing work rather than become another demand.",
      evidence: "Time is your main constraint.",
    },
    {
      title: "A small running base",
      detail: "Running has been an afterthought, with under about 6 mi per week. That limits how quickly running duration should grow, regardless of your lifting experience.",
      evidence: "Low weekly running volume; running described as an afterthought.",
    },
  ],
  trainingDirection: {
    emphasis: "Easy endurance progression, strength maintenance",
    why: "Strendex selected the endurance scenario because endurance trails strength substantially. Your three lifting sessions and one endurance session already fill four available days; replacing one lifting day gives the lower side room without adding sessions. The small running base calls for a conservative version of that scenario.",
    prioritize: ["Build two continuous, conversational runs gradually; confirm the starting duration feels easy before extending either run."],
    maintain: ["Hold lifting performance with two focused sessions, retaining squat, bench and deadlift practice while doing fewer total sets."],
    reduce: ["Stop chasing lifting personal bests and extra accessory volume this block; use that time for running and recovery."],
  },
  weekPlan: {
    sessions: [
      {
        type: "strength",
        intensity: "moderate",
        title: "Squat and bench",
        durationMinutes: 50,
        prescription: "Squat 3 x 4–6, bench press 3 x 4–6, row 2 x 8–10. Rest enough to keep reps controlled; leave about 2 reps in reserve.",
        purpose: "Retain squat and bench performance.",
      },
      {
        type: "run",
        intensity: "easy",
        title: "Easy run A",
        durationMinutes: 20,
        prescription: "Run continuously for 20 minutes at conversational effort. Keep the opening minutes especially gentle; no fast finish.",
        purpose: "Establish a repeatable easy running duration.",
      },
      {
        type: "strength",
        intensity: "moderate",
        title: "Deadlift and bench",
        durationMinutes: 50,
        prescription: "Deadlift 3 x 3–5, bench press 2 x 5–6, split squat 2 x 6 each side. Leave about 2 reps in reserve throughout.",
        purpose: "Retain deadlift performance and bench practice.",
      },
      {
        type: "run",
        intensity: "easy",
        title: "Easy run B",
        durationMinutes: 20,
        prescription: "Run continuously for 20 minutes at conversational effort. Choose a repeatable route and finish without increasing effort.",
        purpose: "Build a second manageable running day.",
      },
    ],
    arrangement:
      "Follow this order on separate days, with rest between strength sessions where possible. Include progressive lift warm-ups within the listed time. If a day is lost, drop the second strength session first; never cram missed work into another day.",
  },
  phases: [
    {
      focus: "Weeks 1–2: Settle and record",
      guidance: "Keep both runs at 20 minutes and confirm they remain conversational. Record the easy-loop baseline during a planned run. Set lifting effort without grinding; do not add sets.",
    },
    {
      focus: "Weeks 3–6: Extend easy running",
      guidance: "If recovery holds, use these run A/B durations: week 3, 25/20 minutes; week 4, 25/25; week 5, 30/25; week 6, 30/30. Hold the previous week whenever a guardrail triggers. Keep lifting sets unchanged.",
    },
    {
      focus: "Weeks 7–8: Consolidate and check",
      guidance: "Hold running duration in week 7. In week 8, shorten both runs to 20 minutes and repeat the easy-loop check. Replace normal main-lift work with retests across the two strength days; omit accessories. Only those two lift sessions may be hard.",
    },
  ],
  recoveryGuardrails: [
    "If fair sleep becomes noticeably worse for two nights or family/work stress rises, hold running duration and remove one set from each main lift.",
    "If easy runs stop feeling conversational or leg fatigue carries into the next session, return the affected run to its previous duration; add no speedwork.",
    "If the same lifting work feels harder across two sessions, pause running progression and reduce accessory work before pursuing more volume.",
  ],
  retest: {
    metrics: ["Easy loop time", "Easy loop effort", "Bench load and reps", GARBLED_METRIC],
    protocol:
      "In weeks 1 and 8, cover the same short measured loop within an easy run; record conversational-effort time and effort (1–10). In week 8, on separate strength days, fully warm up, then repeat each lift’s original measurement method: squat/bench first, deadlift second. Record load and reps. Stay within session times.",
    successSignal:
      "A quicker loop at the same easy effort, or lower effort at similar time, suggests progress. Matching original lift results means holding. Missed sessions, worsening recovery or declining lifts call for caution. This easy check cannot validate the scenario’s assumed 5K time.",
    nextDecision:
      "Continue an endurance emphasis if running becomes easier while lifts hold. If strength or recovery slips, reduce running progression first. Consider a timed 5K in a later block once the easy running base supports hard running.",
  },
  confidenceNote:
    "This Blueprint rests on self-reported performances and answers. The run’s date is unknown, and the lifts’ measurement methods are unspecified; the opening weeks should confirm current easy-running tolerance.",
};

type Draft = typeof REAL_AR_V7;
const withPhase3 = (r: Draft, guidance: string): Draft => ({
  ...r,
  phases: r.phases.map((p, i) => (i === 2 ? { ...p, guidance } : p)),
});
const withProtocol = (r: Draft, protocol: string): Draft => ({ ...r, retest: { ...r.retest, protocol } });

/** The same report with only the three defects corrected (the garbled metric is left in: it must be ignored). */
const CORRECTED = withPhase3(
  withProtocol(
    REAL_AR_V7,
    "In weeks 1 and 8, cover the same short measured loop within an easy run; record time and effort (1–10). On the two strength days, as the first working set, repeat your week-1 weight for squat and bench, then deadlift; record the reps and the reps left in reserve.",
  ),
  "Hold running duration in week 7. In week 8, shorten both runs to 20 minutes and repeat the easy-loop check. Do the lift checks as the first working set of each strength session; omit accessories.",
);

describe("the real ar-v7 report is now rejected, and its corrected version accepted", () => {
  it("the verbatim ar-v7 report fails: it asks for an unknown lift measurement method", () => {
    assert.deepEqual(validateReport(REAL_AR_V7, P1_CONTEXT), { ok: false, error: "max_lift_test" });
  });

  it("with only the retest fixed, its weeks 7–8 phase still fails: no session is labelled hard", () => {
    const r = withProtocol(REAL_AR_V7, CORRECTED.retest.protocol);
    assert.deepEqual(validateReport(r, P1_CONTEXT), { ok: false, error: "intensity_mismatch" });
  });

  it("the corrected report passes, with Strendex's metric names in place of the model's", () => {
    const v = validateReport(CORRECTED, P1_CONTEXT);
    assert.equal(v.ok, true, JSON.stringify(v));
    if (!v.ok) return;
    assert.deepEqual(v.report.retest.metrics, P1_PLAN.measures);
    assert.ok(!v.report.retest.metrics.includes(GARBLED_METRIC));
  });
});

describe("retest metrics are Strendex's, named from the athlete's own inputs", () => {
  it("the model is no longer asked for metrics", () => {
    assert.equal("metrics" in REPORT_JSON_SCHEMA.properties.retest.properties, false);
    assert.deepEqual(REPORT_JSON_SCHEMA.properties.retest.required, ["protocol", "successSignal", "nextDecision"]);
  });

  it("whatever the model sends as metrics never reaches the report", () => {
    for (const metrics of [[GARBLED_METRIC], ["Hybrid Score 70"], [], "not a list"]) {
      const v = validateReport({ ...CORRECTED, retest: { ...CORRECTED.retest, metrics } }, P1_CONTEXT);
      assert.equal(v.ok, true, JSON.stringify(metrics));
      if (v.ok) assert.deepEqual(v.report.retest.metrics, P1_PLAN.measures);
    }
  });

  it("names the run check and each entered lift, matching the retest mode", () => {
    assert.deepEqual(P1_PLAN.measures, [
      "Easy loop: time and effort",
      "Bench: reps at your week-1 weight",
      "Squat: reps at your week-1 weight",
      "Deadlift: reps at your week-1 weight",
    ]);
    const runner = { ...P1_LIMITS, allowHardRuns: true };
    assert.deepEqual(retestPlan(runner, "experienced", "10K", ["Squat"]).measures, ["10K time", "Squat: reps at your week-1 weight"]);
    // No run entered: never a timed run of an unknown distance.
    assert.equal(retestPlan(runner, "experienced", null, LIFTS).run, "effort_check");
  });

  it("only lifts the athlete entered are measured", () => {
    const r = fixtureResponse();
    const benchOnly = { ...r.diagnosis.benchmark, lifts: r.diagnosis.benchmark.lifts.filter((l) => l.lift === "bench") };
    const plan = retestPlanFor(P1, P1_LIMITS, benchOnly);
    assert.deepEqual(plan.liftsTested, ["Bench"]);
    assert.deepEqual(plan.measures, ["Easy loop: time and effort", "Bench: reps at your week-1 weight"]);
  });

  it("every measure fits a short label", () => {
    for (const m of P1_PLAN.measures) assert.ok(m.length <= 40, m);
  });
});

describe("the protocol must test every measure it is shown with", () => {
  it("rejects a protocol that drops a lift or the run check", () => {
    const noDeadlift = withProtocol(CORRECTED, "Cover the same easy loop in weeks 1 and 8 and record time and effort. On a strength day, repeat your week-1 weight for squat and bench and record the reps.");
    assert.deepEqual(validateReport(noDeadlift, P1_CONTEXT), { ok: false, error: "retest_coverage" });
    const noRun = withProtocol(CORRECTED, "On the two strength days, repeat your week-1 weight for squat, bench and deadlift; record the reps and the reps left in reserve.");
    assert.deepEqual(validateReport(noRun, P1_CONTEXT), { ok: false, error: "retest_coverage" });
  });

  it("accepts common names for the same lifts", () => {
    const named = withProtocol(CORRECTED, "Time the same easy loop in weeks 1 and 8. On the strength days, repeat your week-1 weight for back squat, bench press and trap-bar deadlift; record the reps.");
    assert.equal(validateReport(named, P1_CONTEXT).ok, true);
  });

  it("a lift the athlete did not enter is not required", () => {
    const plan = retestPlan(P1_LIMITS, "experienced", "5K", ["Squat", "Bench"]);
    const r = withProtocol(CORRECTED, "Time the same easy loop in weeks 1 and 8. On a strength day, repeat your week-1 weight for squat and bench; record the reps.");
    assert.equal(validateReport(r, { ...P1_CONTEXT, retest: plan }).ok, true);
  });
});

describe("lift retests never assume a one-rep max", () => {
  it("there is no lift mode that repeats the original measurement", () => {
    for (const experience of ["new", "developing", "experienced"] as const) {
      for (const limits of [P1_LIMITS, { ...P1_LIMITS, injury: true }, { ...P1_LIMITS, recoveryLimited: true }]) {
        assert.ok(["working_set", "rep_check"].includes(retestPlan(limits, experience, "5K", LIFTS).lifts));
      }
    }
  });

  it("detects max, failure and unknown-method wording", () => {
    for (const t of [
      "Repeat each lift’s original measurement method: squat/bench first, deadlift second.",
      "Retest your squat and deadlift the way you measured the numbers you entered.",
      "Work up to a heavy single on each lift.",
      "Test your 1RM on squat, bench and deadlift.",
      "Find your new one-rep max.",
      "Take the bench set to failure and record the reps.",
      "Make a max attempt on the deadlift.",
      "Hit a new PR on the squat.",
    ]) assert.equal(describesMaxLiftTest(t), true, t);
  });

  it("accepts fixed-weight checks and negated wording", () => {
    for (const t of [
      "No max attempts: repeat your week-1 weight and record the reps.",
      "Stop 2 reps short of failure.",
      "Never test a one-rep max this block.",
      "Use the same warm-up and the same depth as in week 1.",
      "Record the weight, the reps and the reps left in reserve.",
      "This is not a max test.",
    ]) assert.equal(describesMaxLiftTest(t), false, t);
  });

  it("rejects a max in the success signal or in the weeks 7–8 phase", () => {
    const signal = { ...CORRECTED, retest: { ...CORRECTED.retest, successSignal: "Progress is a new 1RM on each lift." } };
    assert.deepEqual(validateReport(signal, P1_CONTEXT), { ok: false, error: "max_lift_test" });
    const phase = withPhase3(CORRECTED, "Hold week 7. In week 8, work up to a heavy single on squat and deadlift.");
    assert.deepEqual(validateReport(phase, P1_CONTEXT), { ok: false, error: "max_lift_test" });
  });

  it("the prompt says the method is unknown, forbids maxes, and gives both fixed-weight checks", () => {
    const { system } = promptFor(P1);
    assert.match(system, /Strendex does not know whether the lifts the athlete entered were one-rep maxes, estimates or another kind of set/);
    assert.match(system, /Never ask them to repeat "the way they measured" a lift, never ask for a max, a heavy single or a set to failure/);
    assert.match(system, /lifts "working_set": no max attempts\. In week 1, during a planned strength session, choose a weight/);
    assert.match(system, /lifts "rep_check": no max attempts/);
    assert.doesNotMatch(system, /heavy_set|the way they measured the number they entered/);
  });

  it("the page says a retest does not produce a new Hybrid Score", () => {
    const page = render();
    assert.ok(page.includes(RETEST_SCORE_NOTE.slice(0, 50)));
    assert.match(RETEST_SCORE_NOTE, /They don’t produce a new Hybrid Score/);
  });
});

describe("beginner, injury and recovery limits", () => {
  const P3: AssessmentAnswers = { ...P1, trainingYears: "u1", consistency: "inconsistent", sleepHours: "5_6", stress: "high", mainConstraint: "recovery", holdingBack: undefined };

  it("new, injured or recovery-limited athletes get the lighter rep check", () => {
    for (const a of [P3, { ...P1, mainConstraint: "injury" as const }, { ...P1, sleepQuality: "poor" as const }, { ...P1, trainingYears: "1_2" as const }]) {
      const l = planLimits(a);
      assert.equal(retestPlan(l, trainingExperience(a, l), "5K", LIFTS).lifts, "rep_check", JSON.stringify(a));
    }
  });

  it("experience is read from years and consistency, never assumed", () => {
    assert.equal(trainingExperience(P1, P1_LIMITS), "experienced");
    assert.equal(trainingExperience(P3, planLimits(P3)), "new");
    const dev = { ...P1, trainingYears: "1_2" as const };
    assert.equal(trainingExperience(dev, planLimits(dev)), "developing");
    const patchy = { ...P1, consistency: "inconsistent" as const };
    assert.equal(trainingExperience(patchy, planLimits(patchy)), "developing");
  });

  it("the rep check is lighter and defers to a professional with an injury", () => {
    const { system } = promptFor(P1);
    assert.match(system, /about 8 good reps, stopping 2–3 reps short of failure/);
    assert.match(system, /With an injury or limitation, test only movements that are comfortable, and defer to a healthcare professional/);
  });

  it("running still starts with run/walk for a beginner and continuously for p1", () => {
    assert.equal(runningContext(P3, planLimits(P3), { distance: "5k", seconds: 33 * 60 }).startingPoint, "run_walk");
    assert.equal(runningContext(P1, P1_LIMITS, { distance: "5k", seconds: 29 * 60 + 10 }).startingPoint, "continuous_short");
  });
});

describe("effort words agree with the week's labels", () => {
  it("detects text that makes a session hard", () => {
    for (const t of [
      "Only those two lift sessions may be hard.",
      "The deadlift session can be hard this week.",
      "The retest day should be a hard session.",
      "Week 8 counts as a hard week.",
    ]) assert.equal(assignsHardEffort(t), true, t);
  });

  it("ignores conditions, negations and difficulty", () => {
    for (const t of [
      "If a run feels hard, hold the duration.",
      "No session should be hard this block.",
      "These runs should not be hard.",
      "Four sessions may be hard to fit into a busy week.",
      "Never two hard days in a row.",
      "Rate how hard it felt from 1 to 10.",
    ]) assert.equal(assignsHardEffort(t), false, t);
  });

  it("a hard session in the phases is accepted when the week labels one hard", () => {
    const limits = { ...P1_LIMITS, allowHardRuns: true };
    const hardLift = {
      ...CORRECTED,
      weekPlan: {
        ...CORRECTED.weekPlan,
        sessions: CORRECTED.weekPlan.sessions.map((s, i) => (i === 0 ? { ...s, intensity: "hard" } : s)),
      },
    };
    const r = withPhase3(hardLift, "Hold week 7. In week 8, only the first strength session may be hard; repeat the easy-loop check.");
    assert.equal(validateReport(r, { ...P1_CONTEXT, limits }).ok, true);
    assert.deepEqual(validateReport(withPhase3(CORRECTED, r.phases[2].guidance), P1_CONTEXT), { ok: false, error: "intensity_mismatch" });
  });

  it("the phases may not add hard running when the plan allows none", () => {
    assert.equal(P1_LIMITS.allowHardRuns, false);
    const tempo = {
      ...CORRECTED,
      phases: CORRECTED.phases.map((p, i) => (i === 1 ? { ...p, guidance: "From week 4, finish run B with 5 minutes of tempo running." } : p)),
    };
    assert.deepEqual(validateReport(tempo, P1_CONTEXT), { ok: false, error: "hard_run_not_allowed" });
    assert.equal(describesHardRunningClause("If the runs still feel hard, repeat week 2."), false);
    assert.equal(describesHardRunningClause("Keep all running easy; no intervals or tempo."), false);
  });

  it("the prompt ties effort words to the labels", () => {
    assert.match(promptFor(P1).system, /never describe a session, a retest or a week as hard \(or say it "may be hard"\) unless weekPlan labels that session hard/);
  });
});

describe("experienced athletes: maintenance that is specific to them", () => {
  it("DATA carries their experience and the retest plan built from their benchmark", () => {
    const data = promptFor(P1).data;
    assert.equal(data.experience, "experienced");
    assert.deepEqual(data.retestPlan.liftsTested, LIFTS);
    assert.equal(data.retestPlan.lifts, "working_set");
    assert.equal(data.trainingLoad.strengthSessionsPerWeek, 3);
  });

  it("the prompt asks for their current split, what is preserved and why, and no beginner template", () => {
    const { system } = promptFor(P1);
    assert.match(system, /Lifting "experienced": they know the main lifts and how to warm up — never a beginner template or basics/);
    assert.match(system, /Start from their current split/);
    assert.match(system, /say which of their current sessions stays, which changes and what it becomes/);
    assert.match(system, /each main lift they entered stays in the week at least once, in fewer sets that are still heavy and left short of failure/);
    assert.match(system, /trainingDirection\.maintain says what is preserved and why that is enough/);
    assert.match(system, /keeps the main-lift variations they already use/);
  });

  it("preferences come only from what the athlete wrote; time is a ceiling, not a target", () => {
    const { system } = promptFor(P1);
    assert.match(system, /Use a preference only when the athlete states it in their own free-text answer, and never infer one from their background/);
    assert.match(system, /If they say they prefer combined strength-and-endurance sessions, a hybrid session .* counts as a running session/);
    assert.match(system, /Available time is a ceiling, not a target/);
  });

  it("a held side keeps a session: an endurance block for a lifter cannot drop every strength session", () => {
    const runsOnly = {
      ...CORRECTED,
      weekPlan: { ...CORRECTED.weekPlan, sessions: CORRECTED.weekPlan.sessions.filter((s) => s.type === "run") },
    };
    assert.deepEqual(validateReport(runsOnly, P1_CONTEXT), { ok: false, error: "direction_mismatch" });
  });

  it("without entered lifts, a runs-only endurance week is consistent", () => {
    const plan = retestPlan(P1_LIMITS, "experienced", "5K", []);
    const runsOnly = {
      ...CORRECTED,
      weekPlan: { ...CORRECTED.weekPlan, sessions: CORRECTED.weekPlan.sessions.filter((s) => s.type === "run") },
    };
    assert.equal(validateReport(runsOnly, { ...P1_CONTEXT, retest: plan }).ok, true);
  });

  it("the hand-written fixture shows the new contract end to end", () => {
    const page = render();
    for (const m of ["Easy loop: time and effort", "Squat: reps at your week-1 weight"]) assert.ok(page.includes(m), m);
    assert.doesNotMatch(page, /laptop|original measurement method|the way you measured/);
    assert.equal(FIXTURE_REPORT.retest.metrics.length, 0, "the fixture's metrics are filled by the server");
  });
});

function promptFor(a: AssessmentAnswers) {
  const r = fixtureResponse({ answers: a === P1 ? FIXTURE_ANSWERS : a });
  const { system, user } = buildAthleteReviewInput({
    computed: { ...r.computed, overallPercentile: 0 } as never,
    benchmark: { bodyweightKg: 88, benchKg: 125, squatKg: 175, deadliftKg: 211 },
    scenarios: r.scenarios,
    diagnosis: r.diagnosis,
    answers: a,
    unitSystem: "lb",
    run: { distance: "5k", seconds: 29 * 60 + 10 },
  });
  return { system, data: JSON.parse(user.replace(/^DATA:\n/, "")) };
}

function render(): string {
  const html = renderToStaticMarkup(createElement(ReportView, { result: fixtureResponse(), onRetake: () => {} }));
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/&#x27;/g, "'");
}

// Type check: the fixture report is still an AthleteReviewReport.
void (FIXTURE_REPORT satisfies AthleteReviewReport);
