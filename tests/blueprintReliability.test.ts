// Group 2 reliability corrections (ar-v10), from the real ar-v9 report for
// harness profile p3 (a fictional beginner). That report was good coaching but
// was rejected with `retest_coverage`: its protocol said "record weight and
// clean reps for each prescribed exercise" instead of repeating the names,
// although the structured strength session named all three movements. It also
// listed its run session at 20 minutes while weeks 5–6 described 24.
// AR_V9_P3 below is that model output, verbatim (run 2026-10-22T19-50-37-344Z-REAL).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import EightWeekPlan from "../app/athlete-review/components/report/EightWeekPlan";
import { liftingExperience, retestPlan } from "../lib/athleteReview/coachingContext";
import { planLimits } from "../lib/athleteReview/planLimits";
import { buildAthleteReviewInput } from "../lib/athleteReview/prompt";
import { uncoveredRetestMeasures, validateReport } from "../lib/athleteReview/reportSchema";
import type { AssessmentAnswers, PlanSession } from "../lib/athleteReview/types";
import { FIXTURE_ANSWERS, fixtureResponse } from "./fixtures/blueprint";

const P3: AssessmentAnswers = {
  ageRange: "25_34",
  trainingYears: "u1",
  background: "general",
  strengthSessions: 1,
  enduranceSessions: 1,
  weeklyRunVolume: "u10",
  sessionDuration: "30_45",
  programming: "no_plan",
  consistency: "inconsistent",
  primaryGoal: "athleticism",
  timeline: "8_12w",
  daysAvailable: 3,
  sleepHours: "5_6",
  sleepQuality: "poor",
  stress: "high",
  recovery: "below_avg",
  mainConstraint: "recovery",
  holdingBack: "Long work days, I sleep badly and I never know what to do when I get to the gym.",
};
const P3_LIMITS = planLimits(P3);
const LIFTS = ["Bench", "Squat", "Deadlift"];
const P3_PLAN = retestPlan(P3_LIMITS, liftingExperience(P3, P3_LIMITS), "5K", LIFTS);
const P3_CONTEXT = { limits: P3_LIMITS, focus: "endurance_push" as const, retest: P3_PLAN };

const AR_V9_P3 = {
  "headline": "Build easy running gradually while keeping one simple strength session.",
  "insight": "Your strength side currently leads your endurance side against the Strendex reference baseline. Your reported 5K in 33:00 and limited running volume fit that profile, while an inconsistent first year of training makes repeatable performance less certain.",
  "strengths": [
    {
      "title": "A foothold in both disciplines",
      "detail": "You already include lifting and running, so this block can build on familiar activities rather than introduce another type of training.",
      "evidence": "One strength session and one endurance session per week."
    }
  ],
  "limiters": [
    {
      "title": "Recovery limits what fits",
      "detail": "Short, poor-quality sleep and high stress leave little room for extra workload. Completing modest sessions without feeling increasingly drained is the first hurdle.",
      "evidence": "5–6 hours of sleep; poor sleep quality; high stress; below-average recovery."
    },
    {
      "title": "Gym decisions interrupt consistency",
      "detail": "Long work days and uncertainty about what to do make an unstructured session harder to complete reliably.",
      "evidence": "Inconsistent training; no consistent plan; uncertainty when arriving at the gym."
    }
  ],
  "trainingDirection": {
    "emphasis": "Easy endurance, steady strength",
    "why": "Strendex selected the endurance scenario because endurance trails strength, fitting your general-athleticism goal. Keep your current one-lift, one-run split, but give each session a fixed job. Recovery limits make this block deliberately more conservative than the scenario’s assumed improvement.",
    "prioritize": [
      "Progress easy run/walk time within the existing running day, first proving that the starting session feels manageable."
    ],
    "maintain": [
      "Keep a squat, bench-press variation and deadlift variation each week. Controlled sets preserve movement practice without chasing heavier lifting."
    ],
    "reduce": [
      "Skip fast running, extra gym exercises and additional training days; leave recovery room rather than filling all available time."
    ]
  },
  "weekPlan": {
    "sessions": [
      {
        "type": "strength",
        "intensity": "moderate",
        "title": "Simple full-body strength",
        "durationMinutes": 30,
        "prescription": "Do a goblet squat, dumbbell bench press and dumbbell Romanian deadlift: 2 sets of 6–10 each. Begin light, aiming for 8 controlled reps with 2–3 good reps left. Rest 1–2 minutes. Only add the smallest weight step when every set reaches 10 with reps spare.",
        "purpose": "Practise the three movements and hold strength."
      },
      {
        "type": "run",
        "intensity": "easy",
        "title": "Easy run/walk",
        "durationMinutes": 20,
        "prescription": "Repeat 2 minutes of easy running and 2 minutes of walking five times. Keep the running conversational, not fast. Use a short measured loop within this session for the baseline check.",
        "purpose": "Establish a manageable running session."
      }
    ],
    "arrangement": "Separate sessions with a rest day. Warm up for 5 minutes before lifting, within its duration. Reps in reserve means stop when you could still do 2 more good reps. If time disappears, cut second lifting sets first; do not cram missed sessions."
  },
  "phases": [
    {
      "focus": "Weeks 1–2: establish the routine",
      "guidance": "Keep both sessions unchanged and record the baseline checks inside them. The modest start tests whether you can complete the week without accumulating fatigue; it is not a setup for a large performance jump."
    },
    {
      "focus": "Weeks 3–6: extend running segments",
      "guidance": "In weeks 3–4, use four rounds of 3 minutes running and 2 minutes walking, still 20 minutes. In weeks 5–6, use four rounds of 4 minutes running and 2 minutes walking, totaling 24 minutes. Hold a step whenever recovery slips."
    },
    {
      "focus": "Weeks 7–8: consolidate and check",
      "guidance": "Hold week 6’s running format in week 7; continuous running remains a later goal, not a requirement. Before week 8’s checks, keep the preceding days easy. Return the run to 20 minutes and use only one working set per lift."
    }
  ],
  "recoveryGuardrails": [
    "If sleep worsens or fatigue carries into the next session, hold the running progression and remove the second set of each lift that week.",
    "If running stops feeling conversational, shorten the running segments and extend walking within the same session time.",
    "After a draining work day, shorten rather than intensify the session. Do not make up missed minutes later."
  ],
  "retest": {
    "protocol": "In week 1, time a measured loop during the run using 2-minute running and walking segments; record effort from 1–10. On the strength day, record weight and clean reps for each prescribed exercise: about 8, leaving 2–3 good reps. In week 8, repeat that loop and format, recording time and effort. Repeat each exercise’s first set with identical weight and warm-up, recording reps and leaving 2 good reps.",
    "successSignal": "A quicker loop at similar easy effort suggests progress. More clean reps at unchanged weight, or unchanged reps with more spare, is progress; unchanged results mean holding. Missed sessions or worsening fatigue call for caution. This check cannot test the scenario’s assumed run time.",
    "nextDecision": "Continue gradual endurance work if checks improve and recovery holds. If fatigue or attendance worsens, simplify before progressing. Consider a timed run in a later block only after regular easy running and recovery are established; these checks do not update your Hybrid Score."
  },
  "confidenceNote": "This Blueprint rests on self-reported results and answers. The reported run’s date is unknown, and your current comfortable running duration and lift-testing methods are uncertain."
};

type Report = typeof AR_V9_P3;
const sessions = (r: Report) => r.weekPlan.sessions as PlanSession[];
const withProtocol = (protocol: string): Report => ({ ...AR_V9_P3, retest: { ...AR_V9_P3.retest, protocol } });
const withStrength = (prescription: string): Report => ({
  ...AR_V9_P3,
  weekPlan: {
    ...AR_V9_P3.weekPlan,
    sessions: AR_V9_P3.weekPlan.sessions.map((s) => (s.type === "strength" ? { ...s, prescription } : s)),
  },
});

describe("the real ar-v9 report is no longer a false rejection", () => {
  it("passes as generated, with Strendex's measures", () => {
    assert.equal(P3_PLAN.lifts, "rep_check");
    const v = validateReport(AR_V9_P3, P3_CONTEXT);
    assert.equal(v.ok, true, JSON.stringify(v));
    if (v.ok) assert.deepEqual(v.report.retest.metrics, P3_PLAN.measures);
  });

  it("its protocol covers every measure by reference to the structured session", () => {
    assert.match(AR_V9_P3.retest.protocol, /each prescribed exercise/);
    assert.doesNotMatch(AR_V9_P3.retest.protocol, /squat|bench|deadlift/i);
    assert.deepEqual(uncoveredRetestMeasures(P3_PLAN, AR_V9_P3.retest.protocol, sessions(AR_V9_P3)), []);
  });
});

describe("genuine omissions are still rejected, and say which measure is missing", () => {
  it("a reference covers only what the strength session actually trains", () => {
    const noHinge = withStrength("Do a goblet squat and dumbbell bench press: 2 sets of 6–10 each. Begin light, aiming for 8 controlled reps with 2–3 good reps left.");
    assert.deepEqual(uncoveredRetestMeasures(P3_PLAN, noHinge.retest.protocol, sessions(noHinge)), ["Deadlift"]);
    assert.deepEqual(validateReport(noHinge, P3_CONTEXT), { ok: false, error: "retest_coverage" });
  });

  it("naming some lifts and not others leaves the rest uncovered, even with a reference", () => {
    const partial = withProtocol("Time the same loop in the week-1 run/walk format in weeks 1 and 8. Record the goblet squat and dumbbell bench press reps for each exercise at the same weight.");
    assert.deepEqual(uncoveredRetestMeasures(P3_PLAN, partial.retest.protocol, sessions(partial)), ["Deadlift"]);
    assert.deepEqual(validateReport(partial, P3_CONTEXT), { ok: false, error: "retest_coverage" });
  });

  it("no lift check at all, or no run check, is uncovered", () => {
    const runOnly = withProtocol("In weeks 1 and 8, time the same measured loop in the 2-minute run/walk format and rate the effort from 1 to 10.");
    assert.deepEqual(uncoveredRetestMeasures(P3_PLAN, runOnly.retest.protocol, sessions(runOnly)), LIFTS);
    const liftsOnly = withProtocol("On the strength day, record weight and clean reps for each prescribed exercise in week 1, and repeat them in week 8.");
    assert.deepEqual(uncoveredRetestMeasures(P3_PLAN, liftsOnly.retest.protocol, sessions(liftsOnly)), ["run"]);
    for (const r of [runOnly, liftsOnly]) assert.deepEqual(validateReport(r, P3_CONTEXT), { ok: false, error: "retest_coverage" });
  });

  it("an experienced lifter's working-set check covers by reference only the lifts themselves", () => {
    const plan = retestPlan({ ...P3_LIMITS, recoveryLimited: false }, "experienced", "5K", LIFTS);
    assert.equal(plan.lifts, "working_set");
    const barbell: PlanSession[] = [{ type: "strength", intensity: "moderate", title: "Main lifts", durationMinutes: 45, prescription: "Back squat 3 x 5, bench press 3 x 5, deadlift 2 x 5, 2 reps in reserve.", purpose: "Hold strength." }];
    const variations: PlanSession[] = [{ ...barbell[0], prescription: "Leg press 3 x 8, incline push-ups 3 x 10, hip thrust 3 x 8." }];
    const protocol = "Time the same easy loop in weeks 1 and 8. Repeat the first set of each lift at the week-1 weight and record the reps.";
    assert.deepEqual(uncoveredRetestMeasures(plan, protocol, barbell), []);
    assert.deepEqual(uncoveredRetestMeasures(plan, protocol, variations), LIFTS);
  });
});

describe("safety rules are unchanged by the coverage fix", () => {
  it("a max or a timed run in the same protocol is still rejected", () => {
    const max = withProtocol(AR_V9_P3.retest.protocol.replace("Repeat each exercise’s first set with identical weight and warm-up", "Test a new 1RM on each prescribed exercise"));
    assert.deepEqual(validateReport(max, P3_CONTEXT), { ok: false, error: "max_lift_test" });
    const trial = withProtocol(`${AR_V9_P3.retest.protocol} In week 8, also run a 5K time trial.`);
    assert.deepEqual(validateReport(trial, P3_CONTEXT), { ok: false, error: "hard_run_not_allowed" });
  });

  it("a hard session the week does not label hard is still rejected", () => {
    const r = { ...AR_V9_P3, phases: AR_V9_P3.phases.map((p, i) => (i === 2 ? { ...p, guidance: `${p.guidance} The strength day may be hard.` } : p)) };
    assert.deepEqual(validateReport(r, P3_CONTEXT), { ok: false, error: "intensity_mismatch" });
  });
});

describe("a session's listed minutes are the longest it runs in the block", () => {
  const { system } = promptFor(P3);

  it("the observed contradiction: a 20-minute session that the phases take to 24", () => {
    assert.equal(AR_V9_P3.weekPlan.sessions[1].durationMinutes, 20);
    assert.match(AR_V9_P3.phases[1].guidance, /totaling 24 minutes/);
  });

  it("the prompt fixes one convention: durationMinutes is the longest length, week 1 is stated in the prescription", () => {
    assert.match(system, /durationMinutes is the longest the session runs in any week of the block, and the page shows it as "up to N min"/);
    assert.match(system, /When the phases lengthen a session, set durationMinutes to that longest length and say in the prescription what week 1 looks like/);
    assert.match(system, /Phase guidance never takes a session past its durationMinutes, and every length stays within DATA\.planLimits/);
    assert.match(system, /never take a session past its durationMinutes/);
  });

  it("the page shows each length as a ceiling", () => {
    const html = renderToStaticMarkup(createElement(EightWeekPlan, { report: fixtureResponse().report }));
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    assert.match(text, /Run Up to 20 min Easy effort/);
    assert.match(text, /Run Up to 45 min Easy effort Longer easy run Week 1: 25 min/);
    assert.doesNotMatch(text, /Run 20 min Easy/);
  });

  it("the coherent version of the ar-v9 run session passes; a longest length over the athlete's limit does not", () => {
    const run = AR_V9_P3.weekPlan.sessions[1];
    const coherent = {
      ...AR_V9_P3,
      weekPlan: {
        ...AR_V9_P3.weekPlan,
        sessions: [AR_V9_P3.weekPlan.sessions[0], { ...run, durationMinutes: 25, prescription: `Week 1: 20 minutes. ${run.prescription} The phases build this to 24 minutes.` }],
      },
    };
    assert.equal(validateReport(coherent, P3_CONTEXT).ok, true);
    const over = { ...coherent, weekPlan: { ...coherent.weekPlan, sessions: [coherent.weekPlan.sessions[0], { ...coherent.weekPlan.sessions[1], durationMinutes: 50 }] } };
    assert.equal(P3_LIMITS.maxMinutes, 45);
    assert.deepEqual(validateReport(over, P3_CONTEXT), { ok: false, error: "session_duration" });
  });
});

function promptFor(a: AssessmentAnswers) {
  const r = fixtureResponse({ answers: FIXTURE_ANSWERS });
  const { system } = buildAthleteReviewInput({
    computed: { ...r.computed, overallPercentile: 0 } as never,
    benchmark: { bodyweightKg: 74, benchKg: 50, squatKg: 70, deadliftKg: 90 },
    scenarios: r.scenarios,
    diagnosis: r.diagnosis,
    answers: a,
    unitSystem: "kg",
    run: { distance: "5k", seconds: 33 * 60 },
  });
  return { system };
}
