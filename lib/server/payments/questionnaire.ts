// The questionnaire a Performance Blueprint is bought with, validated by the
// same Group 1 and Group 2 rules the review route uses, then frozen.
//
// Only validated fields are kept: the benchmark and the answers. No name, email
// or IP. The optional free-text answers (injuryNote, holdingBack) are kept
// because the report needs them; they are length-limited and cleaned by
// validateAnswers. None of this goes to Stripe, URLs or logs.

import { validateBenchmark, type ValidatedBenchmark } from "@/lib/athleteReview/benchmarkValidation";
import { validateAnswers, withoutRetiredAnswers } from "@/lib/athleteReview/questions";
import type { AssessmentAnswers } from "@/lib/athleteReview/types";

/** 1: score version 2.0.0, no sex. 2: a benchmark that carries sex. Both stay readable for ever. */
export const SNAPSHOT_SCHEMA_VERSION = 1;
export const SNAPSHOT_SCHEMA_VERSION_WITH_SEX = 2;

export type BlueprintSnapshot = {
  benchmark: ValidatedBenchmark;
  answers: AssessmentAnswers;
};

export type SnapshotResult =
  | { ok: true; snapshot: BlueprintSnapshot; canonical: string }
  | { ok: false; code: "INVALID_BENCHMARK" | "RECALCULATE" | "INVALID_ANSWERS"; message: string };

export function snapshotSchemaVersion(snapshot: BlueprintSnapshot): number {
  return snapshot.benchmark.sex === undefined ? SNAPSHOT_SCHEMA_VERSION : SNAPSHOT_SCHEMA_VERSION_WITH_SEX;
}

/** JSON with sorted keys and no undefined values: the same input always gives the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function buildSnapshot(benchmarkRaw: unknown, answersRaw: unknown): SnapshotResult {
  const benchmark = validateBenchmark(benchmarkRaw);
  if (!benchmark.ok) {
    return {
      ok: false,
      code: benchmark.recalculate ? "RECALCULATE" : "INVALID_BENCHMARK",
      message: benchmark.error,
    };
  }
  const answers = validateAnswers(answersRaw);
  if (!answers.ok) return { ok: false, code: "INVALID_ANSWERS", message: answers.error };

  const snapshot: BlueprintSnapshot = { benchmark: benchmark.benchmark, answers: answers.answers };
  // Round-trip so the stored object is exactly what the fingerprint covers.
  const canonical = canonicalJson(snapshot);
  return { ok: true, snapshot: JSON.parse(canonical) as BlueprintSnapshot, canonical };
}

/**
 * A stored snapshot, read back for generation. It goes through the same rules it
 * was sold under and must come out identical, so a report can never be built
 * from anything but exactly what was frozen. The one exception is a question
 * since retired: its answer is ignored, and the stored row is left alone. Null
 * means it did not: the rules changed under a paid order, or the row is not what
 * this code stored.
 */
export function readStoredSnapshot(version: unknown, stored: unknown): BlueprintSnapshot | null {
  if (version !== SNAPSHOT_SCHEMA_VERSION && version !== SNAPSHOT_SCHEMA_VERSION_WITH_SEX) return null;
  if (!isRecord(stored) || !isRecord(stored.benchmark) || !isRecord(stored.answers)) return null;

  const b = stored.benchmark;
  const run = isRecord(b.run) ? b.run : null;
  const rebuilt = buildSnapshot(
    {
      ...(b.sex === undefined ? {} : { sex: b.sex }),
      bodyweight_kg: b.bodyweightKg,
      bench_kg: b.benchKg,
      squat_kg: b.squatKg,
      deadlift_kg: b.deadliftKg,
      endurance_seconds: b.enduranceSeconds,
      run_distance: run?.distance ?? null,
      run_seconds: run?.seconds ?? null,
      unit_system: b.unitSystem,
      dataset_version_id: b.datasetVersionId,
      score_version: b.scoreVersion,
    },
    stored.answers,
  );
  const expected = canonicalJson({ ...stored, answers: withoutRetiredAnswers(stored.answers) });
  return rebuilt.ok && rebuilt.canonical === expected && snapshotSchemaVersion(rebuilt.snapshot) === version
    ? rebuilt.snapshot
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
