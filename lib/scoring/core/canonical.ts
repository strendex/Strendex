// Canonical score calculation.
//
// PURE MODULE — no database, HTTP, environment, or React dependencies.
// Given a validated benchmark and an immutable dataset snapshot, this is a
// deterministic function: the same inputs and the same dataset version always
// produce the same score.

import {
  DATASET_KINDS,
  MIN_DATASET_SIZE,
  REFERENCE_VALUE_BOUNDS,
  REVIEW_THRESHOLD,
  SCORE_VERSION,
} from "./constants";
import { engineFor } from "./engines";
import { ScoringError } from "./errors";
import {
  canonicalScoreFromPercentiles,
  datasetConfidence,
  getTier,
  percentileMidrank,
} from "./formulas";
import { isSha256Hex } from "./hashing";
import type {
  CanonicalBenchmark,
  CanonicalScore,
  ModerationStatus,
  ScoringDatasetSnapshot,
} from "./types";
import type { Sex } from "./v3/strength";

/** Server-owned moderation rule. Hybrid Score >= 90 needs a human. */
export function moderationStatusForScore(hybridScore: number): ModerationStatus {
  return hybridScore >= REVIEW_THRESHOLD ? "pending" : "approved";
}

function corrupt(detail: string): never {
  // `detail` names the structural problem only — it never contains data.
  throw new ScoringError(
    "DATASET_CORRUPT",
    `The active scoring dataset failed its integrity check (${detail}).`,
    "dataset",
  );
}

/**
 * Structural integrity of a reference population.
 *
 * Nothing here repairs, filters, or clamps: a dataset is either exactly what it
 * claims to be or it is unusable. Silently dropping a malformed reference value
 * would change every percentile computed against it without anyone noticing.
 *
 * Hash FORMAT is checked here; hash VALUE is recomputed at load time in
 * lib/server/scoreRepository.ts, which is where SHA-256 lives.
 */
export function assertDatasetIntegrity(dataset: ScoringDatasetSnapshot): void {
  if (!(DATASET_KINDS as readonly string[]).includes(dataset.kind)) {
    corrupt("unknown dataset kind");
  }

  if (!isSha256Hex(dataset.datasetHash)) {
    corrupt("malformed dataset hash");
  }

  const { strengthReference: strength, enduranceReference: endurance, female } = dataset;

  if (!Array.isArray(strength) || !Array.isArray(endurance)) {
    corrupt("missing reference arrays");
  }

  if (strength.length !== endurance.length) {
    corrupt("reference array lengths differ");
  }

  if (
    !Number.isInteger(dataset.eligibleSampleSize) ||
    dataset.eligibleSampleSize !== strength.length
  ) {
    corrupt("sample size does not match reference arrays");
  }

  // Ranked within sex or not at all: never women against a mixed or male group.
  if (engineFor(dataset.scoreVersion).usesSex !== (female !== undefined)) {
    corrupt("reference arrays do not match the score version");
  }
  if (
    female &&
    (!Array.isArray(female.strengthReference) ||
      !Array.isArray(female.enduranceReference) ||
      female.strengthReference.length !== strength.length ||
      female.enduranceReference.length !== strength.length)
  ) {
    corrupt("reference array lengths differ");
  }

  for (const value of [
    ...strength,
    ...endurance,
    ...(female ? [...female.strengthReference, ...female.enduranceReference] : []),
  ]) {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < REFERENCE_VALUE_BOUNDS.min ||
      value > REFERENCE_VALUE_BOUNDS.max
    ) {
      corrupt("reference value outside 0-100");
    }
  }

  if (dataset.confidence !== datasetConfidence(dataset.eligibleSampleSize)) {
    corrupt("confidence does not match sample size");
  }
}

/**
 * A dataset must match the current scoring version, be structurally sound, and
 * be big enough before it can be used. There is no hidden fallback regime — each
 * failure is an explicit typed error.
 */
export function assertDatasetUsable(
  dataset: ScoringDatasetSnapshot,
  scoreVersion: string = SCORE_VERSION,
): void {
  if (dataset.scoreVersion !== scoreVersion) {
    throw new ScoringError(
      "SCORE_VERSION_MISMATCH",
      "The active dataset was built for a different scoring version.",
      "dataset",
    );
  }

  assertDatasetIntegrity(dataset);

  if (dataset.eligibleSampleSize < MIN_DATASET_SIZE) {
    throw new ScoringError(
      "DATASET_INSUFFICIENT",
      "The scoring dataset is too small to produce a comparable score.",
      "dataset",
    );
  }
}

/** The people an athlete is ranked against. */
export function referenceFor(
  dataset: ScoringDatasetSnapshot,
  sex: Sex | undefined,
): { strength: number[]; endurance: number[] } {
  if (dataset.female) {
    if (sex === undefined) {
      throw new ScoringError("MISSING_FIELD", "Sex must be 'male' or 'female'.", "sex");
    }
    if (sex === "female") {
      return { strength: dataset.female.strengthReference, endurance: dataset.female.enduranceReference };
    }
  }
  return { strength: dataset.strengthReference, endurance: dataset.enduranceReference };
}

export function computeCanonicalScore(
  benchmark: CanonicalBenchmark,
  dataset: ScoringDatasetSnapshot,
  scoreVersion: string = SCORE_VERSION,
): CanonicalScore {
  assertDatasetUsable(dataset, scoreVersion);
  const engine = engineFor(scoreVersion);
  const reference = referenceFor(dataset, benchmark.sex);

  const strengthIndex = engine.strengthIndex({
    sex: benchmark.sex,
    bodyweightKg: benchmark.bodyweightKg,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
  });

  const enduranceIndex = engine.enduranceIndex(
    benchmark.canonicalEnduranceSeconds,
  );

  const strengthPercentile = percentileMidrank(
    reference.strength,
    strengthIndex,
  );
  const endurancePercentile = percentileMidrank(
    reference.endurance,
    enduranceIndex,
  );

  const hybridScore = canonicalScoreFromPercentiles(
    strengthPercentile,
    endurancePercentile,
  );

  return {
    scoreVersion,
    datasetVersionId: dataset.datasetVersionId,
    datasetLabel: dataset.label,
    datasetKind: dataset.kind,
    datasetSampleSize: dataset.eligibleSampleSize,
    datasetConfidence: dataset.confidence,
    strengthIndex,
    enduranceIndex,
    strengthPercentile,
    endurancePercentile,
    hybridScore,
    tier: getTier(hybridScore),
    archetype: engine.archetype(strengthPercentile, endurancePercentile),
    moderationStatus: moderationStatusForScore(hybridScore),
  };
}
