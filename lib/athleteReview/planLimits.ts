// Deterministic limits on the eight-week plan, from the athlete's own answers.
// Pure module — no I/O.
//
// The same limits are shown to the model (prompt.ts) and enforced on its
// answer (reportSchema.ts), so the plan can never ask for more days, longer
// sessions, more running or more hard sessions than this athlete's situation
// supports. They are guardrails, not a programme: the model still decides what
// goes in each session within them.

import type { AssessmentAnswers } from "./types";

/** The longest session each "typical session duration" answer allows, in minutes. */
export const SESSION_MINUTES_MAX: Record<AssessmentAnswers["sessionDuration"], number> = {
  u30: 30,
  "30_45": 45,
  "46_60": 60,
  "61_90": 90,
  "90p": 120,
};

export const SESSION_MINUTES_MIN = 10;

/**
 * One easy long run may go to this length, and only for an athlete whose own
 * answers support it: marathon preparation, sessions already over 90 minutes,
 * a high weekly running volume, at least three years of training, consistent
 * weeks, and no injury or recovery limit. It is a ceiling, not their long run:
 * Strendex does not know their current long-run duration.
 */
export const LONG_RUN_MINUTES_MAX = 150;

export type PlanLimits = {
  /** Training days in the plan's week: never more than the athlete has. */
  maxSessions: number;
  /** Longest single session, from their typical session duration. */
  maxMinutes: number;
  /**
   * Longest single easy run. Equal to maxMinutes, except for experienced
   * high-volume marathon athletes (LONG_RUN_MINUTES_MAX), for one run a week.
   */
  maxLongRunMinutes: number;
  /** Run sessions per week: at most one more than they do now (two from zero). */
  maxRunSessions: number;
  /** Sessions marked "hard" per week. */
  maxHardSessions: number;
  /** Whether a run session may be hard (intervals, tempo). */
  allowHardRuns: boolean;
  /** Poor recovery, short or poor sleep, high stress, or recovery is the main constraint. */
  recoveryLimited: boolean;
  /** Time or recovery is the main constraint, or they already train every available day. */
  noAddedSessions: boolean;
  injury: boolean;
  /** Under a year of training, or returning / unable to train consistently. */
  newToTraining: boolean;
  /** No running, or under 10 km a week. */
  lowRunBase: boolean;
};

export function planLimits(a: AssessmentAnswers): PlanLimits {
  const currentSessions = a.strengthSessions + a.enduranceSessions;
  const recoveryLimited =
    a.recovery === "poor" ||
    a.recovery === "below_avg" ||
    a.sleepHours === "u5" ||
    a.sleepHours === "5_6" ||
    a.sleepQuality === "poor" ||
    a.stress === "high" ||
    a.stress === "very_high" ||
    a.mainConstraint === "recovery";
  const injury = a.mainConstraint === "injury";
  const newToTraining =
    a.trainingYears === "u1" || a.consistency === "returning" || a.consistency === "unable";
  const lowRunBase = a.weeklyRunVolume === "none" || a.weeklyRunVolume === "u10";
  const noAddedSessions =
    a.mainConstraint === "time" || recoveryLimited || currentSessions >= a.daysAvailable;
  const longRunEligible =
    a.sessionDuration === "90p" &&
    (a.primaryGoal === "race_prep" || a.primaryGoal === "endurance") &&
    a.targetEvent === "marathon" &&
    (a.weeklyRunVolume === "36_50" || a.weeklyRunVolume === "50p") &&
    (a.trainingYears === "3_5" || a.trainingYears === "6_9" || a.trainingYears === "10p") &&
    (a.consistency === "very" || a.consistency === "mostly") &&
    !injury &&
    !recoveryLimited;

  // Reallocate rather than add when time or recovery is tight; a newcomer may
  // still start with two sessions.
  const maxSessions = noAddedSessions
    ? Math.min(a.daysAvailable, Math.max(currentSessions, 2))
    : a.daysAvailable;

  return {
    maxSessions,
    maxMinutes: SESSION_MINUTES_MAX[a.sessionDuration],
    maxLongRunMinutes: longRunEligible ? LONG_RUN_MINUTES_MAX : SESSION_MINUTES_MAX[a.sessionDuration],
    maxRunSessions: Math.min(maxSessions, Math.max(2, a.enduranceSessions + 1)),
    maxHardSessions: recoveryLimited || injury || newToTraining ? 1 : 2,
    allowHardRuns: !(lowRunBase || newToTraining || injury),
    recoveryLimited,
    noAddedSessions,
    injury,
    newToTraining,
    lowRunBase,
  };
}
