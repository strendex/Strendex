// Whether a target the athlete typed makes sense against their own numbers.
// One rule, used when they type it, again by the server before payment, and by
// the plan engine (which ignores a target that fails, so an order sold before
// this rule still gets its plan). Pure module.
//
// It does not cap an ambitious target: that is the engine's job
// (lib/blueprint/trainingPlan.ts goalBlock), which never lets the week-8 goal
// beat the plan's own eight-week projection.

import { parseClock } from "@/lib/blueprint/paces";
import { MAX_LIFT_RATIO, RUN_DISTANCES, VALIDATION_BOUNDS, toKilograms, type RunDistance } from "@/lib/scoring/core";
import { currentBenchmark, type AthleteBenchmark, type LiftId } from "./targets";
import type { AssessmentAnswers } from "./types";

export type GoalBenchmark = Omit<AthleteBenchmark, "scoreVersion"> & { bodyweightKg: number };

export type GoalProblem = { id: "targetTime" | "targetLiftValue"; message: string };

const NOT_A_TIME = "Enter a time like 22:30, or 3:30:00 for longer races.";
const OUT_OF_RANGE = "Check this number. It’s outside the range we accept.";

const LIFT_BOUNDS: Record<LiftId, { min: number; max: number }> = {
  bench: VALIDATION_BOUNDS.benchKg,
  squat: VALIDATION_BOUNDS.squatKg,
  deadlift: VALIDATION_BOUNDS.deadliftKg,
};

const EVENT_DISTANCE: Partial<Record<NonNullable<AssessmentAnswers["targetEvent"]>, RunDistance>> = {
  "5k": "5k",
  "10k": "10k",
  half: "half",
  marathon: "marathon",
};

/** The typed target time with the race it is for; null when there is none or it is not a time. */
export function typedRunTarget(a: Partial<AssessmentAnswers>): { distance: RunDistance; seconds: number } | null {
  const distance = a.targetEvent ? EVENT_DISTANCE[a.targetEvent] : undefined;
  const seconds = a.targetTime ? parseClock(a.targetTime) : null;
  return distance && seconds !== null ? { distance, seconds } : null;
}

/** The typed target weight with its lift; null when there is none. "Overall" names no lift. */
export function typedLiftTarget(a: Partial<AssessmentAnswers>): { lift: LiftId; value: number } | null {
  if (a.targetLiftValue === undefined || !a.priorityLift || a.priorityLift === "overall") return null;
  return { lift: a.priorityLift, value: a.targetLiftValue };
}

/** What is wrong with the typed target, in words for the athlete; null when nothing is. */
export function goalProblem(a: Partial<AssessmentAnswers>, b: GoalBenchmark): GoalProblem | null {
  const now = currentBenchmark(b);

  if (a.targetTime) {
    const fail = (message: string): GoalProblem => ({ id: "targetTime", message });
    const typed = typedRunTarget(a);
    if (!typed) return fail(NOT_A_TIME);
    const range = RUN_DISTANCES[typed.distance];
    if (typed.seconds < range.minSeconds || typed.seconds > range.maxSeconds) return fail(OUT_OF_RANGE);
    if (b.run && now.run && b.run.distance === typed.distance && typed.seconds >= b.run.seconds) {
      const name = /^\d/.test(now.run.label) ? now.run.label : now.run.label.toLowerCase();
      return fail(`Your current ${name} is ${now.run.time}. Enter a faster time, or leave this blank.`);
    }
  }

  const lift = typedLiftTarget(a);
  if (lift) {
    const fail = (message: string): GoalProblem => ({ id: "targetLiftValue", message });
    const current = now.lifts.find((l) => l.lift === lift.lift);
    if (current && lift.value <= current.value) {
      return fail(
        `Your current ${current.label.toLowerCase()} is ${current.value} ${now.unit}. Enter a higher weight, or leave this blank.`,
      );
    }
    const kg = toKilograms(lift.value, b.unitSystem);
    const bounds = LIFT_BOUNDS[lift.lift];
    if (kg < bounds.min || kg > bounds.max || kg / b.bodyweightKg > MAX_LIFT_RATIO[lift.lift]) return fail(OUT_OF_RANGE);
  }
  return null;
}
