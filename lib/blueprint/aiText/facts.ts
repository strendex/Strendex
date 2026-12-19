// Facts about one athlete's plan, and the much smaller part of them the model
// is sent (modelFacts): the goal, the focus, which side leads, and a storyline
// of at most two insights, chosen here in a fixed order of priority. Pure
// module, no I/O.
//
// Nothing here is a weight, distance, pace, time or Hybrid Score: the report
// switches between kg / lb and km / mi, and text stored once cannot follow that
// switch. Nothing here is text the athlete typed, and an injury is never
// mentioned: the model is not told of one, and the report shows its own fixed
// note instead (lib/athleteReview/safetyCopy.ts).
//
// The template fallback (template.ts) is written from the same storyline.

import { planLimits } from "@/lib/athleteReview/planLimits";
import { QUESTIONS, optionLabel } from "@/lib/athleteReview/questions";
import type { AssessmentAnswers, AthleteReviewDiagnosis, ScenarioId } from "@/lib/athleteReview/types";

import { WEEKLY_RUN_MIDPOINT_KM } from "../trainingPlan";
import type { LiftId, RunKind, TrainingPlan } from "../types";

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

export type PlanLimitReason = "time" | "recovery" | "experience";

export type SessionChange = "fewer" | "same" | "more";
export type ScoreLever = "running" | "lifting" | "both";

/**
 * Code-computed readings of the athlete's numbers, in words. They give the
 * model something specific to say without handing it a weight, distance, pace
 * or percentile.
 */
export type AiTextInsights = {
  /**
   * Only when the scenario with the largest modelled score change is not the
   * one the plan follows: what the plan follows, and which side would raise the
   * Hybrid Score most.
   */
  goalVsScore: { planFollows: AiTextFacts["plan"]["chosenBecause"]; biggestScoreLever: ScoreLever } | null;
  /** Sessions a week now (as they reported) against the plan. */
  sessionChange: {
    lifting: { now: number; plan: number; change: SessionChange };
    running: { now: number; plan: number; change: SessionChange };
  };
  structure: "no_consistent_plan" | "has_a_plan";
  /** How far the leading side is ahead. */
  gap: "slightly" | "clearly" | "far" | "balanced";
  experience: string;
};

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
    /** planLimits allowed fewer sessions than the days available. */
    sessionsCapped: boolean;
    /** The kinds of run in weeks 1–7, in words. */
    runKinds: string[];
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
    trainingYears: string;
    background: string;
    programming: string;
    currentLiftSessions: number;
    currentRunSessions: number;
    /** Whether their answers show they are new to a side. Never sent to the model. */
    newTo: { lifting: boolean; running: boolean };
  };
  insights: AiTextInsights;
  /** At most two insights, in priority order: what the template text is written from. */
  storyline: StoryItem[];
  /** Every insight that applies, in the same order: what the model is told about. */
  allInsights: StoryItem[];
  /** Every number in what the model is sent, and the plan's length in weeks: the only numbers the text may contain. */
  citableNumbers: number[];
};

export type Sessions = { now: number; plan: number };

/** One insight the text is built around. */
export type StoryItem =
  | { kind: "safety"; recoveryLimited: boolean; runWalk: boolean }
  | { kind: "session_change"; lifting: Sessions | null; running: Sessions | null }
  | { kind: "score_lever"; planFollows: AiTextFacts["plan"]["chosenBecause"]; lever: ScoreLever }
  | { kind: "running_volume"; vsNow: "less_than_now" | "more_than_now" }
  | { kind: "structure"; now: "no_consistent_plan" }
  /** Only when nothing else was picked: the plan follows a goal on the side that already leads. */
  | { kind: "goal_matches_lead"; side: "lifting" | "running" };

/** The template's storyline only: the model is sent every insight (allInsights). */
export const MAX_STORYLINE = 2;

/** What the model is sent: nothing it could only restate back to the athlete. */
export type ModelFacts = {
  goal: string;
  focus: {
    plan: string;
    chosenBecause: AiTextFacts["plan"]["chosenBecause"];
    builds: AiTextFacts["plan"]["builds"];
    holdsSteady: AiTextFacts["plan"]["holdsSteady"];
    priorityLift: string | null;
    daysAvailable: number;
    liftSessions: number;
    runSessions: number;
    /** Only when time is their main constraint and it cut the sessions. */
    timeLimited?: true;
  };
  scores: { leadingSide: AiTextFacts["scores"]["leadingSide"]; trailingSide: AiTextFacts["scores"]["trailingSide"]; gap: AiTextInsights["gap"] };
  /** Lifting and running sessions a week now, as they reported them. */
  now: { liftSessions: number; runSessions: number };
  /** Every insight that applies (allInsights), in priority order. */
  storyline: StoryItem[];
};

export const LIFT_LABEL: Record<LiftId, string> = { bench: "bench press", squat: "squat", deadlift: "deadlift" };

const RUN_KIND_WORDS: Record<RunKind, string | null> = {
  easy: "easy run",
  easy_strides: "easy run with strides",
  tempo: "tempo run",
  intervals: "interval session",
  long: "long run",
  long_tempo_finish: "long run with a tempo finish",
  run_walk: "run/walk session",
  time_trial: null,
  effort_check: null,
};

const LEVER: Record<ScenarioId, ScoreLever> = { endurance_push: "running", strength_push: "lifting", balanced: "both" };

const EXPERIENCE_WORDS: Record<AssessmentAnswers["trainingYears"], string> = {
  u1: "new to training",
  "1_2": "a year or two of training",
  "3_5": "several years of training",
  "6_9": "many years of training",
  "10p": "over a decade of training",
};

/** Percentile points between the sides: under 10 is slight, over 25 is far. */
export const GAP_SLIGHT_BELOW = 10;
export const GAP_FAR_ABOVE = 25;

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

/** Any change in a weekly session count is worth explaining. */
export function hasSessionChange(s: Sessions): boolean {
  return s.plan !== s.now;
}

/**
 * Every insight that applies, in this order: safety; a change in sessions; the
 * biggest score lever when the plan follows something else; running volume
 * against now; no consistent plan before; and, only when none of those
 * applies, a goal on the side that already leads.
 */
export function allInsightsOf(f: Omit<AiTextFacts, "storyline" | "allInsights" | "citableNumbers">): StoryItem[] {
  const out: StoryItem[] = [];
  const recoveryLimited = f.plan.limitedBy.includes("recovery");
  if (recoveryLimited || f.plan.runWalk) {
    out.push({ kind: "safety", recoveryLimited, runWalk: f.plan.runWalk });
  }
  const { lifting, running } = f.insights.sessionChange;
  const liftChange = hasSessionChange(lifting) ? { now: lifting.now, plan: lifting.plan } : null;
  const runChange = hasSessionChange(running) ? { now: running.now, plan: running.plan } : null;
  if (liftChange || runChange) out.push({ kind: "session_change", lifting: liftChange, running: runChange });
  const g = f.insights.goalVsScore;
  if (g) out.push({ kind: "score_lever", planFollows: g.planFollows, lever: g.biggestScoreLever });
  const start = f.plan.runningAtStart;
  if (start === "less_than_now" || start === "more_than_now") out.push({ kind: "running_volume", vsNow: start });
  if (f.insights.structure === "no_consistent_plan") out.push({ kind: "structure", now: "no_consistent_plan" });
  const leadSide = f.scores.leadingSide === "strength" ? "lifting" : f.scores.leadingSide === "endurance" ? "running" : null;
  if (out.length === 0 && f.plan.chosenBecause === "goal" && leadSide !== null && f.plan.builds === leadSide) {
    out.push({ kind: "goal_matches_lead", side: leadSide });
  }
  return out;
}

/** The first MAX_STORYLINE insights: what the template text is written from. */
export function storylineOf(f: Omit<AiTextFacts, "storyline" | "allInsights" | "citableNumbers">): StoryItem[] {
  return allInsightsOf(f).slice(0, MAX_STORYLINE);
}

export function modelFacts(f: Omit<AiTextFacts, "citableNumbers">): ModelFacts {
  const timeLimited = f.plan.limitedBy.includes("time") && f.plan.sessionsCapped;
  return {
    goal: f.athlete.goal,
    focus: {
      plan: f.plan.focus,
      chosenBecause: f.plan.chosenBecause,
      builds: f.plan.builds,
      holdsSteady: f.plan.holdsSteady,
      priorityLift: f.plan.priorityLift,
      daysAvailable: f.plan.daysAvailable,
      liftSessions: f.plan.liftSessions,
      runSessions: f.plan.runSessions,
      ...(timeLimited ? { timeLimited: true as const } : {}),
    },
    scores: { leadingSide: f.scores.leadingSide, trailingSide: f.scores.trailingSide, gap: f.insights.gap },
    now: { liftSessions: f.athlete.currentLiftSessions, runSessions: f.athlete.currentRunSessions },
    storyline: f.allInsights,
  };
}

/** Every number in what the model is sent, and the plan's length ("eight weeks"). */
export function citableNumbers(f: Omit<AiTextFacts, "citableNumbers">): number[] {
  const out = new Set<number>([f.plan.weeks]);
  numbersIn(modelFacts(f), out);
  return [...out].sort((a, b) => a - b);
}

/** Adds the storyline and the citable numbers: used here and to build test variants. */
export function finishFacts(f: Omit<AiTextFacts, "storyline" | "allInsights" | "citableNumbers">): AiTextFacts {
  const withStory = { ...f, storyline: storylineOf(f), allInsights: allInsightsOf(f) };
  return { ...withStory, citableNumbers: citableNumbers(withStory) };
}

const change = (now: number, plan: number): SessionChange => (plan < now ? "fewer" : plan > now ? "more" : "same");

function gapOf(d: AthleteReviewDiagnosis): AiTextInsights["gap"] {
  if (d.leadingSide === "balanced" || d.trailingSide === null) return "balanced";
  if (d.percentileGap < GAP_SLIGHT_BELOW) return "slightly";
  return d.percentileGap > GAP_FAR_ABOVE ? "far" : "clearly";
}

const KNOWS_LIFTING: readonly AssessmentAnswers["background"][] = ["strength", "crossfit", "hybrid"];
const KNOWS_RUNNING: readonly AssessmentAnswers["background"][] = ["running", "team", "hybrid"];

/**
 * New to a side: no background in it, and either under a year of training or
 * doing none of it now. Coming back from a break is not being new. A low
 * percentile says nothing about this.
 */
export function newToSides(a: AssessmentAnswers): AiTextFacts["athlete"]["newTo"] {
  const firstYear = a.trainingYears === "u1";
  const returning = a.background === "returning" || a.consistency === "returning";
  const none = (doesNone: boolean) => doesNone && !returning;
  return {
    lifting: !KNOWS_LIFTING.includes(a.background) && (firstYear || none(a.strengthSessions === 0)),
    running:
      !KNOWS_RUNNING.includes(a.background) &&
      (firstYear || none(a.enduranceSessions === 0 && a.weeklyRunVolume === "none")),
  };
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
    sessionsCapped: plan.flags.cappedByLimits,
    runKinds: [],
  };
  for (const w of plan.weeks.slice(0, 7)) {
    for (const d of w.days) {
      const word = d.run ? RUN_KIND_WORDS[d.run.kind] : null;
      if (word && !factsPlan.runKinds.includes(word)) factsPlan.runKinds.push(word);
    }
  }

  const athlete: AiTextFacts["athlete"] = {
    goal: label("primaryGoal", answers.primaryGoal),
    secondaryGoal: answers.secondaryGoal ? label("secondaryGoal", answers.secondaryGoal) : null,
    trainingYears: label("trainingYears", answers.trainingYears),
    background: label("background", answers.background),
    programming: label("programming", answers.programming),
    currentLiftSessions: answers.strengthSessions,
    currentRunSessions: answers.enduranceSessions,
    newTo: newToSides(answers),
  };

  const largest = diagnosis.largestModelled;
  const insights: AiTextInsights = {
    goalVsScore:
      largest !== null && largest !== diagnosis.bestFit?.id
        ? { planFollows: factsPlan.chosenBecause, biggestScoreLever: LEVER[largest] }
        : null,
    sessionChange: {
      lifting: { now: answers.strengthSessions, plan: factsPlan.liftSessions, change: change(answers.strengthSessions, factsPlan.liftSessions) },
      running: { now: answers.enduranceSessions, plan: factsPlan.runSessions, change: change(answers.enduranceSessions, factsPlan.runSessions) },
    },
    structure: answers.programming === "no_plan" ? "no_consistent_plan" : "has_a_plan",
    gap: gapOf(diagnosis),
    experience: EXPERIENCE_WORDS[answers.trainingYears],
  };

  return finishFacts({
    plan: factsPlan,
    scores: {
      leadingSide: diagnosis.leadingSide,
      trailingSide: diagnosis.trailingSide,
      strengthPercentile: diagnosis.strengthPercentile,
      endurancePercentile: diagnosis.endurancePercentile,
    },
    athlete,
    insights,
  });
}
