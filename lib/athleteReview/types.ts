// Shared types for the Strendex Athlete Review feature.
// Pure types only — no I/O, safe to import from client and server.

import type { Sex, Tier } from "@/lib/scoring/core";
import type { CurrentBenchmark, ScenarioTargets } from "./targets";

export type UnitSystem = "lb" | "kg";

export const SNAPSHOT_VERSION = 1;

// Saved to sessionStorage when the athlete finishes the normal benchmark.
// `inputs` are canonical units (kg, and the run as its score version stores it) and are
// what the review endpoint re-scores from. `display` values are shown in the UI
// only and are never treated as canonical by the server.
export type ResultSnapshotV1 = {
  v: 1;
  savedAt: number;
  inputs: {
    /** Absent on a 2.0.0 result, which never asked. */
    sex?: Sex;
    bodyweightKg: number;
    benchKg: number | null;
    squatKg: number | null;
    deadliftKg: number | null;
    enduranceSeconds: number | null;
    runDistance: string | null;
    runTimeText: string | null;
    /**
     * The run as entered, in whole seconds at runDistance. The review talks
     * about this run, and the server checks it converts to enduranceSeconds.
     * Null on a snapshot saved before the review carried it.
     */
    runSeconds: number | null;
    unitSystem: UnitSystem;
  };
  /**
   * The frozen benchmark the saved result was scored against. The review
   * re-scores against THIS dataset version, never whichever is active now.
   * Null only on a snapshot saved before Group 3; the review then asks the
   * athlete to recalculate. Carries no submission data.
   */
  benchmark: {
    datasetVersionId: string | null;
    scoreVersion: string | null;
  };
  display: {
    hybridScore: number;
    strengthPercentile: number | null;
    endurancePercentile: number | null;
    strengthIndex: number | null;
    enduranceIndex: number | null;
    tier: string;
    archetype: string;
    rank: number | null;
    totalAthletes: number | null;
    betterThanPercent: number | null;
  };
};

export type GoalOption =
  | "raise_score"
  | "balance"
  | "strength"
  | "endurance"
  | "race_prep"
  | "muscle_endurance"
  | "fat_loss"
  | "athleticism";

export type PriorityLift = "bench" | "squat" | "deadlift" | "overall";

export type AssessmentAnswers = {
  // Step 1 — athlete context
  /** "u16" never reaches an order. "u18" is shown as 16–17. */
  ageRange: "u16" | "u18" | "18_24" | "25_34" | "35_44" | "45_54" | "55p";
  trainingYears: "u1" | "1_2" | "3_5" | "6_9" | "10p";
  background:
    | "strength"
    | "running"
    | "hybrid"
    | "crossfit"
    | "team"
    | "general"
    | "returning"
    | "other";

  // Step 2 — current training
  strengthSessions: number; // 0–7
  enduranceSessions: number; // 0–7
  weeklyRunVolume: "none" | "u10" | "10_20" | "21_35" | "36_50" | "50p";
  sessionDuration: "u30" | "30_45" | "46_60" | "61_90" | "90p";
  programming: "structured" | "self_planned" | "coached" | "no_plan" | "rebuilding";
  consistency: "very" | "mostly" | "inconsistent" | "returning" | "unable";

  // Step 3 — goals
  primaryGoal: GoalOption;
  secondaryGoal?: GoalOption;
  priorityLift?: PriorityLift; // only if primaryGoal === "strength"
  targetLiftValue?: number; // optional, athlete's display unit; never with "overall"
  targetEvent?: "5k" | "10k" | "half" | "marathon" | "hyrox" | "general";
  targetTime?: string; // optional, "mm:ss" or "h:mm:ss"; races with a set distance only

  // Step 4 — recovery + constraints
  daysAvailable: number; // 1–7
  sleepHours: "u5" | "5_6" | "6_7" | "7_8" | "8_9" | "9p";
  sleepQuality: "poor" | "inconsistent" | "fair" | "good" | "excellent";
  stress: "very_low" | "low" | "moderate" | "high" | "very_high";
  recovery: "poor" | "below_avg" | "average" | "good" | "excellent";
  mainConstraint:
    | "time"
    | "recovery"
    | "motivation"
    | "injury"
    | "programming"
    | "nutrition"
    | "equipment"
    | "priorities"
    | "unsure";

  // Paywall — boxes ticked before paying (confirmations.ts)
  guardianAgrees?: true;
  injuryAccepted?: true;
  equipmentAccepted?: true;
};

export type ScenarioId = "endurance_push" | "strength_push" | "balanced";

export type Scenario = {
  id: ScenarioId;
  title: string;
  description: string; // deterministic template string — never AI text
  horizonWeeks: number;
  available: boolean;
  /**
   * Why an unavailable scenario can't be projected, when presentation needs to
   * say it in the athlete's own terms. "endurance_at_cap": the run already
   * earns the maximum endurance score, so a faster time changes nothing.
   */
  unavailableReason?: "endurance_at_cap";
  changes: {
    enduranceSecondsDelta: number | null; // negative = faster
    benchPct: number;
    squatPct: number;
    deadliftPct: number;
  };
  projected: {
    hq: number;
    tier: string;
    strengthPercentile: number;
    endurancePercentile: number;
    hqDelta: number;
    /** The exact benchmark computeScore was given for this projection (kg, canonical seconds). */
    inputs: {
      benchKg: number | null;
      squatKg: number | null;
      deadliftKg: number | null;
      enduranceSeconds: number | null;
    };
  } | null;
  isPrimary: boolean;
  /**
   * Why computeScenarios recommended this scenario (set on the primary only):
   * the athlete's goal names a side, the lower side trails by 15+ points, the
   * two sides are close, or it was the only scenario that could be projected.
   */
  selectedFor?: "goal" | "lower_side" | "close_profile" | "only_option";
};

// ---- The AI-written part of the Blueprint (prompt version ar-v11) ----------
// Everything here is interpretation and coaching. No field carries a score,
// percentile or scenario number: those are server-owned (diagnosis/scenarios).

export type ReportStrength = {
  title: string;
  detail: string;
  /** The athlete data this rests on, in plain words. */
  evidence: string;
};

/**
 * A TRAINING limitation — how the athlete trains, recovers or plans. The
 * scoring limitation (which side is lower) is Strendex's own, shown from the
 * diagnosis, and is never written by the model.
 */
export type ReportLimiter = {
  title: string;
  detail: string;
  evidence: string;
};

export const SESSION_TYPES = ["strength", "run", "hybrid", "conditioning", "mobility"] as const;
export type SessionType = (typeof SESSION_TYPES)[number];

export const SESSION_INTENSITIES = ["easy", "moderate", "hard"] as const;
export type SessionIntensity = (typeof SESSION_INTENSITIES)[number];

/** One training day in a typical week of the block. Days are numbered by the server. */
export type PlanSession = {
  type: SessionType;
  intensity: SessionIntensity;
  title: string;
  durationMinutes: number;
  /** What to do: sets, reps and effort; run structure and effort. No invented loads or paces. */
  prescription: string;
  /** Why this session is in the week, for this athlete. */
  purpose: string;
};

/** The three phases of the eight-week block; week ranges are server-owned. */
export type PlanPhase = {
  focus: string;
  guidance: string;
};

export type AthleteReviewReport = {
  headline: string;
  /** Two or three sentences: why the profile looks this way, for this athlete. */
  insight: string;
  strengths: ReportStrength[]; // 1–3
  limiters: ReportLimiter[]; // 1–3
  trainingDirection: {
    emphasis: string;
    why: string;
    prioritize: string[]; // 1–3
    maintain: string[]; // 1–2
    reduce: string[]; // 1–2
  };
  weekPlan: {
    sessions: PlanSession[]; // 1 … days available
    /** How to arrange the days (spacing, order, what to do when a day is lost). */
    arrangement: string;
  };
  phases: PlanPhase[]; // exactly 3: weeks 1–2, 3–6, 7–8
  recoveryGuardrails: string[]; // 1–3
  retest: {
    /**
     * What the retest measures. Server-owned: named by Strendex from the
     * athlete's own benchmark (RetestPlan.measures), never by the model.
     */
    metrics: string[];
    /** Exactly how to test in week 8 (and record a baseline in week 1 when needed). */
    protocol: string;
    successSignal: string;
    /** When and how to decide the next block's emphasis. */
    nextDecision: string;
  };
  confidenceNote: string;
  /** Server-owned legal copy; never the model's. */
  disclaimer: string;
};

/** Server-owned week ranges for the three phases of the eight-week block. */
export const PHASE_WEEKS = ["Weeks 1–2", "Weeks 3–6", "Weeks 7–8"] as const;
export const BLOCK_WEEKS = 8;

export type AthleteReviewComputed = {
  hq: number;
  tier: string;
  archetype: string;
  strengthIndex: number;
  enduranceIndex: number;
  strengthPercentile: number;
  endurancePercentile: number;
};

/**
 * Deterministic performance diagnosis (lib/athleteReview/diagnosis.ts), built
 * on the server from the canonical score and scenarios. Never AI output.
 */
export type AthleteReviewDiagnosis = {
  hybridScore: number;
  tier: Tier;
  archetype: string;
  strengthPercentile: number;
  endurancePercentile: number;

  /** "balanced" when the engine's lean rule calls the gap balanced. */
  leadingSide: "strength" | "endurance" | "balanced";
  trailingSide: "strength" | "endurance" | null;
  /** |strength percentile − endurance percentile|, to one decimal like the percentiles. */
  percentileGap: number;

  /** The scenario computeScenarios marked primary — null when none could be projected. */
  bestFit: {
    id: ScenarioId;
    title: string;
    description: string;
    horizonWeeks: number;
    currentHybridScore: number;
    projectedHybridScore: number;
    projectedGain: number;
    projectedTier: string;
    /** The projected score lands in a higher tier than the current one. */
    reachesHigherTier: boolean;
    /** The scenario's exact projected inputs, in the athlete's run distance and units. */
    targets: ScenarioTargets;
    selectedFor: NonNullable<Scenario["selectedFor"]>;
  } | null;

  /**
   * The projected scenario with the largest modelled score change, or null when
   * none is projected or several tie for it. A selection among the scenarios'
   * own numbers — never a new calculation. The scenarios assume different
   * changes, so this is not the most achievable or the most appropriate one.
   */
  largestModelled: ScenarioId | null;

  /** The athlete's own benchmark as they entered it: run distance and time, lifts in their unit. */
  benchmark: CurrentBenchmark;
  /** Athlete-facing targets for every projected scenario, keyed by scenario. */
  scenarioTargets: Partial<Record<ScenarioId, ScenarioTargets>>;

  /** The next tier up and how far away it is — null once the top tier is reached. */
  nextTier: { tier: Tier; threshold: number; pointsAway: number } | null;
  topTierReached: boolean;
};

export type AthleteReviewResponse = {
  report: AthleteReviewReport;
  scenarios: Scenario[];
  computed: AthleteReviewComputed;
  diagnosis: AthleteReviewDiagnosis;
  meta: {
    model: string;
    promptVersion: string;
    /** The dataset and score version the review was computed against. */
    datasetVersionId: string;
    scoreVersion: string;
  };
};
