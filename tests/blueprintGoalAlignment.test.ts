// Group 2 goal-alignment corrections (ar-v11), from the real ar-v10 report for
// harness profile p2 (a fictional experienced runner: 6–9 years, 5 runs and 1
// lifting session a week, 36–50 km, strength goal with squat as the priority
// lift, 195 lb entered and a 245 lb target). That report passed validation but:
//   - trained the priority squat only as a goblet squat, with no path to the
//     lift itself, and never mentioned the athlete's own target;
//   - made every run easy, with no longer run or quality run, for a runner who
//     said "I do not want to lose my running";
//   - titled a session "Run check slot" and repeated rest instructions.
// AR_V10_P2 below is that model output, verbatim (run 2026-10-22T20-05-40-251Z-REAL).

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { liftingExperience, retestPlan, retestPlanFor, runningContext, strengthGoal } from "../lib/athleteReview/coachingContext";
import { planLimits } from "../lib/athleteReview/planLimits";
import { buildAthleteReviewInput } from "../lib/athleteReview/prompt";
import { validateReport } from "../lib/athleteReview/reportSchema";
import type { CurrentBenchmark } from "../lib/athleteReview/targets";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import { FIXTURE_ANSWERS, fixtureResponse } from "./fixtures/blueprint";

/** Harness profile p2, as entered. */
const P2: AssessmentAnswers = {
  ageRange: "25_34",
  trainingYears: "6_9",
  background: "running",
  strengthSessions: 1,
  enduranceSessions: 5,
  weeklyRunVolume: "36_50",
  sessionDuration: "61_90",
  programming: "structured",
  consistency: "very",
  primaryGoal: "strength",
  secondaryGoal: "endurance",
  timeline: "3_6m",
  priorityLift: "squat",
  targetLiftValue: 245,
  daysAvailable: 6,
  sleepHours: "7_8",
  sleepQuality: "good",
  stress: "low",
  recovery: "good",
  mainConstraint: "programming",
  holdingBack: "I have never followed a real strength program and I do not want to lose my running.",
};
const P2_LIMITS = planLimits(P2);
/** p2's benchmark as the server described it in that run. */
const P2_BENCHMARK: CurrentBenchmark = {"unit": "lb", "run": {"distance": "10k", "label": "10K", "time": "41:30"}, "lifts": [{"lift": "bench", "label": "Bench", "value": 145}, {"lift": "squat", "label": "Squat", "value": 195}, {"lift": "deadlift", "label": "Deadlift", "value": 245}]};
const P2_PLAN = retestPlanFor(P2, P2_LIMITS, P2_BENCHMARK);

const AR_V10_P2 = {
  "headline": "Build your squat and other lifts while keeping running regular and mostly easy.",
  "insight": "Your 10K in 41:30 and six to nine years of training fit your running-led background. Endurance leads your profile, while your own account suggests that strength has not yet had the same structured development. That difference reflects training history, not a lack of potential.",
  "strengths": [
    {
      "title": "A dependable training foundation",
      "detail": "Very consistent training gives you a useful foundation for following and evaluating a repeatable strength progression.",
      "evidence": "Very consistent; currently following a structured program."
    },
    {
      "title": "Recovery supports a measured change",
      "detail": "Your reported recovery leaves room to change the training mix without needing to fill every available minute.",
      "evidence": "Seven to eight hours of sleep; good sleep quality and recovery; low stress."
    }
  ],
  "limiters": [
    {
      "title": "Strength progression lacks a clear framework",
      "detail": "You identify programming knowledge as the main constraint and report never following a real strength program. Concern about losing running also makes the trade-off harder to judge.",
      "evidence": "Primary constraint: programming knowledge; wants strength without losing running."
    }
  ],
  "trainingDirection": {
    "emphasis": "Strength progression, running maintenance",
    "why": "The strength scenario matches your primary goal and gives your squat priority. Keep your existing lifting day and turn one of five running days into a second lifting day. You already fill your six available days, so this changes the mix rather than adding sessions or workload.",
    "prioritize": [
      "Progress squat, press and hinge movements through clean repetitions, then small weight increases; give the squat first place in both lifting sessions."
    ],
    "maintain": [
      "Keep four regular runs to support current running performance. Holding performance does not require preserving every running day or chasing mileage."
    ],
    "reduce": [
      "Pause faster-running goals and extra conditioning. The balanced scenario assumes gains on both sides; it is not the same change as this block."
    ]
  },
  "weekPlan": {
    "sessions": [
      {
        "type": "strength",
        "intensity": "moderate",
        "title": "Squat priority",
        "durationMinutes": 40,
        "prescription": "Goblet squat: 3 sets of 6–10. Dumbbell bench press: 2 sets of 6–10. Dumbbell Romanian deadlift: 2 sets of 6–10. Dumbbell row: 2 sets of 8–10. Rest about 1–2 minutes between sets. Use controlled, repeatable movements.",
        "purpose": "Practise the squat first and establish repeatable working sets."
      },
      {
        "type": "run",
        "intensity": "easy",
        "title": "Easy run",
        "durationMinutes": 45,
        "prescription": "Run continuously at conversational effort for 45 minutes from week 1. Keep this duration steady throughout the block; shorten it when recovery calls for less.",
        "purpose": "Keep running regular between lifting days."
      },
      {
        "type": "run",
        "intensity": "easy",
        "title": "Steady easy run",
        "durationMinutes": 50,
        "prescription": "Run continuously for 50 minutes at easy, conversational effort. Hold the duration rather than adding distance or faster sections.",
        "purpose": "Preserve familiar endurance work without a speed target."
      },
      {
        "type": "strength",
        "intensity": "moderate",
        "title": "Full-body strength",
        "durationMinutes": 40,
        "prescription": "Goblet squat: 2 sets of 6–10. Dumbbell bench press: 3 sets of 6–10. Dumbbell Romanian deadlift: 2 sets of 6–10. Dumbbell row: 2 sets of 8–10. Rest about 1–2 minutes between sets.",
        "purpose": "Repeat the main movements and build press practice."
      },
      {
        "type": "run",
        "intensity": "easy",
        "title": "Relaxed run",
        "durationMinutes": 45,
        "prescription": "Run continuously for 45 minutes at conversational effort. Keep the effort relaxed even when your legs feel fresh.",
        "purpose": "Maintain running frequency without another demanding session."
      },
      {
        "type": "run",
        "intensity": "hard",
        "title": "Run check slot",
        "durationMinutes": 65,
        "prescription": "Normally run 50 minutes continuously at conversational effort. Only weeks 1 and 8 use this as the timed 10K check described below, including easy preparation and cooldown within 65 minutes. The hard label applies to those checks only.",
        "purpose": "Maintain an easy run and provide a fixed comparison slot."
      }
    ],
    "arrangement": "Follow this order; place the rest day before Run check slot. Warm up for five minutes within each duration. Begin lifting light; stop when you could still do 2–3 more good reps. If a day disappears, drop Relaxed run first."
  },
  "phases": [
    {
      "focus": "Weeks 1–2: Establish repeatable work",
      "guidance": "Use the lower end of each lifting rep range and record weights and repetitions. Establish the lift checks inside Squat priority and the running baseline inside Run check slot. Keep all other runs easy; confirm the schedule feels manageable before progressing."
    },
    {
      "focus": "Weeks 3–6: Progress the lifts",
      "guidance": "Add one clean repetition per set when you can retain two good reps. Once every set reaches ten with reps spare, add the smallest weight step and return toward six. Otherwise hold the weight. Keep running durations unchanged."
    },
    {
      "focus": "Weeks 7–8: Consolidate and compare",
      "guidance": "Week 7 repeats successful loads without forcing increases. In week 8, remove one set per exercise, keeping the baseline check sets. Shorten ordinary easy runs by ten minutes, keep the two days before the running check easy, and repeat the fixed checks."
    }
  ],
  "recoveryGuardrails": [
    "If sleep quality or recovery drops for several days, hold lifting progression and remove one set per exercise until your normal pattern returns.",
    "If leg fatigue changes your squat technique or makes conversational running feel strained, shorten the next run by ten minutes and hold lifting weights.",
    "Do not replace a missed session with a doubled day. Resume the sequence and preserve the easy days before each running check."
  ],
  "retest": {
    "protocol": "Weeks 1 and 8: after two easy days, run a timed 10K at strong, even effort on the same route in Run check slot. On a separate lifting day, establish dumbbell bench press, goblet squat and dumbbell Romanian deadlift weights for eight clean reps with two spare; record weights, reps and spare reps. Repeat those exercises, weights and warm-up in week 8, again stopping with two spare.",
    "successSignal": "More clean reps at unchanged weights, or unchanged reps with more spare, shows progress; matching is holding. A similar run time supports maintenance. Repeated declines, missed sessions or poorer recovery call for caution. Scenario targets are hypothetical, not expected eight-week results.",
    "nextDecision": "If lifts improve and running holds with manageable recovery, continue the strength emphasis. If running declines, review fatigue and the reduced running schedule before progressing further. If lifts stall despite completed sessions, review technique and progression before adding work."
  },
  "confidenceNote": "This Blueprint rests on self-reported results and answers. Your run’s date and the format of your reported lifts are unknown; the fixed checks provide training comparisons, not changes to your Hybrid Score."
};

const P1 = { ...FIXTURE_ANSWERS, trainingYears: "10p", background: "strength", strengthSessions: 3, enduranceSessions: 1, consistency: "very", daysAvailable: 4, sleepQuality: "fair" } as AssessmentAnswers;
const P3 = { ...FIXTURE_ANSWERS, trainingYears: "u1", background: "general", strengthSessions: 1, enduranceSessions: 1, consistency: "inconsistent", daysAvailable: 3, sessionDuration: "30_45", sleepHours: "5_6", sleepQuality: "poor", stress: "high", recovery: "below_avg", mainConstraint: "recovery", primaryGoal: "athleticism" } as AssessmentAnswers;

describe("the priority lift and the athlete's own target are carried as data", () => {
  it("p2: squat, as entered, with their target — nothing calculated", () => {
    assert.deepEqual(strengthGoal(P2, P2_BENCHMARK), { priorityLift: "Squat", entered: "195 lb", athleteTarget: "245 lb" });
  });

  it("no priority lift, no strength goal; 'overall' names no single lift", () => {
    assert.equal(strengthGoal(P1, P2_BENCHMARK), null);
    assert.equal(strengthGoal(P3, P2_BENCHMARK), null);
    assert.deepEqual(strengthGoal({ ...P2, priorityLift: "overall", targetLiftValue: undefined }, P2_BENCHMARK), { priorityLift: "Overall strength", entered: null, athleteTarget: null });
  });

  it("the prompt DATA carries it for p2 and not for p1", () => {
    assert.deepEqual(promptFor(P2).data.strengthGoal, { priorityLift: "Squat", entered: "195 lb", athleteTarget: "245 lb" });
    assert.equal(promptFor(P1).data.strengthGoal, null);
  });
});

describe("a priority lift shapes the strength work", () => {
  const { system } = promptFor(P2);

  it("first, most sets, every strength session", () => {
    assert.match(system, /A priority lift \(DATA\.strengthGoal\) shapes the strength work: it comes first in each strength session, gets the most sets, and is trained in every strength session/);
  });

  it("the lift itself from a conservative start, with a stated variation for anyone new to that version", () => {
    assert.match(system, /Strendex does not know their equipment, technique or how the entered number was measured/);
    assert.match(system, /trains the lift itself \(for example a barbell back squat\) from a conservative start — 3–4 sets of 5–8 with 2–3 reps in reserve/);
    assert.match(system, /if they have not done that version before, a stated variation \(such as a goblet or box squat\) for the first two weeks, then the lift itself/);
    assert.match(system, /A new lifter starts with the variation and gets a clear point to move on/);
  });

  it("their target is named as their goal, never a prediction, and the lift check follows the trained version", () => {
    assert.match(system, /Name their own target \(DATA\.strengthGoal\.athleteTarget\) as their goal, never as what this block will reach/);
    assert.match(system, /The lift check for that lift uses the version they train/);
  });

  it("the retest stays a fixed-weight rep check for p2, and accepts the barbell squat by name", () => {
    assert.equal(liftingExperience(P2, P2_LIMITS), "developing");
    assert.equal(P2_PLAN.lifts, "rep_check");
    const withBarbell = {
      ...AR_V10_P2,
      retest: { ...AR_V10_P2.retest, protocol: AR_V10_P2.retest.protocol.replace("goblet squat", "back squat") },
    };
    assert.equal(validateReport(withBarbell, { limits: P2_LIMITS, focus: "strength_push", retest: P2_PLAN }).ok, true);
  });
});

describe("established runners keep their running qualities; everyone else stays protected", () => {
  const { system } = promptFor(P2);

  it("p2 is an established runner whose plan allows hard runs", () => {
    assert.equal(runningContext(P2, P2_LIMITS, { distance: "10k", seconds: 41 * 60 + 30 }).startingPoint, "established");
    assert.equal(P2_LIMITS.allowHardRuns, true);
    assert.equal(P2_LIMITS.maxHardSessions, 2);
  });

  it("keeps running near their volume, one longer run and one smaller quality run, and explains the cut", () => {
    assert.match(system, /for an established runner \(DATA\.running\.startingPoint "established"\) without limited recovery or injury/);
    assert.match(system, /keep their running regular and close to what their weekly distance implies, minus what the new strength work replaces/);
    assert.match(system, /Keep one longer easy run and, where DATA\.planLimits allows hard runs, one shorter quality run/);
    assert.match(system, /Say what was reduced and why it serves their main goal/);
    assert.doesNotMatch(system, /- When endurance is held \(strength_push\), keep the runs they do now easy and regular rather than adding to them\./);
  });

  it("beginners, injured and recovery-limited athletes are not given quality running", () => {
    assert.match(system, /Anyone else: keep the runs they do now easy and regular rather than adding to them/);
    const injured = { ...P2, mainConstraint: "injury" as const };
    assert.equal(planLimits(injured).allowHardRuns, false);
    assert.equal(runningContext(injured, planLimits(injured), { distance: "10k", seconds: 2490 }).startingPoint, "run_walk");
    const tired = { ...P2, sleepQuality: "poor" as const };
    assert.equal(planLimits(tired).recoveryLimited, true);
    assert.equal(planLimits(P3).allowHardRuns, false);
  });

  it("the real ar-v10 p2 report — all runs easy — is not something validation rejects: the rule is coaching guidance", () => {
    const runs = AR_V10_P2.weekPlan.sessions.filter((s) => s.type === "run");
    assert.ok(runs.filter((s) => s.title !== "Run check slot").every((s) => s.intensity === "easy"));
    assert.equal(validateReport(AR_V10_P2, { limits: P2_LIMITS, focus: "strength_push", retest: P2_PLAN }).ok, true);
  });
});

describe("clarity", () => {
  const { system } = promptFor(P2);

  it("plain session titles, never internal labels", () => {
    assert.match(system, /Session titles are plain names for what the session is \("Long easy run", "Squat and press"\), never internal labels such as "check slot"/);
    assert.ok(AR_V10_P2.weekPlan.sessions.some((s) => s.title === "Run check slot"));
  });

  it("a check weight that differs from week-1 training is explained", () => {
    assert.match(system, /if the check uses a different weight from week-1 training, say so in one plain sentence and why/);
    // The ar-v10 report trained at the low end of 6–10 in week 1 and checked at an 8-rep weight without saying so.
    assert.match(AR_V10_P2.phases[0].guidance, /lower end of each lifting rep range/);
    assert.match(AR_V10_P2.retest.protocol, /eight clean reps/);
  });

  it("shared rest instructions go once", () => {
    assert.match(system, /So do rest periods shared by several sessions; do not repeat a sentence across sessions/);
    assert.equal(AR_V10_P2.weekPlan.sessions.filter((s) => /Rest about 1–2 minutes between sets/.test(s.prescription)).length, 2);
  });
});

describe("retest safety is unchanged", () => {
  it("no plan allows a max lift, and rep checks keep fixed weights", () => {
    for (const a of [P1, P2, P3]) {
      const l = planLimits(a);
      const plan = retestPlan(l, liftingExperience(a, l), "5K", ["Bench", "Squat", "Deadlift"]);
      assert.ok(["working_set", "rep_check"].includes(plan.lifts));
    }
    const max = { ...AR_V10_P2, retest: { ...AR_V10_P2.retest, protocol: `${AR_V10_P2.retest.protocol} Then work up to a heavy single on the squat.` } };
    assert.deepEqual(validateReport(max, { limits: P2_LIMITS, focus: "strength_push", retest: P2_PLAN }), { ok: false, error: "max_lift_test" });
  });
});

function promptFor(a: AssessmentAnswers) {
  const r = fixtureResponse({ answers: FIXTURE_ANSWERS });
  const { system, user } = buildAthleteReviewInput({
    computed: { ...r.computed, overallPercentile: 0 } as never,
    benchmark: { bodyweightKg: 68, benchKg: 66, squatKg: 88, deadliftKg: 111 },
    scenarios: r.scenarios,
    diagnosis: { ...r.diagnosis, benchmark: P2_BENCHMARK },
    answers: a,
    unitSystem: "lb",
    run: { distance: "10k", seconds: 41 * 60 + 30 },
  });
  return { system, data: JSON.parse(user.replace(/^DATA:\n/, "")) };
}
