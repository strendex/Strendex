// The questionnaire a Performance Blueprint is bought with, validated by the
// same Group 1 and Group 2 rules the review route uses, then frozen.
//
// Only validated fields are kept: the benchmark and the answers. No name, email
// or IP. The optional free-text answers (injuryNote, holdingBack) are kept
// because the report needs them; they are length-limited and cleaned by
// validateAnswers. None of this goes to Stripe, URLs or logs.

import { validateBenchmark, type ValidatedBenchmark } from "@/lib/athleteReview/benchmarkValidation";
import { validateAnswers } from "@/lib/athleteReview/questions";
import type { AssessmentAnswers } from "@/lib/athleteReview/types";

export const SNAPSHOT_SCHEMA_VERSION = 1;

export type BlueprintSnapshot = {
  benchmark: ValidatedBenchmark;
  answers: AssessmentAnswers;
};

export type SnapshotResult =
  | { ok: true; snapshot: BlueprintSnapshot; canonical: string }
  | { ok: false; code: "INVALID_BENCHMARK" | "RECALCULATE" | "INVALID_ANSWERS"; message: string };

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
