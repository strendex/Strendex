// Regression tests for the Group 2 review findings (H1–H6, M1–M3, L1–L2):
// mislabelled running, invented score claims, plans that contradict the
// recommended focus, length budgets and truncation, failure codes, phase
// limits, the long-run allowance and athlete-profile constraints.
// No OpenAI call is made.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { describesHardRunning, describesRunning, findScoreClaim } from "../lib/athleteReview/planChecks";
import { LONG_RUN_MINUTES_MAX, planLimits } from "../lib/athleteReview/planLimits";
import { buildAthleteReviewInput } from "../lib/athleteReview/prompt";
import {
  FIELD_BUDGETS,
  REPORT_ERROR_CODES,
  REPORT_JSON_SCHEMA,
  validateReport,
  type ReportErrorCode,
} from "../lib/athleteReview/reportSchema";
import type { AssessmentAnswers, AthleteReviewReport, PlanSession } from "../lib/athleteReview/types";
import { FIXTURE_ANSWERS, FIXTURE_REPORT, fixtureResponse } from "./fixtures/blueprint";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const S = (over: Partial<PlanSession> = {}): PlanSession => ({
  type: "strength",
  intensity: "moderate",
  title: "Strength",
  durationMinutes: 40,
  prescription: "Squat 3 × 5, stop with 2 reps in reserve.",
  purpose: "Holds strength.",
  ...over,
});
const withSessions = (sessions: PlanSession[]): AthleteReviewReport => ({
  ...FIXTURE_REPORT,
  weekPlan: { ...FIXTURE_REPORT.weekPlan, sessions },
});
const answers = (over: Partial<AssessmentAnswers>): AssessmentAnswers => ({ ...FIXTURE_ANSWERS, ...over });
function expectCode(r: ReturnType<typeof validateReport>, code: ReportErrorCode) {
  assert.equal(r.ok, false, `expected ${code}`);
  if (!r.ok) assert.equal(r.error, code);
}

// The fixture athlete: 5 days, 60 min, at most 2 runs, low running base → no hard runs.
const FIXTURE_LIMITS = planLimits(FIXTURE_ANSWERS);
// An experienced runner with room for hard work.
const RUNNER = planLimits(
  answers({ background: "running", trainingYears: "6_9", strengthSessions: 1, enduranceSessions: 4, weeklyRunVolume: "36_50", daysAvailable: 6, mainConstraint: "unsure", sessionDuration: "61_90" }),
);

describe("H1 — running hidden in other session types still counts", () => {
  it("hard 400 m repeats labelled 'conditioning' are hard running", () => {
    expectCode(
      validateReport(withSessions([S({ type: "conditioning", intensity: "hard", title: "Track intervals", prescription: "6 × 400 m fast running, 90 s walk between." })]), { limits: FIXTURE_LIMITS }),
      "hard_run_not_allowed",
    );
  });

  it("intervals labelled 'moderate' are still hard running", () => {
    expectCode(
      validateReport(withSessions([S({ type: "run", intensity: "moderate", title: "Intervals", prescription: "8 × 400 m hard, 60 s rest." })]), { limits: FIXTURE_LIMITS }),
      "hard_run_not_allowed",
    );
    // …and count against the hard-session limit for an athlete who may run hard.
    const twoHard = planLimits(answers({ background: "running", weeklyRunVolume: "36_50", enduranceSessions: 4, recovery: "poor" }));
    expectCode(
      validateReport(
        withSessions([
          S({ type: "run", intensity: "moderate", title: "Tempo", prescription: "Tempo: 20 min steady running." }),
          S({ intensity: "hard", title: "Heavy lower" }),
        ]),
        { limits: twoHard },
      ),
      "too_many_hard",
    );
  });

  it("a third run disguised as 'hybrid' breaks the two-run cap", () => {
    const runs = [1, 2].map((i) => S({ type: "run", intensity: "easy", title: `Run ${i}`, prescription: "30 min easy." }));
    expectCode(
      validateReport(withSessions([...runs, S({ type: "hybrid", intensity: "easy", title: "Run and core", prescription: "30 min easy run, then core work." })]), { limits: FIXTURE_LIMITS }),
      "too_many_runs",
    );
  });

  it("negative instructions and supporting references are not running", () => {
    for (const t of [
      "Avoid running this week; ride 30 min easy instead.",
      "Do not run. Bike 40 min easy.",
      "Swap your easy run for a 30 min row.",
      "Squat 3 × 5 — supports your running.",
      "Walking lunge 3 × 10 each leg.",
    ]) {
      assert.equal(describesRunning(t), false, t);
    }
    const ok = withSessions([
      S({ type: "run", intensity: "easy", title: "Easy run", prescription: "30 min easy." }),
      S({ type: "run", intensity: "easy", title: "Long run", prescription: "40 min easy." }),
      S({ type: "conditioning", intensity: "moderate", title: "Bike", prescription: "Avoid running today; bike 30 min steady." }),
    ]);
    assert.equal(validateReport(ok, { limits: FIXTURE_LIMITS }).ok, true);
  });

  it("relaxed short strides are running but not hard; hard work in its own sentence is still hard", () => {
    assert.equal(describesRunning("Then 6 × 20 s relaxed, quick strides with a full walk back."), true);
    assert.equal(describesHardRunning("Then 6 × 20 s relaxed, quick strides with a full walk back."), false);
    assert.equal(describesHardRunning("8 × 400 m hard, 60 s rest. Run on a track."), true);
    assert.equal(describesHardRunning("Run 10 min easy. Row 5 × 3 min hard."), false, "hard rowing is not hard running");
    assert.equal(describesHardRunning("Easy run 30 min, nothing hard."), false);
  });

  it("an experienced runner may still have a properly labelled hard run", () => {
    const plan = withSessions([
      S({ type: "run", intensity: "hard", title: "Intervals", prescription: "10 min easy, 5 × 3 min comfortably hard, 2 min jog between, 10 min easy." }),
      S({ type: "run", intensity: "easy", title: "Easy run", prescription: "40 min easy." }),
    ]);
    assert.equal(validateReport(plan, { limits: RUNNER }).ok, true);
  });
});

describe("H2 — score numbers are Strendex's alone", () => {
  const claims: [string, AthleteReviewReport][] = [
    ["headline gain", { ...FIXTURE_REPORT, headline: "Follow this and gain about +12 points in 8 weeks." }],
    ["insight score", { ...FIXTURE_REPORT, insight: "Your Hybrid Score could reach 80 if you follow this." }],
    ["percentile in evidence", { ...FIXTURE_REPORT, strengths: [{ ...FIXTURE_REPORT.strengths[0], evidence: "Strength in the 80th percentile." }] }],
    ["percentile points in a limiter", { ...FIXTURE_REPORT, limiters: [{ ...FIXTURE_REPORT.limiters[0], detail: "Your run trails by 37.7 percentile points." }] }],
    ["score target in a phase", { ...FIXTURE_REPORT, phases: FIXTURE_REPORT.phases.map((p, i) => (i === 2 ? { ...p, guidance: "Retest and push your score to 67." } : p)) }],
    ["tier distance in success signal", { ...FIXTURE_REPORT, retest: { ...FIXTURE_REPORT.retest, successSignal: "You will be 13 points away from ELITE." } }],
  ];
  for (const [name, report] of claims) {
    it(`rejects a fabricated claim: ${name}`, () => expectCode(validateReport(report), "score_claim"));
  }

  it("keeps ordinary training numbers", () => {
    for (const t of ["3 × 5 at 2 reps in reserve", "Weeks 3–6: add 5 min.", "45 minutes, 4 sets of 8.", "+2 reps per set", "Retest in week 8.", "5K: 28:00", "your 405 lb deadlift", "Your Hybrid Score after 8 weeks of work"]) {
      assert.equal(findScoreClaim(t), null, t);
    }
    assert.equal(validateReport(FIXTURE_REPORT).ok, true, "the fixture cites run and lift numbers, never score numbers");
  });

  it("the prompt forbids score numbers and says why", () => {
    const r = fixtureResponse();
    const { system } = buildAthleteReviewInput({
      computed: { ...r.computed, hq: r.computed.hq } as never,
      benchmark: { bodyweightKg: 82, benchKg: 100, squatKg: 140, deadliftKg: 180 },
      scenarios: r.scenarios,
      diagnosis: r.diagnosis,
      answers: FIXTURE_ANSWERS,
      unitSystem: "lb",
    });
    assert.match(system, /Never write a Hybrid Score, a score change, a percentile or a points distance as a number/);
  });
});

describe("H3 — the week puts the recommended focus into practice", () => {
  const runs = [S({ type: "run", intensity: "easy", title: "Easy run", prescription: "30 min easy." })];
  const lifts = [S({ title: "Lower" }), S({ title: "Upper" })];

  it("an endurance focus needs endurance work", () => {
    expectCode(validateReport(withSessions(lifts), { focus: "endurance_push" }), "direction_mismatch");
    assert.equal(validateReport(withSessions([...lifts, ...runs]), { focus: "endurance_push" }).ok, true);
  });

  it("a strength focus needs strength work", () => {
    expectCode(validateReport(withSessions(runs), { focus: "strength_push" }), "direction_mismatch");
    assert.equal(validateReport(withSessions([...runs, ...lifts]), { focus: "strength_push" }).ok, true);
  });

  it("a balanced focus needs both, in different sessions", () => {
    expectCode(validateReport(withSessions(lifts), { focus: "balanced" }), "direction_mismatch");
    expectCode(validateReport(withSessions(runs), { focus: "balanced" }), "direction_mismatch");
    assert.equal(validateReport(withSessions([...lifts, ...runs]), { focus: "balanced" }).ok, true);
    // A single session can only be balanced if it is hybrid.
    assert.equal(validateReport(withSessions([S({ type: "hybrid", title: "Circuit" })]), { focus: "balanced" }).ok, true);
  });

  it("an injured athlete's endurance work may be non-running conditioning", () => {
    const injured = planLimits(answers({ mainConstraint: "injury" }));
    const plan = withSessions([
      S({ title: "Upper" }),
      S({ type: "conditioning", intensity: "easy", title: "Easy bike", prescription: "Avoid running for now; bike 30 min at easy, conversational effort." }),
    ]);
    assert.equal(validateReport(plan, { limits: injured, focus: "endurance_push" }).ok, true);
  });

  it("the focus is labelled as a scoring rule, not a safety assessment", () => {
    const system = read("../lib/athleteReview/prompt.ts");
    assert.match(system, /The scenario choice is a scoring rule — goal first, then the gap between the sides — not an assessment of what is safe or feasible/);
  });
});

describe("H4 — concise, never cut mid-instruction, within the token cap", () => {
  it("an over-long prescription is rejected, never shortened", () => {
    const long = "Back squat 4 × 5, stop with 2 reps in reserve. " + "Romanian deadlift 3 × 8, controlled. ".repeat(12);
    expectCode(validateReport(withSessions([S({ prescription: long })])), "prescription_too_long");
  });

  it("over-long prose loses whole trailing sentences, never half a word", () => {
    const sentence = "Your strength base is solid and needs holding. ";
    const insight = sentence.repeat(14).trim();
    const r = validateReport({ ...FIXTURE_REPORT, insight });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.ok(r.report.insight.length <= FIELD_BUDGETS.insight.max);
      assert.ok(r.report.insight.endsWith("holding."), "ends on a full sentence");
      assert.doesNotMatch(r.report.insight, /…/);
    }
  });

  it("over-long prose with no sentence break is rejected", () => {
    expectCode(validateReport({ ...FIXTURE_REPORT, insight: "word ".repeat(200).trim() }), "text_too_long");
  });

  it("every word budget fits its hard ceiling, and the prompt states each one", () => {
    const system = read("../lib/athleteReview/prompt.ts");
    for (const [key, b] of Object.entries(FIELD_BUDGETS)) {
      assert.ok(b.words * 6 <= b.max, `${key}: ${b.words} words fit in ${b.max} characters`);
    }
    assert.match(system, /WORD BUDGETS/);
    assert.match(system, /BUDGET_FIELDS\.map\(\(\[label, key\]\) => `- \$\{label\}: up to \$\{FIELD_BUDGETS\[key\]\.words\} words`\)/);
  });

  it("the largest valid report fits the 4,500-token cap", () => {
    // Every list at its maximum: 3 strengths, 3 limiters, 7 direction items,
    // 7 sessions, 3 phases, 3 guardrails. Retest metrics are server-owned (ar-v8).
    const B = FIELD_BUDGETS;
    const chars =
      B.headline.max + B.insight.max + 6 * (B.itemTitle.max + B.itemDetail.max + B.evidence.max) +
      B.emphasis.max + B.why.max + 7 * B.listItem.max +
      7 * (B.sessionTitle.max + B.prescription.max + B.purpose.max) + B.arrangement.max +
      3 * (B.phaseFocus.max + B.phaseGuidance.max) + 3 * B.guardrail.max +
      B.protocol.max + B.successSignal.max + B.nextDecision.max + B.confidenceNote.max;
    const tokens = Math.ceil(chars / 4) + 700; // ~4 chars a token, plus JSON structure
    assert.ok(tokens <= 4500, `${tokens} tokens at every ceiling`);
    assert.match(read("../lib/athleteReview/modelSettings.ts"), /export const REPORT_MAX_TOKENS = 4500;/);
  });

  it("the model is not asked for the disclaimer; the server adds it", () => {
    assert.equal("disclaimer" in REPORT_JSON_SCHEMA.properties, false);
    const r = validateReport({ ...FIXTURE_REPORT, disclaimer: undefined });
    assert.equal(r.ok, true);
    if (r.ok) assert.match(r.report.disclaimer, /not medical advice/);
  });
});

describe("H5 — plain effort words pass; invented numbers do not", () => {
  it("'zone 2' as a description of easy effort is accepted", () => {
    const plan = withSessions([S({ type: "run", intensity: "easy", title: "Easy run", prescription: "40 min at zone 2 — easy, conversational effort." })]);
    assert.equal(validateReport(plan).ok, true);
  });

  it("heart-rate numbers, paces and equipment weights are still rejected", () => {
    expectCode(validateReport(withSessions([S({ type: "run", intensity: "easy", prescription: "40 min under 150 bpm." })])), "invented_precision");
    expectCode(validateReport(withSessions([S({ type: "run", intensity: "easy", prescription: "40 min at 6:00/km." })])), "invented_precision");
    expectCode(validateReport(withSessions([S({ prescription: "Goblet squat 3 × 10 with a 24 kg kettlebell." })])), "session_load");
  });

  it("the prompt explains the rules instead of leaving the model to guess", () => {
    const system = read("../lib/athleteReview/prompt.ts");
    assert.match(system, /never name an equipment weight either \(no "24 kg kettlebell"/);
    assert.match(system, /if you say "zone 2", describe it as easy, conversational effort/);
  });
});

describe("H6 — every rejection has a fixed, content-free code", () => {
  it("each failure returns one of the published codes", () => {
    const failures: unknown[] = [
      null,
      { ...FIXTURE_REPORT, strengths: [] },
      { ...FIXTURE_REPORT, phases: [] },
      withSessions([S({ durationMinutes: 500 })]),
      { ...FIXTURE_REPORT, headline: "Your Hybrid Score could reach 90." },
      { ...FIXTURE_REPORT, insight: "Your endurance index is low." },
    ];
    for (const f of failures) {
      const r = validateReport(f);
      assert.equal(r.ok, false);
      if (!r.ok) assert.ok((REPORT_ERROR_CODES as readonly string[]).includes(r.error), r.error);
    }
    for (const code of REPORT_ERROR_CODES) assert.match(code, /^[a-z_]+$/);
  });

  it("the route logs the code under an allow-listed field, and nothing the model wrote", () => {
    const route = read("../app/api/athlete-review/route.ts");
    assert.match(route, /logError\("openai output unusable", \{ route: ROUTE, code: "report_invalid", reason: reportResult\.error \}\);/);
    assert.match(read("../lib/server/logging.ts"), /"reason",/);
    // The athlete still gets the same safe message.
    assert.match(route, /return NextResponse\.json\(\{ error: AI_UNAVAILABLE_MESSAGE \}, \{ status: 502 \}\);/);
  });
});

describe("M1 — phases stay inside the athlete's limits", () => {
  it("the prompt binds every phase to the same limits and the same week", () => {
    const system = read("../lib/athleteReview/prompt.ts");
    assert.match(system, /Every phase stays inside the same DATA\.planLimits and the same weekPlan: never add a training day or a session/);
    assert.match(system, /With recoveryLimited, injury or newToTraining, take smaller steps or hold longer\. With lowRunBase, grow easy running time steadily in those small steps, and never add intensity\./);
  });
});

describe("M2 — a longer easy run only where the answers support it", () => {
  const marathoner = answers({
    background: "running", primaryGoal: "race_prep", targetEvent: "marathon", sessionDuration: "90p",
    weeklyRunVolume: "50p", trainingYears: "6_9", consistency: "very", enduranceSessions: 5, strengthSessions: 1,
    daysAvailable: 6, mainConstraint: "unsure",
  });

  it("an experienced high-volume marathoner may have one easy run up to 150 minutes", () => {
    const l = planLimits(marathoner);
    assert.equal(l.maxMinutes, 120);
    assert.equal(l.maxLongRunMinutes, LONG_RUN_MINUTES_MAX);
    const plan = withSessions([
      S({ type: "run", intensity: "easy", title: "Long run", durationMinutes: 140, prescription: "140 min at easy, conversational effort." }),
      S({ type: "run", intensity: "easy", title: "Easy run", durationMinutes: 60, prescription: "60 min easy." }),
      S({ title: "Strength" }),
    ]);
    assert.equal(validateReport(plan, { limits: l }).ok, true);
  });

  it("only one long session, and only an easy run", () => {
    const l = planLimits(marathoner);
    const longRun = S({ type: "run", intensity: "easy", title: "Long run", durationMinutes: 140, prescription: "140 min easy." });
    expectCode(validateReport(withSessions([longRun, { ...longRun, title: "Second long run" }]), { limits: l }), "long_run");
    expectCode(validateReport(withSessions([{ ...longRun, intensity: "moderate" }]), { limits: l }), "long_run");
    expectCode(validateReport(withSessions([{ ...longRun, prescription: "140 min with 3 × 20 min at marathon effort, hard." }]), { limits: l }), "long_run");
    expectCode(validateReport(withSessions([S({ durationMinutes: 140 })]), { limits: l }), "long_run");
  });

  it("everyone else keeps their usual ceiling", () => {
    for (const over of [
      { targetEvent: "half" as const },
      { weeklyRunVolume: "21_35" as const },
      { trainingYears: "1_2" as const },
      { mainConstraint: "injury" as const },
      { sleepHours: "5_6" as const },
      { consistency: "inconsistent" as const },
      { sessionDuration: "61_90" as const },
    ]) {
      const l = planLimits({ ...marathoner, ...over });
      assert.equal(l.maxLongRunMinutes, l.maxMinutes, JSON.stringify(over));
    }
  });
});

describe("athlete profiles", () => {
  it("beginner: under a year, no running, short sessions, three days", () => {
    const l = planLimits(answers({ trainingYears: "u1", weeklyRunVolume: "none", strengthSessions: 0, enduranceSessions: 0, sessionDuration: "u30", daysAvailable: 3, mainConstraint: "programming", consistency: "returning" }));
    assert.equal(l.maxMinutes, 30);
    assert.equal(l.maxRunSessions, 2);
    assert.equal(l.maxHardSessions, 1);
    assert.equal(l.allowHardRuns, false);
    expectCode(validateReport(withSessions([S({ durationMinutes: 45 })]), { limits: l }), "session_duration");
    expectCode(validateReport(withSessions([S({ type: "run", intensity: "hard", durationMinutes: 25, prescription: "Intervals." })]), { limits: l }), "hard_run_not_allowed");
  });

  it("experienced runner: hard running allowed within two hard sessions", () => {
    assert.equal(RUNNER.allowHardRuns, true);
    assert.equal(RUNNER.maxHardSessions, 2);
    assert.equal(RUNNER.maxRunSessions, 5);
    const three = [1, 2, 3].map((i) => S({ type: "run", intensity: "hard", title: `Hard ${i}`, prescription: "Tempo running." }));
    expectCode(validateReport(withSessions(three), { limits: RUNNER }), "too_many_hard");
  });

  it("strength athlete with a low running base: no hard runs, at most one extra run", () => {
    assert.equal(FIXTURE_LIMITS.allowHardRuns, false);
    assert.equal(FIXTURE_LIMITS.maxRunSessions, 2);
    assert.equal(validateReport(FIXTURE_REPORT, { limits: FIXTURE_LIMITS, focus: "endurance_push" }).ok, true);
  });

  it("poor recovery: one hard session and no added days", () => {
    const l = planLimits(answers({ recovery: "poor", sleepQuality: "poor", strengthSessions: 2, enduranceSessions: 1, daysAvailable: 6, mainConstraint: "unsure" }));
    assert.equal(l.recoveryLimited, true);
    assert.equal(l.maxHardSessions, 1);
    assert.equal(l.maxSessions, 3, "reallocates the three sessions they already do");
  });

  it("injured athlete: no hard running, one hard session, conditioning counts as endurance", () => {
    const l = planLimits(answers({ mainConstraint: "injury", weeklyRunVolume: "36_50", enduranceSessions: 3, background: "running" }));
    assert.equal(l.allowHardRuns, false);
    assert.equal(l.maxHardSessions, 1);
  });
});

describe("clarity (M3, L1, L2) and boundaries", () => {
  it("the prompt no longer recommends 'realistic' for hypothetical scenarios", () => {
    assert.doesNotMatch(read("../lib/athleteReview/prompt.ts"), /"realistic"/);
  });

  it("no new public route was added", () => {
    const routes = readdirSync(new URL("../app/api/", import.meta.url)).sort();
    assert.deepEqual(routes, ["athlete-review", "blueprint", "cron", "rank", "score", "stripe", "submit"]);
  });
});
