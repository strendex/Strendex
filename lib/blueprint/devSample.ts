// Sample athletes for the Blueprint plan engine: tests, the sample printer
// (scripts/printBlueprintSamples.ts) and the locked design preview route
// (app/blueprint-preview). Server-side only — it uses the questionnaire
// validator — and never part of a customer's report.
//
// Each athlete is built the way production builds one: the frozen snapshot is
// validated by buildSnapshot, scored with computeScore against a fixed dataset,
// and diagnosed by the real computeScenarios + diagnose. The dataset is
// simulated and the athletes are fictional.

import { diagnose } from "@/lib/athleteReview/diagnosis";
import { computeScenarios } from "@/lib/athleteReview/scenarios";
import type { AssessmentAnswers, AthleteReviewComputed } from "@/lib/athleteReview/types";
import { computeScore, type ScoringDataset } from "@/lib/scoring";
import { SCORE_VERSION, toCanonicalEnduranceSeconds, toKilograms, type RunDistance } from "@/lib/scoring/core";
import { buildSnapshot } from "@/lib/server/payments/questionnaire";

import { BLUEPRINT_V2_FORMAT, type BlueprintAiText, type BlueprintV2Result } from "./reportTypes";
import { buildTrainingPlan } from "./trainingPlan";
import type { PlanInput } from "./types";

const REF = Array.from({ length: 60 }, (_, i) => Math.max(0, Math.min(100, 40 + ((i % 21) - 10) * 3)));
/** A fixed, simulated reference population. */
export const PLAN_DATASET: ScoringDataset = { strengthScores: REF, enduranceScores: REF };
const DATASET_ID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

/** The reference athlete's answers: experienced, consistent, no recovery or injury limit. */
export const BASE_ANSWERS: AssessmentAnswers = {
  ageRange: "25_34",
  trainingYears: "3_5",
  background: "hybrid",
  strengthSessions: 3,
  enduranceSessions: 3,
  weeklyRunVolume: "36_50",
  sessionDuration: "61_90",
  programming: "structured",
  consistency: "very",
  primaryGoal: "strength",
  timeline: "8_12w",
  priorityLift: "bench",
  daysAvailable: 6,
  sleepHours: "7_8",
  sleepQuality: "good",
  stress: "low",
  recovery: "good",
  mainConstraint: "programming",
};

export type AthleteSpec = {
  unit: "kg" | "lb";
  /** In the athlete's unit, like every lift below. */
  bodyweight: number;
  bench?: number | null;
  squat?: number | null;
  deadlift?: number | null;
  run?: { distance: RunDistance; time: string } | null;
  answers?: Partial<AssessmentAnswers>;
};

function seconds(time: string): number {
  return time.split(":").map(Number).reduce((a, p) => a * 60 + p, 0);
}

/** Answers made consistent with the goal, the way the questionnaire shows them. */
export function answersFor(overrides: Partial<AssessmentAnswers> = {}): AssessmentAnswers {
  const a: Record<string, unknown> = { ...BASE_ANSWERS, ...overrides };
  if (a.primaryGoal !== "strength") {
    delete a.priorityLift;
    delete a.targetLiftValue;
  }
  const endurance = a.primaryGoal === "endurance" || a.primaryGoal === "race_prep";
  if (!endurance) {
    delete a.targetEvent;
    delete a.targetTime;
  } else if (!a.targetEvent) {
    a.targetEvent = "general";
  }
  if (a.primaryGoal !== "raise_score") delete a.targetHybridScore;
  if (a.mainConstraint !== "injury") delete a.injuryNote;
  for (const k of Object.keys(a)) if (a[k] === undefined) delete a[k];
  return a as AssessmentAnswers;
}

/** The engine's input and the canonical score for one athlete. */
export function buildAthlete(spec: AthleteSpec): { input: PlanInput; computed: AthleteReviewComputed } {
  const kg = (v: number | null | undefined) => (v === null || v === undefined ? null : toKilograms(v, spec.unit));
  const run = spec.run ? { distance: spec.run.distance, seconds: seconds(spec.run.time) } : null;
  const built = buildSnapshot(
    {
      bodyweight_kg: toKilograms(spec.bodyweight, spec.unit),
      bench_kg: kg(spec.bench),
      squat_kg: kg(spec.squat),
      deadlift_kg: kg(spec.deadlift),
      endurance_seconds: run ? toCanonicalEnduranceSeconds(run.seconds, run.distance) : null,
      run_distance: run?.distance ?? null,
      run_seconds: run?.seconds ?? null,
      unit_system: spec.unit,
      dataset_version_id: DATASET_ID,
      score_version: SCORE_VERSION,
    },
    answersFor(spec.answers),
  );
  if (!built.ok) throw new Error(`${built.code}: ${built.message}`);
  const { benchmark, answers } = built.snapshot;
  const scoring = {
    bodyweightKg: benchmark.bodyweightKg,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
    enduranceSeconds: benchmark.enduranceSeconds,
  };
  const computed = computeScore(scoring, PLAN_DATASET);
  const scenarios = computeScenarios({
    input: scoring,
    dataset: PLAN_DATASET,
    current: computed,
    primaryGoal: answers.primaryGoal,
    priorityLift: answers.priorityLift,
  });
  const diagnosis = diagnose(computed, scenarios, {
    unitSystem: benchmark.unitSystem,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
    run: benchmark.run,
  });
  return {
    input: { snapshot: built.snapshot, diagnosis, scenarios },
    computed: {
      hq: computed.hq,
      tier: computed.tier,
      archetype: computed.archetype,
      strengthIndex: computed.strengthIndex,
      enduranceIndex: computed.enduranceIndex,
      strengthPercentile: computed.strengthPercentile,
      endurancePercentile: computed.endurancePercentile,
    },
  };
}

export function athleteInput(spec: AthleteSpec): PlanInput {
  return buildAthlete(spec).input;
}

/** The reference athlete: 100 / 140 / 180 kg, 5K 22:30, 36–50 km a week, six days, bench priority. */
export const REFERENCE_ATHLETE: AthleteSpec = {
  unit: "kg",
  bodyweight: 85,
  bench: 100,
  squat: 140,
  deadlift: 180,
  run: { distance: "5k", time: "22:30" },
  answers: { primaryGoal: "strength", priorityLift: "bench", daysAvailable: 6, weeklyRunVolume: "36_50", sleepQuality: "fair" },
};

export const SAMPLE_IDS = ["a", "b", "c", "d", "e", "f"] as const;
export type SampleId = (typeof SAMPLE_IDS)[number];

export const SAMPLE_ATHLETES: Record<SampleId, { title: string; spec: AthleteSpec }> = {
  a: {
    title: "Reference athlete (kg, 5K 22:30, 36–50 km, 6 days, bench priority, strength goal)",
    spec: REFERENCE_ATHLETE,
  },
  b: {
    title: "lb lifter (bench 225 / squat 315 / deadlift 405 lb, 5K 26:00, 10–20 km, 4 days, squat priority)",
    spec: {
      unit: "lb",
      bodyweight: 200,
      bench: 225,
      squat: 315,
      deadlift: 405,
      run: { distance: "5k", time: "26:00" },
      answers: {
        primaryGoal: "strength", priorityLift: "squat", daysAvailable: 4, weeklyRunVolume: "10_20",
        strengthSessions: 4, enduranceSessions: 2, background: "strength",
      },
    },
  },
  c: {
    title: "Endurance runner (10K 48:00, lifts 60/90/110 kg, 50+ km, 6 days, endurance goal)",
    spec: {
      unit: "kg",
      bodyweight: 70,
      bench: 60,
      squat: 90,
      deadlift: 110,
      run: { distance: "10k", time: "48:00" },
      answers: {
        primaryGoal: "endurance", targetEvent: "10k", daysAvailable: 6, weeklyRunVolume: "50p",
        strengthSessions: 2, enduranceSessions: 5, background: "running",
      },
    },
  },
  d: {
    title: "Balanced athlete (5 days, endurance trailing, 21–35 km)",
    spec: {
      unit: "kg",
      bodyweight: 80,
      bench: 90,
      squat: 120,
      deadlift: 150,
      run: { distance: "5k", time: "26:00" },
      answers: {
        primaryGoal: "balance", daysAvailable: 5, weeklyRunVolume: "21_35",
        strengthSessions: 2, enduranceSessions: 3, sessionDuration: "46_60",
      },
    },
  },
  e: {
    title: "Beginner with an injury note, no running background, 3 days",
    spec: {
      unit: "kg",
      bodyweight: 75,
      bench: 50,
      squat: 70,
      deadlift: 80,
      run: { distance: "5k", time: "34:00" },
      answers: {
        primaryGoal: "athleticism", trainingYears: "u1", background: "general", consistency: "inconsistent",
        programming: "no_plan", strengthSessions: 1, enduranceSessions: 0, weeklyRunVolume: "none",
        sessionDuration: "30_45", daysAvailable: 3, mainConstraint: "injury",
        injuryNote: "Left knee aches on stairs after long walks.", sleepHours: "6_7", sleepQuality: "inconsistent",
      },
    },
  },
  f: {
    title: "1-day athlete",
    spec: {
      unit: "kg",
      bodyweight: 82,
      bench: 85,
      squat: 110,
      deadlift: 140,
      run: { distance: "5k", time: "25:00" },
      answers: {
        primaryGoal: "raise_score", daysAvailable: 1, weeklyRunVolume: "10_20",
        strengthSessions: 1, enduranceSessions: 1, sessionDuration: "46_60",
      },
    },
  },
};

/**
 * Placeholder AI text for the design preview, taken from the approved mockup.
 * Phase C replaces it with model output; it never reaches a customer.
 */
export const PLACEHOLDER_AI_TEXT: BlueprintAiText = {
  summaryLead: "A strong lifter who runs well.",
  summary: "Running is where your score has the most room.",
  why: "Placeholder for the AI-written explanation (Phase C). It will say why the week is shaped this way for this athlete: their goal, how much they train now, and what the plan holds steady.",
};

/** A complete v2 report for one sample athlete, as the design preview renders it. */
export function sampleResult(id: SampleId): BlueprintV2Result {
  const { input, computed } = buildAthlete(SAMPLE_ATHLETES[id].spec);
  const a = input.snapshot.answers;
  return {
    format: BLUEPRINT_V2_FORMAT,
    plan: buildTrainingPlan(input),
    aiText: PLACEHOLDER_AI_TEXT,
    computed,
    diagnosis: input.diagnosis,
    scenarios: input.scenarios,
    recoveryAnswers: { sleepHours: a.sleepHours, sleepQuality: a.sleepQuality, stress: a.stress, recovery: a.recovery },
    meta: {
      model: "preview",
      promptVersion: "preview",
      datasetVersionId: input.snapshot.benchmark.datasetVersionId,
      scoreVersion: input.snapshot.benchmark.scoreVersion,
    },
  };
}
