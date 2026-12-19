// The stored shape of a Performance Blueprint v2 report. Pure types plus a
// shape check — safe to import from client and server.
//
// A v2 report carries the engine's TrainingPlan (every number), a small
// `aiText` object (three short texts from the model, or the code-written
// template when the model gave none; a null field is hidden),
// and the server-owned score facts the old format also carried. The old
// (ar-v11) AthleteReviewResponse has no `format` field and still renders with
// ReportView.

import type {
  AssessmentAnswers,
  AthleteReviewComputed,
  AthleteReviewDiagnosis,
  AthleteReviewResponse,
  Scenario,
} from "@/lib/athleteReview/types";
import type { TrainingPlan } from "./types";

export const BLUEPRINT_V2_FORMAT = "blueprint_v2" as const;

/**
 * The written text of a v2 report. Null fields are not shown. The model writes
 * `opening`; the template writes `summary` and `why`. The lead is always code.
 */
export type BlueprintAiText = {
  /** Bold lead of the summary sentence: "A strong lifter who runs well." */
  summaryLead: string | null;
  /** The rest of the summary sentence (template). */
  summary: string | null;
  /** "Why the plan is built this way" paragraph (template). */
  why: string | null;
  /** The model's opening passage, three or four paragraphs. Absent from older reports. */
  opening?: string[] | null;
};

/**
 * Only the answers the report reads. Older orders also hold notes the athlete
 * typed, which are never copied here.
 */
export type RecoveryAnswers = Pick<AssessmentAnswers, "sleepHours" | "sleepQuality" | "stress" | "recovery">;

/**
 * Where the three texts came from: the model, or the code-written template
 * used when the model gave no usable text. Either way every number is the
 * engine's.
 */
export type AiTextSource = "model" | "template";

export type BlueprintV2Meta = AthleteReviewResponse["meta"] & { aiTextSource: AiTextSource };

export type BlueprintV2Result = {
  format: typeof BLUEPRINT_V2_FORMAT;
  plan: TrainingPlan;
  aiText: BlueprintAiText;
  computed: AthleteReviewComputed;
  diagnosis: AthleteReviewDiagnosis;
  scenarios: Scenario[];
  recoveryAnswers: RecoveryAnswers;
  meta: BlueprintV2Meta;
};

/** Either report format the delivery page can render. */
export type BlueprintResult = AthleteReviewResponse | BlueprintV2Result;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTextOrNull = (v: unknown) => v === null || typeof v === "string";
const isOpening = (v: unknown) =>
  v === undefined || v === null || (Array.isArray(v) && v.length > 0 && v.length <= 6 && v.every((p) => typeof p === "string"));

/** Enough of a v2 report to render it. The server validated the rest. */
export function isBlueprintV2Result(value: unknown): value is BlueprintV2Result {
  return (
    isRecord(value) &&
    value.format === BLUEPRINT_V2_FORMAT &&
    isRecord(value.plan) &&
    value.plan.version === 1 &&
    Array.isArray(value.plan.weeks) &&
    isRecord(value.plan.units) &&
    (value.plan.units.weightDefault === "kg" || value.plan.units.weightDefault === "lb") &&
    isRecord(value.aiText) &&
    isTextOrNull(value.aiText.summaryLead) &&
    isTextOrNull(value.aiText.summary) &&
    isTextOrNull(value.aiText.why) &&
    isOpening(value.aiText.opening) &&
    isRecord(value.computed) &&
    isRecord(value.diagnosis) &&
    Array.isArray(value.scenarios) &&
    isRecord(value.recoveryAnswers)
  );
}

/**
 * A stored report in either format, enough to render it: a v2 report, or an
 * original (ar-v11) report, which has no `format` field.
 */
export function isRenderableResult(value: unknown): value is BlueprintResult {
  if (isBlueprintV2Result(value)) return true;
  return (
    isRecord(value) &&
    value.format === undefined &&
    isRecord(value.report) &&
    isRecord(value.computed) &&
    isRecord(value.diagnosis) &&
    Array.isArray(value.scenarios)
  );
}
