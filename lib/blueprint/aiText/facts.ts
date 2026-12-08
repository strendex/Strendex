// What the model is told about one athlete's plan: the facts it writes its
// three short texts from. Pure module, no I/O.
//
// It holds no weight, distance, pace, time or Hybrid Score: the report switches
// between kg / lb and km / mi, and text stored once cannot follow that switch.
// It holds no free text the athlete typed: an injury is a yes / no, never the
// athlete's note, and "what's holding you back" is never read.
//
// The template fallback (template.ts) is written from these same facts.

import { planLimits } from "@/lib/athleteReview/planLimits";
import { QUESTIONS, optionLabel } from "@/lib/athleteReview/questions";
import type { AssessmentAnswers, AthleteReviewDiagnosis } from "@/lib/athleteReview/types";

import { WEEKLY_RUN_MIDPOINT_KM } from "../trainingPlan";
import type { LiftId, TrainingPlan } from "../types";

/** How the plan's weekly running compares with what the athlete says they run now. */
export type RunningVsNow =
  | "less_than_now"
  | "about_the_same"
  | "more_than_now"
  /** They reported no running. */
  | "new_to_running"
  /** The plan has no running. */
  | "no_running"
  /** The runs are set by time only, so there is no distance to compare. */
  | "set_by_time";

export type PlanLimitReason = "injury" | "time" | "recovery" | "experience";

export type AiTextFacts = {
  plan: {
    focus: string;
    chosenBecause: "goal" | "lower_side" | "close_profile" | "only_option" | "no_scenario";
    priorityLift: string | null;
    builds: "lifting" | "running" | "both";
    holdsSteady: "running" | "lifting" | "nothing";
    daysAvailable: number;
    sessionsPerWeek: number;
    liftSessions: number;
    runSessions: number;
    /** Sessions that combine lifting and running on one day. */
    combinedSessions: number;
    restDays: number;
    weeks: number;
    phaseCount: number;
    phases: string[];
    runningAtStart: RunningVsNow;
    runningAtPeak: RunningVsNow;
    runWalk: boolean;
    hardRunsAllowed: boolean;
    liftsNotEntered: string[];
    limitedBy: PlanLimitReason[];
  };
  scores: {
    leadingSide: AthleteReviewDiagnosis["leadingSide"];
    trailingSide: AthleteReviewDiagnosis["trailingSide"];
    /** Context only: the model is told not to write them, and the validator refuses them. */
    strengthPercentile: number;
    endurancePercentile: number;
  };
  athlete: {
    goal: string;
    secondaryGoal: string | null;
    timeline: string;
    trainingYears: string;
    background: string;
    programming: string;
    currentLiftSessions: number;
    currentRunSessions: number;
    mainConstraint: string;
    injury: boolean;
  };
  /** Every number in `plan` and `athlete`: the only numbers the text may contain. */
  citableNumbers: number[];
};

export const LIFT_LABEL: Record<LiftId, string> = { bench: "bench press", squat: "squat", deadlift: "deadlift" };

/** Within 15% either way counts as about the same. */
const SAME_BAND = 0.15;

function label(id: keyof AssessmentAnswers, value: unknown): string {
  const q = QUESTIONS.find((x) => x.id === id);
  return q ? optionLabel(q, value, "kg") : String(value);
}

function relation(km: number | null, reportedKm: number): RunningVsNow {
  if (km === null) return "set_by_time";
  const ratio = km / reportedKm;
  if (ratio < 1 - SAME_BAND) return "less_than_now";
  if (ratio > 1 + SAME_BAND) return "more_than_now";
  return "about_the_same";
}

function numbersIn(value: unknown, out: Set<number>) {
  if (typeof value === "number") out.add(value);
  else if (typeof value === "string") for (const m of value.matchAll(/\d+(?:\.\d+)?/g)) out.add(Number(m[0]));
  else if (Array.isArray(value)) for (const v of value) numbersIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) numbersIn(v, out);
}

/** Every number in the plan and athlete facts: the scores' percentiles are not among them. */
export function citableNumbers(plan: AiTextFacts["plan"], athlete: AiTextFacts["athlete"]): number[] {
  const out = new Set<number>();
  numbersIn(plan, out);
  numbersIn(athlete, out);
  return [...out].sort((a, b) => a - b);
}

export function aiTextFacts(plan: TrainingPlan, diagnosis: AthleteReviewDiagnosis, answers: AssessmentAnswers): AiTextFacts {
  const limits = planLimits(answers);
  const template = plan.template.id;

  // Weeks 1–7: week 8 is the lighter test week.
  const weeklyKm = plan.weeks.slice(0, 7).map((w) => w.totals.runDistance?.exactKm ?? null);
  const startKm = weeklyKm[0] ?? null;
  const known = weeklyKm.filter((k): k is number => k !== null);
  const peakKm = known.length > 0 ? Math.max(...known) : null;
  const reportedKm = WEEKLY_RUN_MIDPOINT_KM[answers.weeklyRunVolume];
  const runningVs = (km: number | null): RunningVsNow =>
    plan.flags.noRun ? "no_running" : reportedKm === 0 ? "new_to_running" : relation(km, reportedKm);

  const phases: string[] = [];
  for (const w of plan.weeks) {
    const line = `${w.phase.range}: ${w.phase.name}`;
    if (!phases.includes(line)) phases.push(line);
  }

  const limitedBy: PlanLimitReason[] = [];
  if (limits.injury) limitedBy.push("injury");
  if (answers.mainConstraint === "time") limitedBy.push("time");
  if (limits.recoveryLimited) limitedBy.push("recovery");
  if (limits.newToTraining) limitedBy.push("experience");

  const factsPlan: AiTextFacts["plan"] = {
    focus: plan.template.label,
    chosenBecause: plan.template.selectedFor ?? "no_scenario",
    // "overall" names no single lift.
    priorityLift:
      plan.template.priorityLift && plan.template.priorityLift !== "overall" ? LIFT_LABEL[plan.template.priorityLift] : null,
    builds: template === "strength_focus" ? "lifting" : template === "endurance_focus" ? "running" : "both",
    holdsSteady: template === "strength_focus" ? "running" : template === "endurance_focus" ? "lifting" : "nothing",
    daysAvailable: plan.schedule.daysAvailable,
    sessionsPerWeek: plan.schedule.sessionsPerWeek,
    liftSessions: plan.schedule.liftSessions,
    runSessions: plan.schedule.runSessions,
    combinedSessions: plan.schedule.order.filter((c) => c === "C").length,
    restDays: plan.schedule.restDays,
    weeks: plan.weeks.length,
    phaseCount: phases.length,
    phases,
    runningAtStart: runningVs(startKm),
    runningAtPeak: runningVs(peakKm),
    runWalk: plan.flags.runWalk,
    hardRunsAllowed: plan.flags.hardRunsAllowed,
    liftsNotEntered: plan.flags.missingLifts.map((l) => LIFT_LABEL[l]),
    limitedBy,
  };

  const athlete: AiTextFacts["athlete"] = {
    goal: label("primaryGoal", answers.primaryGoal),
    secondaryGoal: answers.secondaryGoal ? label("secondaryGoal", answers.secondaryGoal) : null,
    timeline: label("timeline", answers.timeline),
    trainingYears: label("trainingYears", answers.trainingYears),
    background: label("background", answers.background),
    programming: label("programming", answers.programming),
    currentLiftSessions: answers.strengthSessions,
    currentRunSessions: answers.enduranceSessions,
    mainConstraint: label("mainConstraint", answers.mainConstraint),
    injury: limits.injury,
  };


  return {
    plan: factsPlan,
    scores: {
      leadingSide: diagnosis.leadingSide,
      trailingSide: diagnosis.trailingSide,
      strengthPercentile: diagnosis.strengthPercentile,
      endurancePercentile: diagnosis.endurancePercentile,
    },
    athlete,
    citableNumbers: citableNumbers(factsPlan, athlete),
  };
}
