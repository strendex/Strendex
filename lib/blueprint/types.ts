// Types for the Performance Blueprint plan engine (lib/blueprint).
// Pure types only — no I/O, safe to import from client and server.
//
// Every number in the Blueprint's eight-week plan is produced by
// buildTrainingPlan (trainingPlan.ts) from one paid order's frozen snapshot and
// the server's deterministic diagnosis. No field here is ever written by AI.

import type {
  AthleteReviewDiagnosis,
  PHASE_WEEKS,
  PriorityLift,
  Scenario,
  ScenarioId,
} from "@/lib/athleteReview/types";
import type { BlueprintSnapshot } from "@/lib/server/payments/questionnaire";

export type WeightUnit = "kg" | "lb";
export type RunUnit = "km" | "mi";
export type LiftId = "bench" | "squat" | "deadlift";
export type TemplateId = "strength_focus" | "endurance_focus" | "balanced";
export type DayName = "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun";

/**
 * Text written once per run unit. The report lets the athlete switch between
 * km and mi, so anything that names a pace or a distance exists in both. Text
 * with no pace or distance in it is identical in both.
 */
export type UnitText = { km: string; mi: string };

/** What the engine is given: all of it already exists after prepareBlueprint. */
export type PlanInput = {
  snapshot: BlueprintSnapshot;
  diagnosis: AthleteReviewDiagnosis;
  scenarios: Scenario[];
};

/**
 * A pace range. Stored as seconds per km; the per-mile values are rounded to
 * 5 s from the same unrounded pace, never from the rounded per-km value.
 */
export type PaceRange = {
  fastSecPerKm: number;
  slowSecPerKm: number;
  fastSecPerMi: number;
  slowSecPerMi: number;
  /** "5:45–6:10 /km" and "9:15–9:55 /mi". */
  display: UnitText;
};

/**
 * An estimated distance: time ÷ mid-pace, rounded to 0.5 in each unit.
 * `exactKm` is the unrounded estimate, kept so weekly totals are rounded once;
 * it is never displayed.
 */
export type PlanDistance = { exactKm: number; km: number; mi: number; display: UnitText };

/**
 * - easy_strides: an easy run with short relaxed strides — the tempo slot when
 *   the plan limits do not allow hard running.
 * - run_walk: alternating running and walking, for athletes runningContext
 *   starts on run/walk.
 * - effort_check: the same easy loop timed in week 1 and week 8.
 */
export type RunKind =
  | "easy"
  | "easy_strides"
  | "tempo"
  | "intervals"
  | "long"
  | "long_tempo_finish"
  | "run_walk"
  | "time_trial"
  | "effort_check";

export type PaceZone = "easy" | "tempo" | "interval" | "test";

export type LiftLoad = "working" | "light" | "test" | "test_light";
export type LiftRole = "priority" | "main" | "light" | "maintenance" | "test" | "test_light";

export type LiftSet = {
  lift: LiftId;
  sets: number;
  /** "5–8", "5", or "max" for the week-8 test set. */
  reps: string;
  /** In the athlete's weight unit; null when the athlete did not enter this lift. */
  weight: number | null;
  load: LiftLoad;
  role: LiftRole;
};

export type LiftSlot = "A" | "B" | "C" | "H" | "L" | "F" | "test" | "light";

export type LiftPart = {
  slot: LiftSlot;
  /** "heavy": squat or deadlift at working weight (or a test). Never the day before a long or quality run. */
  legs: "heavy" | "light";
  sets: LiftSet[];
  minutes: number;
};

export type RunPart = {
  kind: RunKind;
  minutes: number;
  /** Null when there is no pace to estimate it from (no run entered, or run/walk). */
  distance: PlanDistance | null;
  zones: PaceZone[];
  hard: boolean;
};

export type PlanItem = { name: string; spec: UnitText };

export type PlanDay = {
  day: DayName;
  /** "combined": the one-day plan's full-body lift followed by a short run. */
  kind: "lift" | "run" | "combined" | "rest";
  title: string;
  durationMinutes: number | null;
  line: UnitText;
  items: PlanItem[];
  howTo: UnitText[];
  lift: LiftPart | null;
  run: RunPart | null;
};

export type WeekTotals = {
  liftMinutes: number;
  runMinutes: number;
  /** Sum of the displayed session distances; null when no run has a distance. */
  runDistance: PlanDistance | null;
  longRunMinutes: number | null;
  totalMinutes: number;
};

export type PlanWeek = {
  week: number;
  phase: { name: string; range: (typeof PHASE_WEEKS)[number]; focus: string };
  /** One short note on what this week asks for, from what changes in it. */
  note: string;
  totals: WeekTotals;
  days: PlanDay[];
};

export type GoalLift = {
  lift: LiftId;
  label: string;
  /** As entered, in the athlete's unit. */
  current: number;
  /** Rounded to the athlete's step (2.5 kg / 5 lb), nearest. */
  target: number | null;
  /** The target before rounding to the step, as the athlete typed it or the diagnosis gave it. */
  targetRaw: number | null;
  /** "athlete": their own targetLiftValue. "scenario": the diagnosis' best-fit target. */
  source: "athlete" | "scenario" | null;
};

export type GoalRun = {
  benchmark: { label: string; time: string };
  /** "athlete": their own targetTime, as typed. "scenario": the diagnosis' best-fit target. */
  target: { label: string; time: string; source: "athlete" | "scenario" } | null;
};

/**
 * One row of the at-a-glance table. Cells are short ("77.5", "45", "2×8"); the
 * unit or meaning is in `sub` ("4 × 5–8 · kg", "Tuesday · min"). A cell names
 * the session when it differs from the row's ("Easy 40", "5K test"). The
 * "total" row is weekly running distance (or minutes when there is none).
 */
export type GlanceRow = { key: string; label: string; sub: UnitText; kind: "lift" | "run" | "total"; cells: UnitText[] };

export type WarmUp = {
  lift: LiftId;
  byWeight: { weight: number; sets: { weight: number; reps: number }[] }[];
};

export type SlotCode = "H" | "L" | "F" | "C" | "E" | "T" | "I" | "LR" | "LT" | "-";

export type TrainingPlan = {
  version: 1;
  units: {
    weight: WeightUnit;
    /** The calculator's unit system decides which run unit the report opens on. */
    runDefault: RunUnit;
    step: number;
    bar: number;
  };
  template: {
    id: TemplateId;
    label: string;
    scenarioId: ScenarioId | null;
    selectedFor: NonNullable<Scenario["selectedFor"]> | null;
    priorityLift: PriorityLift | null;
  };
  schedule: {
    daysAvailable: number;
    sessionsPerWeek: number;
    liftSessions: number;
    runSessions: number;
    restDays: number;
    /** Monday first; the slot code each day holds in weeks 1–7. */
    order: SlotCode[];
  };
  goal: { lifts: GoalLift[]; run: GoalRun | null };
  paces: {
    basis: { distanceLabel: string; time: string; fiveKEquivalentSeconds: number; basePaceSecPerKm: number };
    easy: PaceRange;
    tempo: PaceRange;
    interval: PaceRange;
    /** The week-8 time trial; null for an effort check or a 5K trial standing in for a longer benchmark. */
    test: PaceRange | null;
    /** Only the paces that appear in this athlete's sessions. */
    used: PaceZone[];
  } | null;
  /** General advice, written once instead of in every session. */
  guidance: {
    /** "Paces are a guide / go by effort." */
    paces: string;
    /** Warm-up, reps in reserve, rest times and double progression. */
    lifting: string[];
  };
  weeks: PlanWeek[];
  atAGlance: { columns: string[]; rows: GlanceRow[] };
  warmUps: WarmUp[];
  flags: {
    /** diagnosis.bestFit was null, so ENDURANCE FOCUS was used. */
    templateFallback: boolean;
    /** The athlete can train only one or two days a week. */
    minimumDaysNote: boolean;
    /** planLimits allowed fewer sessions than the days available. */
    cappedByLimits: boolean;
    /**
     * Session-length caps (the athlete's session duration, the 120-minute long
     * run, or the easy-run rule) stopped the weekly running target from
     * fitting, so the plan runs less than the target rather than inflating
     * easy runs.
     */
    volumeCapped: boolean;
    missingLifts: LiftId[];
    noRun: boolean;
    runWalk: boolean;
    hardRunsAllowed: boolean;
    runTest: { kind: "time_trial"; distanceLabel: string } | { kind: "effort_check" };
    liftTest: "working_set" | "rep_check";
  };
};
