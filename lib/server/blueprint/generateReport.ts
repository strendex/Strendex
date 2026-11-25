// Building one Performance Blueprint: canonical score and deterministic
// scenarios from lib/scoring, interpretation from OpenAI (strict JSON schema).
//
// This is the Group 2 pipeline, moved out of the retired POST /api/athlete-review.
// The prompt, schema, validation and model settings are unchanged. It holds no
// payment logic: lib/server/blueprint/delivery.ts decides whether it may run.
//
// Every number comes from the frozen scoring_dataset_versions row the saved
// result was scored against, never from a live query and never from whichever
// dataset is active now.

import OpenAI from "openai";

import { computeScore, type ScoringDataset } from "@/lib/scoring";
import { SCORE_VERSION, ScoringError, assertDatasetUsable } from "@/lib/scoring/core";
import { diagnose } from "@/lib/athleteReview/diagnosis";
import type { ReviewModelSettings } from "@/lib/athleteReview/modelSettings";
import { planLimits, type PlanLimits } from "@/lib/athleteReview/planLimits";
import { buildAthleteReviewInput } from "@/lib/athleteReview/prompt";
import { retestPlanFor } from "@/lib/athleteReview/coachingContext";
import { REPORT_JSON_SCHEMA, REPORT_PROMPT_VERSION, validateReport } from "@/lib/athleteReview/reportSchema";
import { computeScenarios } from "@/lib/athleteReview/scenarios";
import type { AthleteReviewResponse } from "@/lib/athleteReview/types";
import type { BlueprintSnapshot } from "@/lib/server/payments/questionnaire";
import type { ScoreRepository } from "@/lib/server/scoreRepository";

/**
 * Every score version a Blueprint has been sold against. A paid order keeps its
 * version for ever, so before SCORE_VERSION changes, the new version must be
 * added here AND prepareBlueprint must still score every older one:
 * tests/blueprintDelivery.test.ts fails until it does. Checkout refuses to sell
 * a version that is not listed. Never remove an entry.
 */
export const SOLD_SCORE_VERSIONS: readonly string[] = ["2.0.0"];

type DatasetLoader = Pick<ScoreRepository, "loadDatasetVersion">;

export type PreparedBlueprint = {
  prompt: { system: string; user: string };
  limits: PlanLimits;
  retest: ReturnType<typeof retestPlanFor>;
  facts: Pick<AthleteReviewResponse, "scenarios" | "computed" | "diagnosis">;
  datasetVersionId: string;
  scoreVersion: string;
};

export type PrepareFailure =
  /** Sold against a score version this code cannot reproduce. */
  | "score_version_unsupported"
  /** The dataset is not there, or is a draft. */
  | "dataset_missing"
  /** The dataset is there but must not be scored against. */
  | "dataset_unusable";

/**
 * Everything before the model: no AI, no cost, the same answer every time.
 * Checkout runs it too, so nothing that cannot be generated is ever sold.
 * A database failure throws: it says nothing about the questionnaire.
 */
export async function prepareBlueprint(
  snapshot: BlueprintSnapshot,
  datasets: DatasetLoader,
): Promise<{ ok: true; prepared: PreparedBlueprint } | { ok: false; code: PrepareFailure }> {
  const { benchmark, answers } = snapshot;

  if (benchmark.scoreVersion !== SCORE_VERSION || !SOLD_SCORE_VERSIONS.includes(benchmark.scoreVersion)) {
    return { ok: false, code: "score_version_unsupported" };
  }

  let dataset: ScoringDataset;
  let datasetVersionId: string;
  try {
    const frozen = await datasets.loadDatasetVersion(benchmark.datasetVersionId);
    if (!frozen || frozen.scoreVersion !== benchmark.scoreVersion) return { ok: false, code: "dataset_missing" };

    // The same usability gate the canonical scorer applies: computeScore below
    // would otherwise fall back to a raw index on an undersized population.
    assertDatasetUsable(frozen);
    datasetVersionId = frozen.datasetVersionId;
    dataset = { strengthScores: frozen.strengthReference, enduranceScores: frozen.enduranceReference };
  } catch (error: unknown) {
    if (error instanceof ScoringError) return { ok: false, code: "dataset_unusable" };
    throw error;
  }

  const input = {
    bodyweightKg: benchmark.bodyweightKg,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
    enduranceSeconds: benchmark.enduranceSeconds,
  };
  const computed = computeScore(input, dataset);
  const scenarios = computeScenarios({
    input,
    dataset,
    current: computed,
    primaryGoal: answers.primaryGoal,
    priorityLift: answers.priorityLift,
  });

  // The report's numeric findings, from the canonical score and scenarios only.
  // Rendered as-is; the model explains them and cannot change them.
  const diagnosis = diagnose(computed, scenarios, {
    unitSystem: benchmark.unitSystem,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
    run: benchmark.run,
  });

  const limits = planLimits(answers);
  return {
    ok: true,
    prepared: {
      prompt: buildAthleteReviewInput({
        computed,
        benchmark: input,
        scenarios,
        diagnosis,
        answers,
        unitSystem: benchmark.unitSystem,
        run: benchmark.run,
      }),
      limits,
      // What the retest measures is Strendex's, from the athlete's own benchmark.
      retest: retestPlanFor(answers, limits, diagnosis.benchmark),
      facts: {
        scenarios,
        computed: {
          hq: computed.hq,
          tier: computed.tier,
          archetype: computed.archetype,
          strengthIndex: computed.strengthIndex,
          enduranceIndex: computed.enduranceIndex,
          strengthPercentile: computed.strengthPercentile,
          endurancePercentile: computed.endurancePercentile,
        },
        diagnosis,
      },
      datasetVersionId,
      scoreVersion: benchmark.scoreVersion,
    },
  };
}

/**
 * Whether checkout may sell this questionnaire. False when recalculating the
 * score would help. A broken dataset is our problem, not the customer's, so like
 * a database failure it throws.
 */
export async function canSellBlueprint(snapshot: BlueprintSnapshot, datasets: DatasetLoader): Promise<boolean> {
  const result = await prepareBlueprint(snapshot, datasets);
  if (!result.ok && result.code === "dataset_unusable") throw new Error("dataset unusable");
  return result.ok;
}

export type ModelUsage = { inputTokens: number; outputTokens: number };

export type ModelOutcome =
  | { ok: true; response: AthleteReviewResponse; usage: ModelUsage }
  | {
      ok: false;
      /** A fixed code: never provider text. */
      code: string;
      /** For report_invalid: which fixed validation rule refused it. */
      reason?: string;
      /** False only when the provider refused the request, so nothing was billed. */
      counted: boolean;
      /** How long before another attempt is worth making. */
      retryAfterSeconds: number;
      usage: ModelUsage;
    };

const NO_USAGE: ModelUsage = { inputTokens: 0, outputTokens: 0 };
const AFTER_OUTAGE_SECONDS = 120;
const AFTER_REFUSAL_SECONDS = 600;

/**
 * Exactly one OpenAI request. SDK retries are off and nothing here retries: a
 * timeout or error may still have been billed, and a retry would be a second
 * paid call. `signal` is the caller's hard deadline.
 */
export async function writeReport(
  prepared: PreparedBlueprint,
  options: { apiKey: string; settings: ReviewModelSettings; signal?: AbortSignal },
): Promise<ModelOutcome> {
  const { settings } = options;
  const openai = new OpenAI({ apiKey: options.apiKey, maxRetries: 0, timeout: settings.timeoutMs });

  let resp: OpenAI.Responses.Response;
  try {
    resp = await openai.responses.create(
      {
        model: settings.model,
        input: [
          { role: "system", content: prepared.prompt.system },
          { role: "user", content: prepared.prompt.user },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "athlete_review_report",
            strict: true,
            schema: REPORT_JSON_SCHEMA as unknown as Record<string, unknown>,
          },
        },
        ...(settings.reasoning ? { reasoning: settings.reasoning } : {}),
        max_output_tokens: settings.maxOutputTokens,
        store: false,
      },
      { signal: options.signal },
    );
  } catch (error: unknown) {
    return failedRequest(error);
  }

  const usage: ModelUsage = {
    inputTokens: tokenCount(resp.usage?.input_tokens),
    outputTokens: tokenCount(resp.usage?.output_tokens),
  };
  // A reply arrived, so it was paid for, whatever is wrong with it.
  const unusable = (code: string, reason?: string): ModelOutcome => ({
    ok: false, code, reason, counted: true, retryAfterSeconds: 0, usage,
  });

  if (resp.status === "incomplete") return unusable("incomplete");
  const text = typeof resp.output_text === "string" ? resp.output_text : "";
  if (!text) return unusable("empty_or_refused");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return unusable("invalid_json");
  }

  const result = validateReport(parsed, {
    limits: prepared.limits,
    focus: prepared.facts.diagnosis.bestFit?.id ?? null,
    retest: prepared.retest,
  });
  // `error` is a fixed validation code (REPORT_ERROR_CODES), never the model's
  // text or anything the athlete entered.
  if (!result.ok) return unusable("report_invalid", result.error);

  return {
    ok: true,
    usage,
    response: {
      report: result.report,
      ...prepared.facts,
      meta: {
        model: settings.model,
        promptVersion: REPORT_PROMPT_VERSION,
        datasetVersionId: prepared.datasetVersionId,
        scoreVersion: prepared.scoreVersion,
      },
    },
  };
}

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** Provider error details are never kept: a status or a class of failure only. */
function failedRequest(error: unknown): ModelOutcome {
  const status = error instanceof OpenAI.APIError && typeof error.status === "number" ? error.status : null;

  // A 4xx answer means the request was refused before any model ran. 408 is the
  // exception: it can arrive after work began.
  if (status !== null && status >= 400 && status < 500 && status !== 408) {
    const overloaded = status === 429 && (error as { code?: unknown }).code !== "insufficient_quota";
    return {
      ok: false,
      code: `openai_${status}`,
      counted: false,
      retryAfterSeconds: overloaded ? AFTER_OUTAGE_SECONDS : AFTER_REFUSAL_SECONDS,
      usage: NO_USAGE,
    };
  }
  const timedOut = error instanceof OpenAI.APIConnectionTimeoutError || error instanceof OpenAI.APIUserAbortError;
  return {
    ok: false,
    code: status !== null ? `openai_${status}` : timedOut ? "openai_timeout" : "openai_unreachable",
    counted: true,
    retryAfterSeconds: AFTER_OUTAGE_SECONDS,
    usage: NO_USAGE,
  };
}
