// Legacy v1 scoring surface — used by /api/rank, /api/submit, the Athlete
// Review, and the seed script.
//
// DEPRECATED. The calculator was migrated to POST /api/score in Group 1, so
// nothing in the product UI reaches this module any more. Two callers remain:
//
//   * /api/rank and /api/submit — kept deployed, and now unreferenced by any
//     client, purely so a deploy rollback has somewhere to land. Delete them
//     once the canonical path has been verified in production.
//   * the Athlete Review, which still calls computeScore here — but Group 1
//     changed WHAT it scores against: it is now handed the frozen reference
//     arrays from the active scoring_dataset_versions row, not a live query of
//     `submissions`. So it no longer has a benchmark of its own, even though it
//     still uses this function to apply it.
//
// Nothing new should import from here.
//
// The formulas themselves are NOT duplicated: every function below delegates to
// lib/scoring/core/formulas, so v1 and v2 can never drift. The only behaviour
// kept here that core deliberately does not have is `computeScore`'s tolerance
// of partial benchmarks and its small-sample endurance fallback, both of which
// current production depends on.

import { MIN_DATASET_SIZE, SCORE_WEIGHTS } from "./core/constants";
import { engineFor, type ScoreVersion } from "./core/engines";
import {
  canonicalScoreFromPercentiles,
  clamp,
  computeEnduranceIndex,
  computeStrengthIndex,
  getArchetype,
  getTier,
  percentileMidrank,
  strengthScoreFromRatio,
} from "./core/formulas";
import type { Sex } from "./core/v3/strength";

export {
  SCORE_WEIGHTS,
  clamp,
  percentileMidrank,
  strengthScoreFromRatio,
  computeStrengthIndex,
  computeEnduranceIndex,
  canonicalScoreFromPercentiles,
  getTier,
  getArchetype,
};

export type ScoringInput = {
  /** Needed by score versions that rank within sex. */
  sex?: Sex;
  bodyweightKg: number;
  benchKg: number | null;
  squatKg: number | null;
  deadliftKg: number | null;
  enduranceSeconds: number | null;
};

export type ScoringDataset = {
  strengthScores: number[];
  enduranceScores: number[];
};

export type ScoringResult = {
  strengthIndex: number;
  enduranceIndex: number;
  strengthPercentile: number;
  endurancePercentile: number;
  hq: number;
  tier: string;
  archetype: string;
};

/**
 * @deprecated Group 3 — use computeCanonicalScore from "@/lib/scoring/core".
 * Kept byte-for-byte behaviour-compatible with the shipped v1 endpoint,
 * including the below-minimum-sample endurance fallback.
 *
 * Scores with the formulas of `version`. `dataset` holds the people this
 * athlete is ranked against: for a version split by sex, only their own.
 */
export function computeScore(
  input: ScoringInput,
  dataset: ScoringDataset,
  version: ScoreVersion = "2.0.0",
): ScoringResult {
  const engine = engineFor(version);
  const strengthIndex = engine.strengthIndex({
    sex: input.sex,
    bodyweightKg: input.bodyweightKg,
    benchKg: input.benchKg,
    squatKg: input.squatKg,
    deadliftKg: input.deadliftKg,
  });

  const enduranceIndex = input.enduranceSeconds === null ? 0 : engine.enduranceIndex(input.enduranceSeconds);

  const strengthPercentile = percentileMidrank(
    dataset.strengthScores,
    strengthIndex,
  );

  let endurancePercentile = 0;
  if (input.enduranceSeconds !== null) {
    endurancePercentile =
      dataset.enduranceScores.length >= MIN_DATASET_SIZE
        ? percentileMidrank(dataset.enduranceScores, enduranceIndex)
        : enduranceIndex;
  }

  const hq = canonicalScoreFromPercentiles(
    strengthPercentile,
    endurancePercentile,
  );

  return {
    strengthIndex,
    enduranceIndex,
    strengthPercentile,
    endurancePercentile,
    hq,
    tier: getTier(hq),
    archetype: engine.archetype(strengthPercentile, endurancePercentile),
  };
}

/**
 * @deprecated Group 3 — reference populations come from an immutable
 * scoring_dataset_versions row, not from a live query of `submissions`.
 */
export function buildScoringDataset(
  rows: {
    strength_index: number | null;
    endurance_index: number | null;
    endurance_seconds: number | null;
  }[],
): ScoringDataset {
  const strengthScores = rows
    .map((r) => Number(r.strength_index))
    .filter((n) => Number.isFinite(n) && n > 0);

  const enduranceScores = rows
    .filter(
      (r) =>
        r.endurance_seconds !== null &&
        Number.isFinite(Number(r.endurance_index)) &&
        Number(r.endurance_index) > 0,
    )
    .map((r) => Number(r.endurance_index));

  return { strengthScores, enduranceScores };
}
