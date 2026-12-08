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

/** The only AI-written text in a v2 report. Null fields are not shown. */
export type BlueprintAiText = {
  /** Bold lead of the summary sentence: "A strong lifter who runs well." */
  summaryLead: string | null;
  /** The rest of the summary sentence. */
  summary: string | null;
  /** "Why the plan is built this way" paragraph. */
  why: string | null;
};

/**
 * Only the answers the report reads. The full questionnaire holds free text
 * (injury note, "what's holding you back") that the page never needs.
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
