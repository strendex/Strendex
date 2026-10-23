// Deterministic coaching context for the Blueprint prompt. Pure module.
//
// Decisions the model used to make on its own, and made badly:
//   - where running should START for this athlete (the first real report gave
//     an experienced lifter with a 29-minute 5K fifteen minutes of running,
//     padded with walking, because their weekly distance was low);
//   - HOW the week-8 retest can be done within the plan's own limits (a timed
//     run is hard running, which some plans do not allow; the second real
//     report told that lifter to retest by an unknown "original measurement
//     method" — possibly max attempts — and invented a garbled metric name);
//   - how experienced the athlete is, so the plan is not a beginner template.
// All are read from the athlete's answers and plan limits here, so the prompt
// can state them as facts. They guide the writing; the server's limits
// (planLimits.ts) are still what the report is validated against.

import { RUN_DISTANCES } from "@/lib/scoring/core";
import type { PlanLimits } from "./planLimits";
import type { CurrentBenchmark } from "./targets";
import type { AssessmentAnswers } from "./types";

/**
 * - established: already runs regularly — continuous easy runs from week one.
 * - continuous_short: experienced and consistent but running little now — the
 *   reported run shows continuous running, but its date is unknown, so start a
 *   little below it and confirm.
 * - run_walk: new, returning, inconsistent with little running, injured, not
 *   running now, or a reported run slow enough to have included walking.
 */
export type RunningStart = "established" | "continuous_short" | "run_walk";

/** Slower than this over the reported distance, the run likely included walking. */
export const WALK_BREAK_PACE_SEC_PER_KM = 8.5 * 60;

export type RunningContext = {
  startingPoint: RunningStart;
  /** How long the reported run took, in whole minutes; null without a run. */
  benchmarkRunMinutes: number | null;
  /** The questionnaire never asks when the reported run happened. */
  benchmarkDateKnown: false;
};

export function runningContext(
  a: AssessmentAnswers,
  limits: PlanLimits,
  run: { distance: string; seconds: number } | null,
): RunningContext {
  const metres = run ? RUN_DISTANCES[run.distance as keyof typeof RUN_DISTANCES]?.metres : undefined;
  const pace = run && metres ? run.seconds / (metres / 1000) : null;
  const walkPace = pace !== null && pace > WALK_BREAK_PACE_SEC_PER_KM;
  const consistent = a.consistency === "very" || a.consistency === "mostly";

  let startingPoint: RunningStart;
  if (
    limits.injury ||
    limits.newToTraining ||
    a.weeklyRunVolume === "none" ||
    walkPace ||
    (limits.lowRunBase && !consistent)
  ) {
    startingPoint = "run_walk";
  } else if (!limits.lowRunBase && a.enduranceSessions >= 2 && consistent) {
    startingPoint = "established";
  } else {
    startingPoint = "continuous_short";
  }

  return {
    startingPoint,
    benchmarkRunMinutes: run ? Math.round(run.seconds / 60) : null,
    benchmarkDateKnown: false,
  };
}

/**
 * - new: under a year of training, or returning / unable to train consistently.
 * - experienced: three or more years of training, and consistent weeks.
 * - developing: everyone in between.
 */
export type TrainingExperience = "new" | "developing" | "experienced";

export function trainingExperience(a: AssessmentAnswers, limits: PlanLimits): TrainingExperience {
  if (limits.newToTraining) return "new";
  const years = a.trainingYears === "3_5" || a.trainingYears === "6_9" || a.trainingYears === "10p";
  const consistent = a.consistency === "very" || a.consistency === "mostly";
  return years && consistent ? "experienced" : "developing";
}

const LIFTING_BACKGROUNDS: readonly AssessmentAnswers["background"][] = ["strength", "crossfit", "hybrid"];

/**
 * Lifting experience, which can differ from training experience: an
 * experienced runner who lifts once a week is not an experienced lifter.
 * - experienced: experienced in training AND a lifting background or two or
 *   more strength sessions a week.
 * - new: new to training, or no strength sessions and no lifting background.
 * - developing: everyone in between.
 */
export function liftingExperience(a: AssessmentAnswers, limits: PlanLimits): TrainingExperience {
  const training = trainingExperience(a, limits);
  const liftsNow = LIFTING_BACKGROUNDS.includes(a.background) || a.strengthSessions >= 2;
  if (training === "new" || (a.strengthSessions === 0 && !LIFTING_BACKGROUNDS.includes(a.background))) return "new";
  return training === "experienced" && liftsNow ? "experienced" : "developing";
}

/**
 * How the week-8 retest is done. Strendex never learns whether the lifts the
 * athlete entered were one-rep maxes, estimates or something else, so no lift
 * retest repeats "the way it was measured" and none asks for a max attempt:
 * both lift checks repeat one fixed weight from week 1 and compare the reps.
 *
 * - time_trial: a timed run of the reported distance — hard running, so only
 *   when the plan allows hard runs and the athlete entered a run.
 * - effort_check: the same easy route at conversational effort in week 1 and
 *   week 8, timed and rated — no hard effort.
 * - working_set: an experienced lifter with no injury or recovery limit — a
 *   weight they would use for a set of 3–5 with about 2 reps in reserve,
 *   repeated in week 8; reps and reps in reserve recorded.
 * - rep_check: everyone else — a moderate weight for about 8 good reps,
 *   stopping 2–3 short of failure, repeated in week 8. It may use the version
 *   of each lift the plan trains (a goblet squat, a dumbbell press, a
 *   Romanian deadlift): the entered lifts name the movements, they do not
 *   put three barbell lifts into a beginner's session.
 */
export type RetestPlan = {
  run: "time_trial" | "effort_check";
  /** The athlete's reported distance label ("5K"), when they entered a run. */
  runDistance: string | null;
  lifts: "working_set" | "rep_check";
  /** The lifts the athlete entered, by label ("Bench", "Squat", "Deadlift"). */
  liftsTested: string[];
  /**
   * What the retest measures, named by Strendex from the athlete's own inputs.
   * Shown above the model's protocol; the protocol must cover each one.
   */
  measures: string[];
};

export function retestPlan(
  limits: PlanLimits,
  lifting: TrainingExperience,
  runLabel: string | null,
  liftLabels: string[],
): RetestPlan {
  const run = limits.allowHardRuns && runLabel !== null ? "time_trial" : "effort_check";
  const lifts = lifting === "experienced" && !limits.injury && !limits.recoveryLimited ? "working_set" : "rep_check";
  return {
    run,
    runDistance: runLabel,
    lifts,
    liftsTested: liftLabels,
    measures: [
      run === "time_trial" ? `${runLabel} time` : "Easy loop: time and effort",
      ...liftLabels.map((l) =>
        lifts === "working_set" ? `${l}: reps at your week-1 weight` : `${l} or variation: reps at week-1 weight`,
      ),
    ],
  };
}

/** The athlete's retest plan, from their answers and the benchmark they entered — one source for the prompt and the validator. */
export function retestPlanFor(a: AssessmentAnswers, limits: PlanLimits, benchmark: CurrentBenchmark): RetestPlan {
  return retestPlan(limits, liftingExperience(a, limits), benchmark.run?.label ?? null, benchmark.lifts.map((l) => l.label));
}

const PRIORITY_LIFT_LABEL: Record<NonNullable<AssessmentAnswers["priorityLift"]>, string> = {
  bench: "Bench",
  squat: "Squat",
  deadlift: "Deadlift",
  overall: "Overall strength",
};

/**
 * The lift the athlete chose to prioritise, the number they entered for it,
 * and the target they typed — all theirs, as entered. The target is the
 * athlete's goal, never a prediction: nothing here is calculated.
 */
export type StrengthGoal = {
  priorityLift: string;
  entered: string | null;
  athleteTarget: string | null;
};

export function strengthGoal(a: AssessmentAnswers, benchmark: CurrentBenchmark): StrengthGoal | null {
  if (!a.priorityLift) return null;
  const entered = benchmark.lifts.find((l) => l.lift === a.priorityLift);
  return {
    priorityLift: PRIORITY_LIFT_LABEL[a.priorityLift],
    entered: entered ? `${entered.value} ${benchmark.unit}` : null,
    athleteTarget: a.targetLiftValue !== undefined ? `${a.targetLiftValue} ${benchmark.unit}` : null,
  };
}
