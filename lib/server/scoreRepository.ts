// Persistence boundary for canonical scoring.
//
// Everything that talks to Postgres lives behind the ScoreRepository interface,
// so the scoring service can be exercised in tests without a database and so
// there is exactly one place where result rows are written.
//
// FAIL-CLOSED PARSING: nothing read back from the database is patched up with
// the value we tried to write. If a persisted field is missing, malformed, out
// of range, or of the wrong type, that is a RepositoryError and a 500 — never a
// quietly substituted input. The stored row is the only authority on what was
// stored.

import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ARCHETYPES,
  DATASET_CONFIDENCE_TIERS,
  DATASET_KINDS,
  MODERATION_STATUSES,
  PROVENANCES,
  REFERENCE_VALUE_BOUNDS,
  ScoringError,
  TIERS,
  UNIT_SYSTEMS,
  VERIFICATION_STATUSES,
  SEXES,
  VISIBILITIES,
  engineFor,
  isRunDistance,
  isScoreVersion,
  isSha256Hex,
} from "@/lib/scoring/core";
import type {
  Archetype,
  DatasetConfidence,
  DatasetKind,
  ModerationStatus,
  Provenance,
  RunDistance,
  ScoringDatasetSnapshot,
  Sex,
  Tier,
  UnitSystem,
  VerificationStatus,
  Visibility,
} from "@/lib/scoring/core";
import { computeDatasetHash } from "./hashing";
import {
  LEADERBOARD_PAGE_SIZE,
  placementFromCounts,
  type LeaderboardScope,
  type LeaderboardSourceRow,
} from "@/lib/leaderboard";

/**
 * Sanity ceiling for a weight in the athlete's ORIGINAL unit system. It mirrors
 * the submissions_original_*_positive CHECK constraints in
 * 20260802_02_submissions_result_governance.sql and exists only to reject
 * absurd or non-real values — NOT to re-validate the athlete's numbers, which
 * VALIDATION_BOUNDS does in kilograms once the unit system is known. A kg bound
 * cannot be applied here: 198 is a valid lb bodyweight and an impossible kg one.
 */
const ORIGINAL_WEIGHT_MAX = 2000;

export type PersistResultInput = {
  idempotencyKey: string;
  requestFingerprint: string;
  publicResultId: string;
  athleteName: string;
  /** Only for score versions that rank within sex. */
  sex?: Sex;
  bodyweightKg: number;
  benchKg: number;
  squatKg: number;
  deadliftKg: number;
  totalLiftKg: number;
  strengthRatio: number;
  strengthIndex: number;
  enduranceIndex: number;
  strengthPercentile: number;
  endurancePercentile: number;
  hybridScore: number;
  tier: Tier;
  archetype: Archetype;
  moderationStatus: ModerationStatus;
  visibility: Visibility;
  provenance: Provenance;
  verificationStatus: VerificationStatus;
  scoreVersion: string;
  datasetVersionId: string;
  datasetLabel: string;
  datasetKind: DatasetKind;
  datasetSampleSize: number;
  datasetConfidence: DatasetConfidence;
  calculatedAt: string;
  originalUnitSystem: UnitSystem;
  originalRunDistance: RunDistance;
  originalRunSeconds: number;
  /**
   * The weights EXACTLY as the athlete submitted them, in `originalUnitSystem`.
   * The *Kg fields above are server-derived and rounded to 2dp, so they cannot
   * reproduce these, and the request fingerprint is a one-way hash. These are
   * the only record of the raw submission — pass them through unrounded and
   * never recompute them from kilograms.
   */
  originalBodyweight: number;
  originalBench: number;
  originalSquat: number;
  originalDeadlift: number;
  canonicalEnduranceSeconds: number;
};

/** The row as it actually exists in the database after persistence. */
export type PersistedResult = {
  publicResultId: string;
  calculatedAt: string;
  hybridScore: number;
  strengthIndex: number;
  enduranceIndex: number;
  strengthPercentile: number;
  endurancePercentile: number;
  tier: Tier;
  archetype: Archetype;
  moderationStatus: ModerationStatus;
  visibility: Visibility;
  provenance: Provenance;
  verificationStatus: VerificationStatus;
  scoreVersion: string;
  datasetVersionId: string;
  datasetLabel: string;
  datasetKind: DatasetKind;
  datasetSampleSize: number;
  datasetConfidence: DatasetConfidence;
  /**
   * Read back from the STORED row, so what was actually persisted can be proven
   * rather than assumed. Server-internal: these never reach CanonicalResultView
   * and are never returned to a browser.
   */
  originalUnitSystem: UnitSystem;
  originalBodyweight: number;
  originalBench: number;
  originalSquat: number;
  originalDeadlift: number;
};

export interface ScoreRepository {
  /** The single frozen dataset usable by this score version, if any. */
  loadActiveDataset(scoreVersion: string): Promise<ScoringDatasetSnapshot | null>;

  /**
   * Insert exactly one canonical result, or return the one already stored under
   * the same idempotency key WHEN it describes the same request. Atomic and safe
   * under concurrent retries. Throws a ScoringError with code
   * IDEMPOTENCY_CONFLICT if the key was reused for different inputs.
   */
  persistResult(
    input: PersistResultInput,
  ): Promise<{ result: PersistedResult; replayed: boolean }>;

  /**
   * One specific frozen dataset version by id — active OR retired, never a
   * draft — hash-verified exactly like the active one. Null when no such frozen
   * version exists. The Athlete Review uses it to reuse the dataset a saved
   * result was scored against, even after a newer one is activated.
   * `scoreVersion` is the version that result was scored with; a dataset split
   * by sex cannot be read without it.
   */
  loadDatasetVersion(datasetVersionId: string, scoreVersion?: string): Promise<ScoringDatasetSnapshot | null>;

  /**
   * Calculator placement for `score` within this scope, from ONE database
   * statement (public.leaderboard_placement) — never from a fetched list of
   * scores, which PostgREST's row limit could silently truncate:
   *   rank  = 1 + eligible results scoring strictly higher
   *   total = all eligible results
   * Both counts come from the same snapshot. Null when that snapshot's total
   * is below higher + 1 — i.e. the saved result itself was not eligible at
   * that moment (for example, moderated in the meantime).
   */
  loadPlacement(
    scope: LeaderboardScope,
    score: number,
  ): Promise<{ rank: number; total: number } | null>;
}

export class RepositoryError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "RepositoryError";
    this.cause = cause;
  }
}

const RESULT_ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"; // Crockford-ish
const RESULT_ID_PATTERN = /^res_[0-9abcdefghjkmnpqrstvwxyz]{24}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Postgres error signalling that an idempotency key was reused with a different
 * request fingerprint. Raised by public.score_result_insert.
 */
const IDEMPOTENCY_CONFLICT_SQLSTATE = "P0409";
const IDEMPOTENCY_CONFLICT_TOKEN = "STRENDEX_IDEMPOTENCY_CONFLICT";

/** Opaque, non-enumerable, 120 bits of entropy. */
export function generatePublicResultId(): string {
  const bytes = randomBytes(24);
  let out = "res_";
  for (let i = 0; i < 24; i++) {
    out += RESULT_ID_ALPHABET[bytes[i] % RESULT_ID_ALPHABET.length];
  }
  return out;
}

// --- Strict readers. Each one throws rather than guessing. ---------------------

function fail(field: string, why: string): never {
  // Field name and reason only: never the offending value.
  throw new RepositoryError(`Persisted field "${field}" ${why}.`);
}

function readString(row: Record<string, unknown>, field: string): string {
  const value = row[field];
  if (typeof value !== "string" || value.length === 0) {
    fail(field, "is missing or not a string");
  }
  return value;
}

function readEnum<T extends string>(
  row: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
): T {
  const value = readString(row, field);
  if (!(allowed as readonly string[]).includes(value)) {
    fail(field, "is not a recognised value");
  }
  return value as T;
}

function readBoundedNumber(
  row: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
): number {
  const raw = row[field];
  if (typeof raw !== "number" && typeof raw !== "string") {
    fail(field, "is missing or not numeric");
  }
  // Number("") and Number("   ") are 0, which would turn a blank column into a
  // perfectly valid-looking zero. Reject before coercion.
  if (typeof raw === "string" && raw.trim().length === 0) {
    fail(field, "is missing or not numeric");
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) fail(field, "is not a finite number");
  if (value < min || value > max) fail(field, "is outside its valid range");
  return value;
}

/** A quantity that must be strictly greater than zero, e.g. a lifted weight. */
function readPositiveNumber(
  row: Record<string, unknown>,
  field: string,
  max: number,
): number {
  const value = readBoundedNumber(row, field, 0, max);
  if (value <= 0) fail(field, "is not greater than zero");
  return value;
}

function readInteger(
  row: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
): number {
  const value = readBoundedNumber(row, field, min, max);
  if (!Number.isInteger(value)) fail(field, "is not an integer");
  return value;
}

function readTimestamp(row: Record<string, unknown>, field: string): string {
  const value = readString(row, field);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) fail(field, "is not a valid timestamp");
  return new Date(parsed).toISOString();
}

function readUuid(row: Record<string, unknown>, field: string): string {
  const value = readString(row, field);
  if (!UUID_PATTERN.test(value)) fail(field, "is not a valid UUID");
  return value.toLowerCase();
}

function readBoolean(row: Record<string, unknown>, field: string): boolean {
  const value = row[field];
  if (typeof value !== "boolean") fail(field, "is missing or not a boolean");
  return value;
}

/**
 * A dataset that cannot be read is a corrupt dataset, not a server bug: it maps
 * to DATASET_CORRUPT / 503 so the caller learns scoring is unavailable rather
 * than getting an opaque 500.
 */
function datasetCorrupt(detail: string): never {
  throw new ScoringError(
    "DATASET_CORRUPT",
    `The scoring dataset failed its integrity check (${detail}).`,
    "dataset",
  );
}

function readReferenceArray(value: unknown, field: string): number[] {
  if (!Array.isArray(value)) datasetCorrupt(`${field} is not an array`);

  // No filtering: a single bad member invalidates the whole population.
  return value.map((raw) => {
    const n =
      typeof raw === "number" || typeof raw === "string" ? Number(raw) : Number.NaN;
    if (
      !Number.isFinite(n) ||
      n < REFERENCE_VALUE_BOUNDS.min ||
      n > REFERENCE_VALUE_BOUNDS.max
    ) {
      datasetCorrupt(`${field} contains an invalid value`);
    }
    return n;
  });
}

function parsePersistedResult(row: Record<string, unknown>): PersistedResult {
  const publicResultId = readString(row, "public_result_id");
  if (!RESULT_ID_PATTERN.test(publicResultId)) {
    fail("public_result_id", "does not match the expected opaque id format");
  }

  return {
    publicResultId,
    calculatedAt: readTimestamp(row, "calculated_at"),
    hybridScore: readBoundedNumber(row, "hq_score", 0, 100),
    strengthIndex: readBoundedNumber(row, "strength_index", 0, 100),
    enduranceIndex: readBoundedNumber(row, "endurance_index", 0, 100),
    strengthPercentile: readBoundedNumber(row, "strength_percentile", 0, 100),
    endurancePercentile: readBoundedNumber(row, "endurance_percentile", 0, 100),
    // Checked against the central allowlists at RUNTIME. A cast at the call site
    // would only assert the type to the compiler; an unrecognised tier or
    // archetype coming back from Postgres is corrupt data and must fail closed.
    tier: readEnum(row, "tier", TIERS),
    archetype: readEnum(row, "archetype", ARCHETYPES),
    moderationStatus: readEnum(row, "status", MODERATION_STATUSES),
    visibility: readEnum(row, "visibility", VISIBILITIES),
    provenance: readEnum(row, "provenance", PROVENANCES),
    verificationStatus: readEnum(
      row,
      "verification_status",
      VERIFICATION_STATUSES,
    ),
    scoreVersion: readString(row, "score_version"),
    datasetVersionId: readUuid(row, "dataset_version_id"),
    datasetLabel: readString(row, "dataset_label"),
    datasetKind: readEnum(row, "dataset_kind", DATASET_KINDS),
    datasetSampleSize: readInteger(row, "dataset_sample_size", 0, 100_000_000),
    datasetConfidence: readEnum(
      row,
      "dataset_confidence",
      DATASET_CONFIDENCE_TIERS,
    ),
    // Read back from the stored row, not echoed from the attempted write, so a
    // caller can prove the raw submission was persisted intact. Bounded only by
    // ORIGINAL_WEIGHT_MAX: the unit system decides what a plausible range is.
    originalUnitSystem: readEnum(row, "original_unit_system", UNIT_SYSTEMS),
    originalBodyweight: readPositiveNumber(
      row,
      "original_bodyweight",
      ORIGINAL_WEIGHT_MAX,
    ),
    originalBench: readPositiveNumber(row, "original_bench", ORIGINAL_WEIGHT_MAX),
    originalSquat: readPositiveNumber(row, "original_squat", ORIGINAL_WEIGHT_MAX),
    originalDeadlift: readPositiveNumber(
      row,
      "original_deadlift",
      ORIGINAL_WEIGHT_MAX,
    ),
  };
}

/**
 * A saved result as an emailed results link reopens it: the persisted result
 * plus the inputs the calculator needs to redraw it. Read-only, fail closed,
 * and only for results that stored the athlete's sex (score version 3.0.0 on):
 * the calculator can't describe an older one without it.
 */
export type SavedResultForLink = {
  persisted: PersistedResult;
  athleteName: string;
  sex: Sex;
  runDistance: RunDistance;
  runSeconds: number;
};

export function parseSavedResultRow(row: Record<string, unknown>): SavedResultForLink {
  const persisted = parsePersistedResult(row);
  const athleteName = row.athlete_name;
  if (typeof athleteName !== "string") fail("athlete_name", "is missing or not a string");
  const runDistance = readString(row, "original_run_distance");
  if (!isRunDistance(runDistance)) fail("original_run_distance", "is not a recognised value");
  return {
    persisted,
    athleteName,
    sex: readEnum(row, "sex", SEXES),
    runDistance,
    runSeconds: readInteger(row, "original_run_seconds", 1, 200_000),
  };
}

const DATASET_COLUMNS =
  "id,label,kind,score_version,strength_reference,endurance_reference,eligible_sample_size,dataset_hash,confidence";

/**
 * The women's columns exist only once the 3.0.0 migration has been applied, so
 * they are asked for only by a version that needs them.
 */
function datasetColumns(scoreVersion: string | undefined): string {
  return splitBySex(scoreVersion)
    ? `${DATASET_COLUMNS},strength_reference_female,endurance_reference_female`
    : DATASET_COLUMNS;
}

function splitBySex(scoreVersion: string | undefined): boolean {
  return isScoreVersion(scoreVersion) && engineFor(scoreVersion).usesSex;
}

/**
 * Parse a scoring_dataset_versions row and prove its content still matches the
 * hash it was frozen with. Shared by the active-dataset and by-id loaders.
 */
function verifiedDataset(data: unknown): ScoringDatasetSnapshot {
  const row = data as Record<string, unknown>;

  // Every structural failure below is a corrupt dataset (503), not an
  // internal error (500) — including a row that simply cannot be read.
  let snapshot: ScoringDatasetSnapshot;
  try {
    const datasetHash = readString(row, "dataset_hash");
    if (!isSha256Hex(datasetHash)) {
      datasetCorrupt("malformed dataset hash");
    }

    snapshot = {
      datasetVersionId: readUuid(row, "id"),
      label: readString(row, "label"),
      kind: readEnum(row, "kind", DATASET_KINDS),
      scoreVersion: readString(row, "score_version"),
      strengthReference: readReferenceArray(
        row.strength_reference,
        "strength_reference",
      ),
      enduranceReference: readReferenceArray(
        row.endurance_reference,
        "endurance_reference",
      ),
      ...(splitBySex(readString(row, "score_version"))
        ? {
            female: {
              strengthReference: readReferenceArray(row.strength_reference_female, "strength_reference_female"),
              enduranceReference: readReferenceArray(row.endurance_reference_female, "endurance_reference_female"),
            },
          }
        : {}),
      eligibleSampleSize: readInteger(
        row,
        "eligible_sample_size",
        0,
        100_000_000,
      ),
      datasetHash,
      confidence: readEnum(row, "confidence", DATASET_CONFIDENCE_TIERS),
    };
  } catch (err) {
    if (err instanceof ScoringError) throw err;
    datasetCorrupt("malformed dataset row");
  }

  // Content verification: proves the stored population has not drifted
  // since it was frozen. Structural checks run in assertDatasetIntegrity.
  const expected = computeDatasetHash({
    scoreVersion: snapshot.scoreVersion,
    datasetKind: snapshot.kind,
    eligibleSampleSize: snapshot.eligibleSampleSize,
    strengthReference: snapshot.strengthReference,
    enduranceReference: snapshot.enduranceReference,
    female: snapshot.female,
  });

  if (expected !== snapshot.datasetHash) {
    throw new ScoringError(
      "DATASET_CORRUPT",
      "The scoring dataset failed its integrity check (hash mismatch).",
      "dataset",
    );
  }

  return snapshot;
}

/**
 * The leaderboard eligibility filter — the ONLY place it is written as a query.
 * Mirrors isLeaderboardEligible in lib/leaderboard.ts: approved, public, and
 * BOTH the dataset version and the score version match. Legacy rows (NULL
 * dataset version) can never match an equality filter.
 */
type Filterable = {
  eq(column: string, value: unknown): Filterable;
  not(column: string, operator: string, value: unknown): Filterable;
};

function scopedToLeaderboard<Q>(query: Q, scope: LeaderboardScope): Q {
  return (query as unknown as Filterable)
    .eq("dataset_version_id", scope.datasetVersionId)
    .eq("score_version", scope.scoreVersion)
    .eq("status", "approved")
    .eq("visibility", "public")
    .not("hq_score", "is", null) as unknown as Q;
}

/** The only columns the public leaderboard ever reads. */
const LEADERBOARD_COLUMNS = "id,athlete_name,hq_score,tier,archetype,created_at";

/**
 * The first `limit` ranked results plus the exact size of the WHOLE eligible
 * population. Ordered like compareLeaderboardRows so the page boundary is
 * deterministic. Fails closed on any unreadable row or count.
 */
export async function loadLeaderboardPage(
  supabase: SupabaseClient,
  scope: LeaderboardScope,
  limit: number = LEADERBOARD_PAGE_SIZE,
): Promise<{ total: number; rows: LeaderboardSourceRow[] }> {
  const { data, error, count } = await scopedToLeaderboard(
    supabase.from("submissions").select(LEADERBOARD_COLUMNS, { count: "exact" }),
    scope,
  )
    .order("hq_score", { ascending: false })
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(limit);

  if (error) {
    throw new RepositoryError("Failed to load the leaderboard.", error);
  }

  const list = (data ?? []) as Record<string, unknown>[];
  if (typeof count !== "number" || !Number.isInteger(count) || count < list.length) {
    throw new RepositoryError("Leaderboard count was not returned.");
  }
  // Fewer rows than both the page size and the population means an API row
  // limit truncated the page. Fail closed rather than render a short board.
  if (list.length < Math.min(limit, count)) {
    throw new RepositoryError("Leaderboard page was truncated.");
  }

  return {
    total: count,
    rows: list.map((row) => ({
      id: readString(row, "id"),
      name:
        typeof row.athlete_name === "string" && row.athlete_name.trim().length >= 2
          ? row.athlete_name.trim()
          : "Anonymous Athlete",
      score: readBoundedNumber(row, "hq_score", 0, 100),
      tier: readEnum(row, "tier", TIERS),
      archetype: readEnum(row, "archetype", ARCHETYPES),
      createdAt: readTimestamp(row, "created_at"),
    })),
  };
}

function isIdempotencyConflict(error: {
  code?: string | null;
  message?: string | null;
}): boolean {
  return (
    error.code === IDEMPOTENCY_CONFLICT_SQLSTATE ||
    (typeof error.message === "string" &&
      error.message.includes(IDEMPOTENCY_CONFLICT_TOKEN))
  );
}

export function createSupabaseScoreRepository(
  supabase: SupabaseClient,
): ScoreRepository {
  return {
    async loadActiveDataset(scoreVersion) {
      const { data, error } = await supabase
        .from("scoring_dataset_versions")
        .select(datasetColumns(scoreVersion))
        .eq("score_version", scoreVersion)
        .eq("lifecycle", "active")
        .eq("frozen", true)
        .limit(1)
        .maybeSingle();

      if (error) {
        throw new RepositoryError("Failed to load active dataset.", error);
      }
      if (!data) return null;
      return verifiedDataset(data);
    },

    async loadDatasetVersion(datasetVersionId, scoreVersion) {
      // Not a UUID: it cannot name a dataset, and must not reach the query.
      if (!UUID_PATTERN.test(datasetVersionId)) return null;

      const { data, error } = await supabase
        .from("scoring_dataset_versions")
        .select(datasetColumns(scoreVersion))
        .eq("id", datasetVersionId)
        .eq("frozen", true)
        .in("lifecycle", ["active", "retired"])
        .limit(1)
        .maybeSingle();

      if (error) {
        throw new RepositoryError("Failed to load dataset version.", error);
      }
      if (!data) return null;
      return verifiedDataset(data);
    },

    async persistResult(input) {
      const { data, error } = await supabase.rpc("score_result_insert", {
        p_payload: {
          idempotency_key: input.idempotencyKey,
          request_fingerprint: input.requestFingerprint,
          public_result_id: input.publicResultId,
          athlete_name: input.athleteName,
          // Sent only when the score version asks for it.
          ...(input.sex === undefined ? {} : { sex: input.sex }),
          bodyweight: input.bodyweightKg,
          bench: input.benchKg,
          squat: input.squatKg,
          deadlift: input.deadliftKg,
          total_lift: input.totalLiftKg,
          strength_ratio: input.strengthRatio,
          strength_index: input.strengthIndex,
          endurance_index: input.enduranceIndex,
          strength_percentile: input.strengthPercentile,
          endurance_percentile: input.endurancePercentile,
          hq_score: input.hybridScore,
          tier: input.tier,
          archetype: input.archetype,
          status: input.moderationStatus,
          visibility: input.visibility,
          provenance: input.provenance,
          verification_status: input.verificationStatus,
          score_version: input.scoreVersion,
          dataset_version_id: input.datasetVersionId,
          dataset_label: input.datasetLabel,
          dataset_kind: input.datasetKind,
          dataset_sample_size: input.datasetSampleSize,
          dataset_confidence: input.datasetConfidence,
          calculated_at: input.calculatedAt,
          original_unit_system: input.originalUnitSystem,
          original_run_distance: input.originalRunDistance,
          original_run_seconds: input.originalRunSeconds,
          // Verbatim, in the athlete's own unit system. Not converted, not
          // rounded, and never derived from the *_kg fields above.
          original_bodyweight: input.originalBodyweight,
          original_bench: input.originalBench,
          original_squat: input.originalSquat,
          original_deadlift: input.originalDeadlift,
          canonical_endurance_seconds: input.canonicalEnduranceSeconds,
          endurance_seconds: input.canonicalEnduranceSeconds,
        },
      });

      if (error) {
        if (isIdempotencyConflict(error)) {
          throw new ScoringError(
            "IDEMPOTENCY_CONFLICT",
            "This idempotency key was already used for a different submission.",
            "idempotency_key",
          );
        }
        throw new RepositoryError("Failed to persist result.", error);
      }

      if (typeof data !== "object" || data === null || Array.isArray(data)) {
        throw new RepositoryError("Persisted result was not returned.");
      }

      const row = data as Record<string, unknown>;

      // The saved row is authoritative. On a replay this is the ORIGINAL
      // result, not the one we just tried to write.
      return {
        result: parsePersistedResult(row),
        replayed: readBoolean(row, "replayed"),
      };
    },

    async loadPlacement(scope, score) {
      // One statement, one snapshot: both counts are computed together by
      // public.leaderboard_placement (migration 20260929_04), whose WHERE
      // clause is the same eligibility rule as scopedToLeaderboard.
      const { data, error } = await supabase.rpc("leaderboard_placement", {
        p_dataset_version_id: scope.datasetVersionId,
        p_score_version: scope.scoreVersion,
        p_score: score,
      });
      if (error) {
        throw new RepositoryError("Failed to load placement.", error);
      }
      if (typeof data !== "object" || data === null || Array.isArray(data)) {
        throw new RepositoryError("Placement counts were not returned.");
      }
      const counts = data as Record<string, unknown>;
      const higher = readInteger(counts, "higher", 0, Number.MAX_SAFE_INTEGER);
      const total = readInteger(counts, "total", 0, Number.MAX_SAFE_INTEGER);

      // Within one snapshot an eligible result is counted in `total` and not
      // in `higher`, so total >= higher + 1. Anything less means the saved
      // result was not eligible in that snapshot: no placement.
      if (higher + 1 > total) return null;
      return placementFromCounts(higher, total);
    },
  };
}
