// One entry per score version: how that version turns inputs into the values it
// ranks, and which athlete type it gives.
//
// PURE MODULE — no database, HTTP, environment, or React dependencies.
//
// 2.0.0 is frozen (tests/scoringV2Frozen.test.ts): paid Blueprints made with it
// are rebuilt from it for ever. 3.0.0 is what new results use: SCORE_VERSION in
// ./constants.ts decides that.

import { ENDURANCE_INDEX_MIN_SEC, STRENGTH_RATIO_THRESHOLDS, SUBMISSION_CANONICAL_ENDURANCE_SECONDS } from "./constants";
import { ScoringError } from "./errors";
import {
  computeEnduranceIndex,
  computeStrengthIndex,
  getArchetype,
  percentileMidrank,
  strengthScoreFromRatio,
} from "./formulas";
import type { Archetype, RunDistance } from "./types";
import { CANONICAL_RUN_DISTANCE, RIEGEL_EXPONENT, distanceMetres, toCanonicalEnduranceSeconds } from "./units";
import {
  FIVE_K_SECONDS_V3,
  enduranceIndexV3,
  fiveKSecondsFromIndexV3,
  fromFiveKSecondsV3,
  toFiveKSecondsV3,
} from "./v3/endurance";
import { getArchetypeV3 } from "./v3/labels";
import { liftStandingsV3, standingToShareV3, strengthIndexV3, type Sex } from "./v3/strength";

export const SCORE_VERSIONS = ["2.0.0", "3.0.0"] as const;
export type ScoreVersion = (typeof SCORE_VERSIONS)[number];

export function isScoreVersion(value: unknown): value is ScoreVersion {
  return typeof value === "string" && (SCORE_VERSIONS as readonly string[]).includes(value);
}

export type LiftName = "bench" | "squat" | "deadlift";

export type LiftInput = {
  /** Required by 3.0.0. 2.0.0 never asked, and ignores it. */
  sex?: Sex;
  bodyweightKg: number;
  benchKg: number | null;
  squatKg: number | null;
  deadliftKg: number | null;
};

export type ScoreEngine = {
  version: ScoreVersion;
  /** Whether results are ranked within sex, so sex must be given. */
  usesSex: boolean;
  /**
   * The run as the whole seconds this version stores and ranks: a half-marathon
   * time in 2.0.0, a 5K time in 3.0.0. The two must never be mixed.
   */
  runToStored(seconds: number, distance: RunDistance): number;
  storedToRun(stored: number, distance: RunDistance): number;
  /** Every accepted run converts to inside this. */
  storedRange: { readonly min: number; readonly max: number };
  strengthIndex(lifts: LiftInput): number;
  enduranceIndex(stored: number): number;
  archetype(strengthPercentile: number, endurancePercentile: number): Archetype;
  /** Each lift, and the run, on one 0-100 scale for the result chart. Never a score input. */
  liftBars(lifts: LiftInput): Record<LiftName, number>;
  runBar(result: { enduranceIndex: number; endurancePercentile: number }): number;
  /** The entered lift that is furthest behind. Null when no lift was entered. */
  weakestLift(lifts: LiftInput): LiftName | null;
  /** The stored time that already earns the most endurance, and whether a time is there yet. */
  fastestUseful(enduranceReference: number[]): number;
  atRunTop(stored: number, enduranceReference: number[]): boolean;
};

/** 3.0.0 needs every input; a missing one must never be guessed. */
function complete(l: LiftInput) {
  if (l.sex === undefined) throw new ScoringError("MISSING_FIELD", "Sex must be 'male' or 'female'.", "sex");
  if (l.benchKg === null || l.squatKg === null || l.deadliftKg === null) {
    throw new ScoringError("MISSING_EVENT", "Bench, squat and deadlift are all required.", "lifts");
  }
  return {
    sex: l.sex,
    bodyweightKg: l.bodyweightKg,
    benchKg: l.benchKg,
    squatKg: l.squatKg,
    deadliftKg: l.deadliftKg,
  };
}

const V2: ScoreEngine = {
  version: "2.0.0",
  usesSex: false,
  runToStored: toCanonicalEnduranceSeconds,
  storedToRun(stored, distance) {
    const ratio = distanceMetres(CANONICAL_RUN_DISTANCE) / distanceMetres(distance);
    return Math.round(stored / Math.pow(ratio, RIEGEL_EXPONENT));
  },
  storedRange: SUBMISSION_CANONICAL_ENDURANCE_SECONDS,
  strengthIndex: computeStrengthIndex,
  enduranceIndex: computeEnduranceIndex,
  archetype: getArchetype,
  liftBars({ bodyweightKg: bw, benchKg, squatKg, deadliftKg }) {
    const { bench, squat, deadlift } = STRENGTH_RATIO_THRESHOLDS;
    const bar = (kg: number | null, t: { mid: number; strong: number; elite: number }) =>
      kg === null || !(bw > 0) ? 0 : strengthScoreFromRatio(kg / bw, t.mid, t.strong, t.elite);
    return { bench: bar(benchKg, bench), squat: bar(squatKg, squat), deadlift: bar(deadliftKg, deadlift) };
  },
  runBar: (result) => result.enduranceIndex,
  weakestLift({ bodyweightKg: bw, benchKg, squatKg, deadliftKg }) {
    const found: { key: LiftName; value: number }[] = [];
    if (benchKg !== null) found.push({ key: "bench", value: strengthScoreFromRatio(benchKg / bw, 0.75, 1.25, 1.75) });
    if (squatKg !== null) found.push({ key: "squat", value: strengthScoreFromRatio(squatKg / bw, 1.0, 1.75, 2.5) });
    if (deadliftKg !== null) {
      found.push({ key: "deadlift", value: strengthScoreFromRatio(deadliftKg / bw, 1.25, 2.25, 3.0) });
    }
    return found.sort((a, b) => a.value - b.value)[0]?.key ?? null;
  },
  fastestUseful: () => Math.max(ENDURANCE_INDEX_MIN_SEC, SUBMISSION_CANONICAL_ENDURANCE_SECONDS.min),
  atRunTop: (stored) => computeEnduranceIndex(stored) >= 100,
};

const V3: ScoreEngine = {
  version: "3.0.0",
  usesSex: true,
  runToStored: toFiveKSecondsV3,
  storedToRun: fromFiveKSecondsV3,
  storedRange: { min: FIVE_K_SECONDS_V3.top, max: FIVE_K_SECONDS_V3.bottom },
  strengthIndex: (lifts) => strengthIndexV3(complete(lifts)),
  enduranceIndex: enduranceIndexV3,
  archetype: getArchetypeV3,
  liftBars(lifts) {
    const at = liftStandingsV3(complete(lifts));
    return {
      bench: standingToShareV3(at.bench),
      squat: standingToShareV3(at.squat),
      deadlift: standingToShareV3(at.deadlift),
    };
  },
  // The endurance value itself is not on the lifts' scale: an average run is about 80.
  runBar: (result) => result.endurancePercentile,
  weakestLift(lifts) {
    const at = liftStandingsV3(complete(lifts));
    return (["bench", "squat", "deadlift"] as const).reduce((low, lift) => (at[lift] < at[low] ? lift : low));
  },
  // Ahead of every runner in the reference there is nothing left to gain.
  fastestUseful: (reference) =>
    Math.floor(fiveKSecondsFromIndexV3(reference.reduce((top, v) => Math.max(top, v), 0))),
  atRunTop: (stored, reference) => percentileMidrank(reference, enduranceIndexV3(stored)) >= 100,
};

const ENGINES: Record<ScoreVersion, ScoreEngine> = { "2.0.0": V2, "3.0.0": V3 };

export function engineFor(version: string): ScoreEngine {
  if (!isScoreVersion(version)) {
    throw new ScoringError("SCORE_VERSION_MISMATCH", "This score version is not supported.", "score_version");
  }
  return ENGINES[version];
}
