// Shared scoring domain types.
//
// PURE MODULE — no database, HTTP, environment, or React dependencies.

import type {
  ARCHETYPES,
  DATASET_CONFIDENCE_TIERS,
  DATASET_KINDS,
  MODERATION_STATUSES,
  PROVENANCES,
  TIERS,
  UNIT_SYSTEMS,
  VERIFICATION_STATUSES,
  VISIBILITIES,
} from "./constants";
import type { RUN_DISTANCE_IDS } from "./units";
import type { Sex } from "./v3/strength";

export type UnitSystem = (typeof UNIT_SYSTEMS)[number];
export type RunDistance = (typeof RUN_DISTANCE_IDS)[number];
export type Tier = (typeof TIERS)[number];
export type Archetype = (typeof ARCHETYPES)[number];
export type Visibility = (typeof VISIBILITIES)[number];
export type Provenance = (typeof PROVENANCES)[number];
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type ModerationStatus = (typeof MODERATION_STATUSES)[number];
export type DatasetConfidence = (typeof DATASET_CONFIDENCE_TIERS)[number];
export type DatasetKind = (typeof DATASET_KINDS)[number];

/** Raw benchmark as the athlete entered it, before any conversion. */
export type RawBenchmarkInput = {
  unitSystem: UnitSystem;
  bodyweight: number;
  bench: number;
  squat: number;
  deadlift: number;
  runDistance: RunDistance;
  runSeconds: number;
};

/** Fully converted, validated, leaderboard-eligible benchmark. */
export type CanonicalBenchmark = {
  unitSystem: UnitSystem;
  /** Pre-conversion values exactly as submitted, in `unitSystem`. */
  originalBodyweight: number;
  originalBench: number;
  originalSquat: number;
  originalDeadlift: number;
  bodyweightKg: number;
  benchKg: number;
  squatKg: number;
  deadliftKg: number;
  runDistance: RunDistance;
  runSeconds: number;
  /** Given when, and only when, the score version ranks within sex. */
  sex?: Sex;
  /** The run as this score version stores it: half-marathon seconds in 2.0.0, 5K seconds in 3.0.0. */
  canonicalEnduranceSeconds: number;
};

/** Immutable reference population a score is measured against. */
export type ScoringDatasetSnapshot = {
  datasetVersionId: string;
  label: string;
  kind: DatasetKind;
  scoreVersion: string;
  /** Everyone in 2.0.0. Men only when `female` is present. */
  strengthReference: number[];
  enduranceReference: number[];
  /** 3.0.0 ranks within sex: women's values, the same number of them as men's. */
  female?: { strengthReference: number[]; enduranceReference: number[] };
  eligibleSampleSize: number;
  datasetHash: string;
  confidence: DatasetConfidence;
};

export type CanonicalScore = {
  scoreVersion: string;
  datasetVersionId: string;
  datasetLabel: string;
  datasetKind: DatasetKind;
  datasetSampleSize: number;
  datasetConfidence: DatasetConfidence;
  strengthIndex: number;
  enduranceIndex: number;
  strengthPercentile: number;
  endurancePercentile: number;
  hybridScore: number;
  tier: Tier;
  archetype: Archetype;
  moderationStatus: ModerationStatus;
};
