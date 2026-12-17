// Single source of truth for the Athlete Review assessment.
// Consumed by the wizard renderer (client) and validateAnswers (server).
// Pure module — no I/O.

import type { AssessmentAnswers, GoalOption, UnitSystem } from "./types";
import { CONFIRMATIONS } from "./confirmations";
import { LIMITER_NOTICES } from "./safetyCopy";
import { weeklyRunVolumeOptions, type DistanceUnit } from "./runVolume";

/** The questionnaire's steps, in order. */
export const STEPS = [1, 2, 3, 4] as const;
export type StepNumber = (typeof STEPS)[number];

export type QuestionKind = "options" | "count" | "number" | "shorttext";

export type QuestionOption = {
  value: string;
  label: string;
  labelImperial?: string; // shown instead of label when the athlete uses lb/mi
};

/** Kilometre labels for the weekly running buckets, miles as the imperial label. */
const WEEKLY_RUN_OPTIONS: QuestionOption[] = weeklyRunVolumeOptions("km").map((km, i) => ({
  value: km.value,
  label: km.label,
  labelImperial: weeklyRunVolumeOptions("mi")[i].label,
}));

export type QuestionDef = {
  id: keyof AssessmentAnswers;
  step: StepNumber;
  kind: QuestionKind;
  label: string;
  helper?: string;
  required: boolean; // required when visible
  options?: QuestionOption[];
  /** Said under the question when that option is chosen. */
  notices?: Readonly<Record<string, string>>;
  min?: number; // count / number kinds
  max?: number;
  maxLength?: number; // shorttext kind
  placeholder?: string;
  showIf?: (answers: Partial<AssessmentAnswers>) => boolean;
  // For questions whose choices depend on earlier answers (secondary goal).
  excludeValue?: (answers: Partial<AssessmentAnswers>) => string | null;
  /** Shows a km / mi switch that changes the option labels, never the stored value. */
  distanceUnitToggle?: true;
  /** Short option labels: two columns on phones too, to cut scrolling. */
  compact?: true;
};

export const GOAL_OPTIONS: QuestionOption[] = [
  { value: "raise_score", label: "Raise my Hybrid Score" },
  { value: "balance", label: "Become more balanced" },
  { value: "strength", label: "Improve strength" },
  { value: "endurance", label: "Improve endurance" },
  { value: "race_prep", label: "Prepare for a race or event" },
  { value: "muscle_endurance", label: "Build muscle while maintaining endurance" },
  { value: "fat_loss", label: "Lose body fat while preserving performance" },
  { value: "athleticism", label: "Improve general athleticism" },
];

const isEnduranceGoal = (a: Partial<AssessmentAnswers>) =>
  a.primaryGoal === "endurance" || a.primaryGoal === "race_prep";

/** Only a race with a set distance has a target time that can be checked. */
const hasTimedRace = (a: Partial<AssessmentAnswers>) =>
  isEnduranceGoal(a) &&
  (a.targetEvent === "5k" || a.targetEvent === "10k" || a.targetEvent === "half" || a.targetEvent === "marathon");

/** "Overall strength" names no lift, so there is no one weight to aim for. */
const hasOnePriorityLift = (a: Partial<AssessmentAnswers>) =>
  a.primaryGoal === "strength" && a.priorityLift !== undefined && a.priorityLift !== "overall";

export const QUESTIONS: QuestionDef[] = [
  // ---- Step 1 · Athlete context ----
  {
    id: "ageRange",
    compact: true,
    step: 1,
    kind: "options",
    label: "How old are you?",
    helper: "You must be 16 or older to use Strendex.",
    required: true,
    options: [
      { value: "u16", label: "Under 16" },
      // The stored value is older than the label: it always meant "under 18".
      { value: "u18", label: "16–17" },
      { value: "18_24", label: "18–24" },
      { value: "25_34", label: "25–34" },
      { value: "35_44", label: "35–44" },
      { value: "45_54", label: "45–54" },
      { value: "55p", label: "55+" },
    ],
  },
  {
    id: "trainingYears",
    compact: true,
    step: 1,
    kind: "options",
    label: "How long have you trained consistently?",
    required: true,
    options: [
      { value: "u1", label: "Under 1 year" },
      { value: "1_2", label: "1–2 years" },
      { value: "3_5", label: "3–5 years" },
      { value: "6_9", label: "6–9 years" },
      { value: "10p", label: "10+ years" },
    ],
  },
  {
    id: "background",
    step: 1,
    kind: "options",
    label: "What's your training background?",
    required: true,
    options: [
      { value: "strength", label: "Strength training" },
      { value: "running", label: "Running" },
      { value: "hybrid", label: "Hybrid training" },
      { value: "crossfit", label: "CrossFit or functional fitness" },
      { value: "team", label: "Team sports" },
      { value: "general", label: "General fitness" },
      { value: "returning", label: "Returning after a break" },
      { value: "other", label: "Other" },
    ],
  },

  // ---- Step 2 · Current training ----
  {
    id: "strengthSessions",
    step: 2,
    kind: "count",
    label: "How many strength sessions do you do per week?",
    helper: "Lifting or resistance sessions in a typical week",
    required: true,
    min: 0,
    max: 7,
  },
  {
    id: "enduranceSessions",
    step: 2,
    kind: "count",
    label: "How many endurance sessions do you do per week?",
    helper: "Runs, rides, rows or conditioning sessions",
    required: true,
    min: 0,
    max: 7,
  },
  {
    id: "weeklyRunVolume",
    step: 2,
    kind: "options",
    label: "How far do you run per week, on average?",
    required: true,
    options: WEEKLY_RUN_OPTIONS,
    distanceUnitToggle: true,
  },
  {
    id: "sessionDuration",
    compact: true,
    step: 2,
    kind: "options",
    label: "How long is a typical session?",
    required: true,
    options: [
      { value: "u30", label: "Under 30 min" },
      { value: "30_45", label: "30–45 min" },
      { value: "46_60", label: "46–60 min" },
      { value: "61_90", label: "61–90 min" },
      { value: "90p", label: "Over 90 min" },
    ],
  },
  {
    id: "programming",
    step: 2,
    kind: "options",
    label: "How is your training set up right now?",
    required: true,
    options: [
      { value: "structured", label: "Following a structured program" },
      { value: "self_planned", label: "Self-programmed with a clear plan" },
      { value: "coached", label: "Coached" },
      { value: "no_plan", label: "Training without a consistent plan" },
      { value: "rebuilding", label: "Returning or rebuilding" },
    ],
  },
  {
    id: "consistency",
    compact: true,
    step: 2,
    kind: "options",
    label: "How consistent have you been over the last 8 weeks?",
    required: true,
    options: [
      { value: "very", label: "Very consistent" },
      { value: "mostly", label: "Mostly consistent" },
      { value: "inconsistent", label: "Inconsistent" },
      { value: "returning", label: "Recently returning" },
      { value: "unable", label: "Unable to train consistently" },
    ],
  },

  // ---- Step 3 · Goals ----
  {
    id: "primaryGoal",
    step: 3,
    kind: "options",
    label: "What's your main goal?",
    required: true,
    options: GOAL_OPTIONS,
  },
  {
    id: "secondaryGoal",
    step: 3,
    kind: "options",
    label: "What's your second goal?",
    helper: "Optional",
    required: false,
    options: GOAL_OPTIONS,
    excludeValue: (a) => a.primaryGoal ?? null,
  },
  {
    id: "priorityLift",
    compact: true,
    step: 3,
    kind: "options",
    label: "Which lift matters most to you?",
    required: true,
    options: [
      { value: "bench", label: "Bench" },
      { value: "squat", label: "Squat" },
      { value: "deadlift", label: "Deadlift" },
      { value: "overall", label: "Overall strength" },
    ],
    showIf: (a) => a.primaryGoal === "strength",
  },
  {
    id: "targetLiftValue",
    step: 3,
    kind: "number",
    label: "What weight are you aiming to lift?",
    helper: "Optional · in your calculator unit",
    required: false,
    min: 20,
    max: 1000,
    placeholder: "e.g. 225",
    showIf: hasOnePriorityLift,
  },
  {
    id: "targetEvent",
    step: 3,
    kind: "options",
    label: "What distance or event are you training for?",
    required: true,
    options: [
      { value: "5k", label: "5K" },
      { value: "10k", label: "10K" },
      { value: "half", label: "Half marathon" },
      { value: "marathon", label: "Marathon" },
      { value: "hyrox", label: "Hyrox or similar hybrid event" },
      { value: "general", label: "General endurance" },
    ],
    showIf: isEnduranceGoal,
  },
  {
    id: "targetTime",
    step: 3,
    kind: "shorttext",
    label: "What's your target time?",
    helper: "Optional · e.g. 22:30, or 3:30:00 for longer races",
    required: false,
    maxLength: 12,
    placeholder: "22:30",
    showIf: hasTimedRace,
  },

  // ---- Step 4 · Recovery and constraints ----
  {
    id: "daysAvailable",
    step: 4,
    kind: "count",
    label: "How many days can you train per week?",
    required: true,
    min: 1,
    max: 7,
  },
  {
    id: "sleepHours",
    compact: true,
    step: 4,
    kind: "options",
    label: "How much do you sleep a night?",
    required: true,
    options: [
      { value: "u5", label: "Under 5 hours" },
      { value: "5_6", label: "5–6 hours" },
      { value: "6_7", label: "6–7 hours" },
      { value: "7_8", label: "7–8 hours" },
      { value: "8_9", label: "8–9 hours" },
      { value: "9p", label: "9+ hours" },
    ],
  },
  {
    id: "sleepQuality",
    compact: true,
    step: 4,
    kind: "options",
    label: "How's your sleep quality?",
    required: true,
    options: [
      { value: "poor", label: "Poor" },
      { value: "inconsistent", label: "Inconsistent" },
      { value: "fair", label: "Fair" },
      { value: "good", label: "Good" },
      { value: "excellent", label: "Excellent" },
    ],
  },
  {
    id: "stress",
    compact: true,
    step: 4,
    kind: "options",
    label: "What's your stress level right now?",
    required: true,
    options: [
      { value: "very_low", label: "Very low" },
      { value: "low", label: "Low" },
      { value: "moderate", label: "Moderate" },
      { value: "high", label: "High" },
      { value: "very_high", label: "Very high" },
    ],
  },
  {
    id: "recovery",
    compact: true,
    step: 4,
    kind: "options",
    label: "How's your recovery right now?",
    required: true,
    options: [
      { value: "poor", label: "Poor" },
      { value: "below_avg", label: "Below average" },
      { value: "average", label: "Average" },
      { value: "good", label: "Good" },
      { value: "excellent", label: "Excellent" },
    ],
  },
  {
    id: "mainConstraint",
    step: 4,
    kind: "options",
    label: "What limits your training most?",
    required: true,
    options: [
      { value: "time", label: "Time" },
      { value: "recovery", label: "Recovery" },
      { value: "motivation", label: "Motivation" },
      { value: "injury", label: "Injury or movement limitation" },
      { value: "programming", label: "Programming knowledge" },
      { value: "nutrition", label: "Nutrition consistency" },
      { value: "equipment", label: "Gym or equipment access" },
      { value: "priorities", label: "Competing priorities" },
      { value: "unsure", label: "Unsure" },
    ],
    notices: LIMITER_NOTICES,
  },
];

export const STEP_META: Record<
  StepNumber,
  { kicker: string; title: string; sub: string }
> = {
  1: {
    kicker: "Athlete",
    title: "About you",
    sub: "Your experience sets what's realistic.",
  },
  2: {
    kicker: "Training",
    title: "Your training now",
    sub: "This is your starting point.",
  },
  3: {
    kicker: "Goals",
    title: "Your goals",
    sub: "This sets your plan's focus.",
  },
  4: {
    kicker: "Schedule",
    title: "Recovery",
    sub: "This sets how many days you train.",
  },
};

export function visibleQuestions(
  step: StepNumber,
  answers: Partial<AssessmentAnswers>,
): QuestionDef[] {
  return QUESTIONS.filter(
    (q) => q.step === step && (!q.showIf || q.showIf(answers)),
  );
}

function isAnswered(q: QuestionDef, answers: Partial<AssessmentAnswers>): boolean {
  const v = answers[q.id];
  if (q.kind === "count" || q.kind === "number") {
    return typeof v === "number" && Number.isFinite(v);
  }
  return typeof v === "string" && v.length > 0;
}

/** Required questions on this step that are visible and still unanswered, in order. */
export function missingRequired(
  step: StepNumber,
  answers: Partial<AssessmentAnswers>,
): QuestionDef["id"][] {
  return visibleQuestions(step, answers)
    .filter((q) => q.required && !isAnswered(q, answers))
    .map((q) => q.id);
}

/** The first unanswered question below `from` on this step, optional ones included. */
export function nextUnanswered(
  step: StepNumber,
  answers: Partial<AssessmentAnswers>,
  from: string,
): QuestionDef | null {
  const questions = visibleQuestions(step, answers);
  const at = questions.findIndex((q) => q.id === from);
  return questions.slice(at + 1).find((q) => !isAnswered(q, answers)) ?? null;
}

export function isStepComplete(
  step: StepNumber,
  answers: Partial<AssessmentAnswers>,
): boolean {
  return missingRequired(step, answers).length === 0;
}

/** Someone under 16 cannot use Strendex: the questionnaire stops at that answer. */
export function isTooYoung(answers: Partial<AssessmentAnswers>): boolean {
  return answers.ageRange === "u16";
}

/** Every required question on every step is answered, by someone old enough. */
export function isQuestionnaireComplete(answers: Partial<AssessmentAnswers>): boolean {
  return !isTooYoung(answers) && STEPS.every((step) => isStepComplete(step, answers));
}

/**
 * An option's label. `unit` picks the imperial label when it is "lb" or "mi":
 * the calculator's unit system, or the distance unit chosen on a question with
 * a km / mi switch. Labels only — the stored value never changes.
 */
export function optionLabel(
  q: QuestionDef,
  value: unknown,
  unit: UnitSystem | DistanceUnit = "lb",
): string {
  const opt = q.options?.find((o) => o.value === value);
  if (!opt) return String(value ?? "—");
  const imperial = unit === "lb" || unit === "mi";
  return imperial && opt.labelImperial ? opt.labelImperial : opt.label;
}

// ---- Server-side validation ----

/**
 * Questions no longer asked. Saved answers, open tabs and paid orders can still
 * carry them, so they are ignored, whatever their value, instead of refused.
 */
const RETIRED_ANSWER_IDS: ReadonlySet<string> = new Set(["timeline", "injuryNote", "holdingBack", "targetHybridScore"]);

/** Still asked, but no longer after this other answer: the same rule applies. */
const RETIRED_COMBINATIONS: readonly { id: string; when: (a: Record<string, unknown>) => boolean }[] = [
  { id: "targetLiftValue", when: (a) => a.priorityLift === "overall" },
  { id: "targetTime", when: (a) => a.targetEvent === "hyrox" || a.targetEvent === "general" },
];

/** The answers without anything that is no longer asked. */
export function withoutRetiredAnswers(answers: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(answers).filter(
      ([id]) => !RETIRED_ANSWER_IDS.has(id) && !RETIRED_COMBINATIONS.some((r) => r.id === id && r.when(answers)),
    ),
  );
}

function sanitizeText(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    // Again: the cut can leave a space. Cleaning must be idempotent, because a
    // paid snapshot is cleaned a second time when it is read back.
    .trimEnd();
  return cleaned.length > 0 ? cleaned : null;
}

export function validateAnswers(
  raw: unknown,
):
  | { ok: true; answers: AssessmentAnswers }
  | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "Assessment answers must be an object." };
  }
  const obj = withoutRetiredAnswers(raw as Record<string, unknown>);

  const knownIds = new Set<string>([...QUESTIONS, ...CONFIRMATIONS].map((q) => q.id));
  for (const key of Object.keys(obj)) {
    if (!knownIds.has(key)) {
      return { ok: false, error: "Assessment contains unexpected fields." };
    }
  }

  const out: Record<string, unknown> = {};
  // Validate iteratively so showIf conditions can read already-validated answers.
  for (const q of QUESTIONS) {
    const visible = !q.showIf || q.showIf(out as Partial<AssessmentAnswers>);
    const value = obj[q.id];

    if (!visible) {
      if (value !== undefined) {
        return { ok: false, error: `Unexpected answer for "${q.id}".` };
      }
      continue;
    }

    if (value === undefined || value === null || value === "") {
      if (q.required) {
        return { ok: false, error: `Missing answer for "${q.id}".` };
      }
      continue;
    }

    if (q.kind === "options") {
      if (
        typeof value !== "string" ||
        !q.options?.some((o) => o.value === value)
      ) {
        return { ok: false, error: `Invalid answer for "${q.id}".` };
      }
      const excluded = q.excludeValue?.(out as Partial<AssessmentAnswers>);
      if (excluded && value === excluded) {
        return { ok: false, error: `"${q.id}" must differ from the primary goal.` };
      }
      out[q.id] = value;
    } else if (q.kind === "count" || q.kind === "number") {
      const n = Number(value);
      if (
        !Number.isFinite(n) ||
        (q.min !== undefined && n < q.min) ||
        (q.max !== undefined && n > q.max)
      ) {
        return { ok: false, error: `Invalid answer for "${q.id}".` };
      }
      out[q.id] = q.kind === "count" ? Math.round(n) : n;
    } else {
      // shorttext
      const cleaned = sanitizeText(value, q.maxLength ?? 500);
      if (typeof value === "string" && value.length > (q.maxLength ?? 500) * 2) {
        return { ok: false, error: `Answer for "${q.id}" is too long.` };
      }
      if (cleaned !== null) out[q.id] = cleaned;
    }
  }

  // A tick may be missing here; checkout is what insists on it (saleCheck.ts).
  for (const c of CONFIRMATIONS) {
    if (obj[c.id] === undefined) continue;
    if (obj[c.id] !== true || !c.when(out as Partial<AssessmentAnswers>)) {
      return { ok: false, error: `Unexpected answer for "${c.id}".` };
    }
    out[c.id] = true;
  }

  return { ok: true, answers: out as AssessmentAnswers };
}

export function goalLabel(goal: GoalOption): string {
  return GOAL_OPTIONS.find((o) => o.value === goal)?.label ?? goal;
}
