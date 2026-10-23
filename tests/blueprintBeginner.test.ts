// Group 2 beginner coaching corrections, from the real ar-v8 report for harness
// profile p3 (a fictional beginner: under a year of training, inconsistent,
// 5–6 hours of poor sleep, high stress, recovery as the main constraint).
// That report passed validation but:
//   - gave this beginner squat, bench and deadlift at "2 x 3–5 each" — the
//     experienced-lifter maintenance example from the ar-v8 prompt;
//   - never said how to choose a starting weight or what "reps in reserve" means;
//   - progressed the run/walk from 2/2 to 3/1 but told the athlete to retest
//     with the "same … run/walk pattern", so week 1 and week 8 were not
//     comparable;
//   - wrote the protocol in slash shorthand ("Weeks 1/8", "time/effort").
// P3_REAL_* below are copied verbatim from that output.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { liftingExperience, retestPlan, retestPlanFor, trainingExperience } from "../lib/athleteReview/coachingContext";
import { planLimits } from "../lib/athleteReview/planLimits";
import { buildAthleteReviewInput } from "../lib/athleteReview/prompt";
import { FIELD_BUDGETS, validateReport } from "../lib/athleteReview/reportSchema";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import { FIXTURE_ANSWERS, fixtureResponse } from "./fixtures/blueprint";

/** Harness profile p3, as entered. */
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

const base = (over: Partial<AssessmentAnswers>): AssessmentAnswers => ({ ...FIXTURE_ANSWERS, ...over });

/** Verbatim from the real p3 report. */
const P3_REAL_STRENGTH =
  "Squat, Bench and Deadlift: 2 x 3–5 each, leaving 2–3 reps in reserve. Rest about 2 minutes between sets. Keep loads steady unless effort needs reducing. In weeks 1 and 8, the rep checks replace each lift’s first set.";
const P3_REAL_PROTOCOL =
  "Weeks 1/8: same measured loop and conversational run/walk pattern; record time/effort (1–10). Separately, Bench, Squat, Deadlift: week 1, choose moderate weights for about 8 clean reps, 2–3 reps in reserve; record weights/reps. Week 8: same warm-up/weights, record reps with 2 in reserve. Checks replace first sets.";

/** The p3 report with the beginner corrections applied — hand-written, not model output. */
const P3_CORRECTED = {
  headline: "Build easy running while learning a short, repeatable strength routine.",
  insight: "Your endurance side trails strength within an early, unsettled training history. Under a year of inconsistent training makes this a starting profile, not a ceiling.",
  strengths: [{ title: "Both sides have a foothold", detail: "You already lift and run once a week each.", evidence: "One strength session and one endurance session weekly." }],
  limiters: [
    { title: "Recovery is already stretched", detail: "Long work days, poor sleep and high stress leave little room for more training.", evidence: "5–6 hours of poor sleep; high stress." },
    { title: "Not knowing what to do", detail: "Arriving at the gym without a plan makes training hard to repeat.", evidence: "You never know what to do when you get to the gym." },
  ],
  trainingDirection: {
    emphasis: "Consistency first, easy running second",
    why: "Endurance is the lower side, but with poor sleep and high stress the first aim is completing two manageable sessions every week. This much running builds the habit and your tolerance; it is not expected to change your 5K much this block.",
    prioritize: ["Lengthen the running parts of the run/walk session in small steps."],
    maintain: ["A squat, a press and a hinge once a week, at weights that leave 2–3 good reps in the tank."],
    reduce: ["Extra sets and faster running: leave spare time unused."],
  },
  weekPlan: {
    sessions: [
      {
        type: "strength",
        intensity: "moderate",
        title: "Full-body strength",
        durationMinutes: 35,
        prescription:
          "Goblet squat, dumbbell bench press and dumbbell Romanian deadlift: 2 x 8 each. Start light: the right weight leaves 2–3 good reps in the tank. When both sets reach 10 reps that way, use the next weight up next time. Rest about 90 seconds.",
        purpose: "Learn three movements you can repeat every week.",
      },
      {
        type: "run",
        intensity: "easy",
        title: "Run and walk",
        durationMinutes: 25,
        prescription: "Walk 5 minutes, then 5 rounds of 2 minutes easy running and 2 minutes walking.",
        purpose: "Build comfortable, repeatable running.",
      },
    ],
    arrangement:
      "Keep at least one rest day between the sessions. Warm up with one light set of each exercise. Reps in reserve means stopping when you could still do 2–3 more good reps. If a day is lost, skip it rather than doubling up.",
  },
  phases: [
    { focus: "Settle and record", guidance: "Repeat both sessions unchanged. Record the run check and your lift weights and reps in week 1." },
    { focus: "Lengthen running", guidance: "In week 3, change the rounds to 2½ minutes running and 1½ walking; hold through week 4. In week 5, use 3 and 1; hold through week 6." },
    { focus: "Consolidate and check", guidance: "Hold week 6 in week 7. In week 8, repeat the week-1 checks exactly; keep the rest of each session light." },
  ],
  recoveryGuardrails: ["After a bad night or a draining work stretch, keep the current run/walk pattern and do one set per exercise."],
  retest: {
    protocol:
      "Run check: in week 1, during the run session, cover a measured loop using the week-1 rounds of 2 minutes easy running and 2 minutes walking. Record your time and effort from 1 to 10. In week 8, repeat exactly that: the same loop and the same 2-and-2 rounds, even though training has moved on. Lift check, on the strength day: in week 1, note the weight and clean reps of your first goblet squat, dumbbell bench press and Romanian deadlift set. In week 8, repeat the same weights.",
    successSignal: "More clean reps at the same weights, or the same loop in less time at similar effort, is progress. The same is holding. Checks do not change the Hybrid Score.",
    nextDecision: "If both checks held and the weeks felt manageable, continue; if recovery slipped, repeat this block.",
  },
  confidenceNote: "This Blueprint rests on self-reported performances and answers; your run's date is unknown.",
};

describe("lifting experience is read separately from training experience", () => {
  it("distinguishes experienced lifters, experienced runners, intermediates, beginners and limited athletes", () => {
    const lift = (a: AssessmentAnswers) => liftingExperience(a, planLimits(a));
    // Experienced strength athlete (harness p1).
    assert.equal(lift(base({ trainingYears: "10p", background: "strength", strengthSessions: 3, consistency: "very" })), "experienced");
    // Experienced runner who lifts once a week (harness p2): trained for years, not an experienced lifter.
    const runner = base({ trainingYears: "6_9", background: "running", strengthSessions: 1, enduranceSessions: 5, consistency: "very" });
    assert.equal(trainingExperience(runner, planLimits(runner)), "experienced");
    assert.equal(lift(runner), "developing");
    // An experienced runner who does not lift at all.
    assert.equal(lift({ ...runner, strengthSessions: 0 }), "new");
    // Balanced intermediate.
    assert.equal(lift(base({ trainingYears: "1_2", background: "hybrid", strengthSessions: 2, consistency: "mostly" })), "developing");
    // Beginner (harness p3).
    assert.equal(lift(P3), "new");
  });

  it("only an experienced lifter without injury or recovery limits gets the heavier working-set check", () => {
    const p1 = base({ trainingYears: "10p", background: "strength", strengthSessions: 3, consistency: "very" });
    const mode = (a: AssessmentAnswers) => retestPlanFor(a, planLimits(a), fixtureResponse().diagnosis.benchmark).lifts;
    assert.equal(mode(p1), "working_set");
    assert.equal(mode({ ...p1, mainConstraint: "injury" }), "rep_check");
    assert.equal(mode({ ...p1, sleepQuality: "poor" }), "rep_check");
    assert.equal(mode(base({ trainingYears: "6_9", background: "running", strengthSessions: 1, consistency: "very" })), "rep_check");
    assert.equal(mode(P3), "rep_check");
  });

  it("DATA carries both readings", () => {
    const data = promptFor(P3).data;
    assert.equal(data.experience, "new");
    assert.equal(data.liftingExperience, "new");
    assert.equal(data.retestPlan.lifts, "rep_check");
  });
});

describe("beginner strength work: movements, not three barbell lifts", () => {
  const { system } = promptFor(P3);
  const bullet = (start: string) => system.split("\n").find((l) => l.startsWith(start)) ?? "";

  it("the heavy 3–5 maintenance example belongs to experienced lifters only", () => {
    const heavy = system.split("\n").filter((l) => /3–5 with 1–3 reps in reserve/.test(l));
    assert.equal(heavy.length, 1);
    assert.ok(heavy[0].startsWith('- Lifting "experienced"'), heavy[0].slice(0, 40));
    // The old ar-v8 rule that applied it to everyone is gone.
    assert.doesNotMatch(system, /When strength is held \(endurance_push\), say exactly what holding it takes: each main lift they entered/);
  });

  it("new and developing lifters get movements, moderate reps, a starting weight and a progression rule", () => {
    const b = bullet('- Lifting "new" or "developing"');
    assert.match(b, /the lifts they entered name the movements to train, not barbell lifts they must do/);
    assert.match(b, /a squat, a press and a hinge/);
    assert.match(b, /goblet squat or box squat, a dumbbell bench press or incline push-up, a dumbbell Romanian deadlift or kettlebell deadlift/);
    assert.match(b, /Sets of 6–10 \(often 2–3 sets of 8\), not low-rep heavy sets/);
    assert.match(b, /how to pick a starting weight/);
    assert.match(b, /one simple progression rule/);
    assert.match(b, /including an experienced runner new to structured lifting/);
  });

  it("reps in reserve is explained in plain words, and sessions must fit their minutes", () => {
    assert.match(system, /Say what reps in reserve means in plain words once, in weekPlan\.arrangement/);
    assert.match(system, /Check that each strength session fits its durationMinutes: a short warm-up, then roughly 2–3 minutes per working set including rest/);
  });

  it("a rep check accepts the movement versions the plan trains", () => {
    assert.equal(validateReport(P3_CORRECTED, P3_CONTEXT).ok, true, JSON.stringify(validateReport(P3_CORRECTED, P3_CONTEXT)));
    const pushUps = withProtocol(
      "Run check: cover the same loop in the week-1 run/walk rounds in weeks 1 and 8; record time and effort from 1 to 10. Lift check: the same goblet squat weight, incline push-ups at the same height, and the same kettlebell deadlift weight; record clean reps.",
    );
    assert.equal(validateReport(pushUps, P3_CONTEXT).ok, true);
  });

  it("an experienced lifter's working-set check still names the lifts themselves", () => {
    const p1 = base({ trainingYears: "10p", background: "strength", strengthSessions: 3, consistency: "very", daysAvailable: 4 });
    const l = planLimits(p1);
    const plan = retestPlan(l, liftingExperience(p1, l), "5K", LIFTS);
    assert.equal(plan.lifts, "working_set");
    const pushUps = withProtocol("Time the same easy loop in weeks 1 and 8. Repeat the same squat and deadlift weights and incline push-ups; record reps.");
    assert.deepEqual(validateReport(pushUps, { limits: l, focus: "endurance_push", retest: plan }), { ok: false, error: "retest_coverage" });
  });

  it("the retest still has to cover every movement, in any version", () => {
    const noHinge = withProtocol("Run check: the same loop in the week-1 rounds in weeks 1 and 8. Lift check: the same goblet squat and dumbbell bench press weights; record clean reps.");
    assert.deepEqual(validateReport(noHinge, P3_CONTEXT), { ok: false, error: "retest_coverage" });
  });

  it("the measure labels say a variation counts, for rep checks only", () => {
    assert.deepEqual(P3_PLAN.measures, [
      "Easy loop: time and effort",
      "Bench or variation: reps at week-1 weight",
      "Squat or variation: reps at week-1 weight",
      "Deadlift or variation: reps at week-1 weight",
    ]);
    for (const m of P3_PLAN.measures) assert.ok(m.length <= 45, m);
    // Recovery limits keep the rep check even for an experienced lifter…
    assert.equal(retestPlan(P3_LIMITS, "experienced", "5K", LIFTS).lifts, "rep_check");
    // …and the working-set labels name the lifts themselves.
    const open = { ...P3_LIMITS, recoveryLimited: false };
    assert.ok(retestPlan(open, "experienced", "5K", LIFTS).measures.every((m) => !m.includes("variation")));
  });

  it("the corrected beginner session fits its 35 minutes", () => {
    const s = P3_CORRECTED.weekPlan.sessions[0];
    const sets = [...s.prescription.matchAll(/\b(\d+)\s*x\s*\d+/g)].reduce((n, m) => n + Number(m[1]), 0) * 3; // "2 x 8 each" of three exercises
    const minutes = 5 + sets * 2.5; // warm-up, then about 2.5 minutes per working set with rest
    assert.ok(minutes <= s.durationMinutes, `${minutes} min of work in a ${s.durationMinutes}-minute session`);
    // The real report's session was three barbell lifts at 3–5 reps.
    assert.match(P3_REAL_STRENGTH, /2 x 3–5 each/);
    assert.doesNotMatch(s.prescription, /3–5/);
  });
});

describe("week 1 and week 8 run the same check", () => {
  const { system } = promptFor(P3);

  it("the run check repeats the week-1 format and intervals, whatever training has progressed to", () => {
    assert.match(system, /In week 8, repeat it in the same format and intervals as week 1, even if training now uses longer running intervals/);
    assert.match(system, /Training progresses; the check never changes/);
    assert.match(system, /Phases describe training; the retest's baseline format never changes with them/);
  });

  it("the lift check repeats the same exercise, weight and warm-up", () => {
    assert.match(system, /in week 8, use the same exercise, weight and warm-up and record the clean reps/);
  });

  it("the protocol is written in full sentences, with no shorthand", () => {
    assert.match(system, /in full sentences a beginner can follow \(no slashes or shorthand\)/);
    assert.match(P3_REAL_PROTOCOL, /Weeks 1\/8/);
  });

  it("the protocol budget leaves room to describe the baseline", () => {
    assert.ok(P3_CORRECTED.retest.protocol.length <= FIELD_BUDGETS.protocol.max, `${P3_CORRECTED.retest.protocol.length} characters`);
    assert.equal(FIELD_BUDGETS.protocol.words, 70);
  });
});

describe("honest expectations for a modest workload", () => {
  const { system } = promptFor(P3);

  it("consistency and tolerance first, with no promise of a large change", () => {
    assert.match(system, /the block's first aim is completing the sessions week after week and tolerating them well/);
    assert.match(system, /Say briefly why the starting workload is modest, and never suggest that this much running or lifting is likely to bring a large change/);
  });

  it("does not add work to look more valuable", () => {
    assert.match(system, /Available time is a ceiling, not a target/);
    assert.equal(P3_LIMITS.maxSessions, 2);
    assert.equal(P3_LIMITS.allowHardRuns, false);
  });

  it("injury and limitation guidance stays specific", () => {
    assert.match(system, /With an injury or limitation \(DATA\.planLimits\.injury\): choose versions that avoid what they describe/);
    assert.match(system, /test only movements that are comfortable, and defer to a healthcare professional/);
  });
});

function withProtocol(protocol: string) {
  return { ...P3_CORRECTED, retest: { ...P3_CORRECTED.retest, protocol } };
}

function promptFor(a: AssessmentAnswers) {
  const r = fixtureResponse({ answers: FIXTURE_ANSWERS });
  const { system, user } = buildAthleteReviewInput({
    computed: { ...r.computed, overallPercentile: 0 } as never,
    benchmark: { bodyweightKg: 74, benchKg: 50, squatKg: 70, deadliftKg: 90 },
    scenarios: r.scenarios,
    diagnosis: r.diagnosis,
    answers: a,
    unitSystem: "kg",
    run: { distance: "5k", seconds: 33 * 60 },
  });
  return { system, data: JSON.parse(user.replace(/^DATA:\n/, "")) };
}
