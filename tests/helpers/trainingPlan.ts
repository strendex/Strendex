// Builds a plan-engine input the way production does: the frozen snapshot is
// validated by buildSnapshot, scored with computeScore against a fixed test
// dataset, and diagnosed by the real computeScenarios + diagnose. No network,
// no database. The dataset is simulated.

import { diagnose } from "../../lib/athleteReview/diagnosis";
import { computeScenarios } from "../../lib/athleteReview/scenarios";
import type { AssessmentAnswers } from "../../lib/athleteReview/types";
import type { PlanInput } from "../../lib/blueprint/types";
import { computeScore, type ScoringDataset } from "../../lib/scoring";
import {
  SCORE_VERSION,
  toCanonicalEnduranceSeconds,
  toKilograms,
  type RunDistance,
} from "../../lib/scoring/core";
import { buildSnapshot } from "../../lib/server/payments/questionnaire";

const REF = Array.from({ length: 60 }, (_, i) => Math.max(0, Math.min(100, 40 + ((i % 21) - 10) * 3)));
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
  const parts = time.split(":").map(Number);
  return parts.reduce((a, p) => a * 60 + p, 0);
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

export function athleteInput(spec: AthleteSpec): PlanInput {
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
  const input = {
    bodyweightKg: benchmark.bodyweightKg,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
    enduranceSeconds: benchmark.enduranceSeconds,
  };
  const computed = computeScore(input, PLAN_DATASET);
  const scenarios = computeScenarios({
    input,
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
  return { snapshot: built.snapshot, diagnosis, scenarios };
}

/** The reference athlete: 100 / 140 / 180 kg, 5K 22:30, 36–50 km a week, six days, bench priority. */
export const REFERENCE_ATHLETE: AthleteSpec = {
  unit: "kg",
  bodyweight: 85,
  bench: 100,
  squat: 140,
  deadlift: 180,
  run: { distance: "5k", time: "22:30" },
  answers: { primaryGoal: "strength", priorityLift: "bench", daysAvailable: 6, weeklyRunVolume: "36_50" },
};
