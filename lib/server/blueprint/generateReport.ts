// Building one Performance Blueprint v2: canonical score and deterministic
// scenarios from lib/scoring, the eight-week plan from the plan engine
// (lib/blueprint), and one opening passage from OpenAI (strict JSON schema),
// checked by lib/blueprint/aiText/validate.ts. Every number in the report is
// the engine's; the model only explains.
//
// It holds no payment logic and no retry policy: lib/server/blueprint/delivery.ts
// decides whether, and how often, writeAiText runs, and when the code-written
// template text is used instead.
//
// Every number comes from the frozen scoring_dataset_versions row the saved
// result was scored against, never from a live query and never from whichever
// dataset is active now.

import OpenAI from "openai";

import { computeScore, type ScoringDataset } from "@/lib/scoring";
import { ScoringError, assertDatasetUsable, isScoreVersion, referenceFor } from "@/lib/scoring/core";
import { diagnose } from "@/lib/athleteReview/diagnosis";
import type { AiTextModelSettings } from "@/lib/athleteReview/modelSettings";
import { computeScenarios } from "@/lib/athleteReview/scenarios";
import type { AthleteReviewComputed, AthleteReviewDiagnosis, Scenario } from "@/lib/athleteReview/types";
import { aiTextFacts, type AiTextFacts } from "@/lib/blueprint/aiText/facts";
import { AI_TEXT_JSON_SCHEMA, AI_TEXT_PROMPT_VERSION, buildAiTextInput } from "@/lib/blueprint/aiText/prompt";
import { summaryLeadFor } from "@/lib/blueprint/aiText/lead";
import { validateOpening } from "@/lib/blueprint/aiText/validate";
import {
  BLUEPRINT_V2_FORMAT,
  type AiTextSource,
  type BlueprintAiText,
  type BlueprintV2Result,
  type RecoveryAnswers,
} from "@/lib/blueprint/reportTypes";
import { buildTrainingPlan } from "@/lib/blueprint/trainingPlan";
import type { PlanInput, TrainingPlan } from "@/lib/blueprint/types";
import type { BlueprintSnapshot } from "@/lib/server/payments/questionnaire";
import type { ScoreRepository } from "@/lib/server/scoreRepository";

/**
 * Every score version a Blueprint has been sold against. A paid order keeps its
 * version for ever, so before SCORE_VERSION changes, the new version must be
 * added here AND prepareBlueprint must still score every older one:
 * tests/blueprintDelivery.test.ts fails until it does. Checkout refuses to sell
 * a version that is not listed. Never remove an entry.
 */
export const SOLD_SCORE_VERSIONS: readonly string[] = ["2.0.0", "3.0.0"];

type DatasetLoader = Pick<ScoreRepository, "loadDatasetVersion">;

export type PreparedBlueprint = {
  plan: TrainingPlan;
  /** What the model is told, and what the template is written from. */
  facts: AiTextFacts;
  prompt: { system: string; user: string };
  computed: AthleteReviewComputed;
  diagnosis: AthleteReviewDiagnosis;
  scenarios: Scenario[];
  recoveryAnswers: RecoveryAnswers;
  datasetVersionId: string;
  scoreVersion: string;
};

export type PrepareFailure =
  /** Sold against a score version this code cannot reproduce. */
  | "score_version_unsupported"
  /** The dataset is not there, or is a draft. */
  | "dataset_missing"
  /** The dataset is there but must not be scored against. */
  | "dataset_unusable"
  /** The plan engine could not build a plan: a fault in our code. */
  | "plan_failed";

/**
 * Everything before the model: no AI, no cost, the same answer every time.
 * Checkout runs it too, so nothing that cannot be generated is ever sold.
 * A database failure throws: it says nothing about the questionnaire.
 */
export async function prepareBlueprint(
  snapshot: BlueprintSnapshot,
  datasets: DatasetLoader,
  buildPlan: (input: PlanInput) => TrainingPlan = buildTrainingPlan,
): Promise<{ ok: true; prepared: PreparedBlueprint } | { ok: false; code: PrepareFailure }> {
  const { benchmark, answers } = snapshot;

  // The order's own version, whichever one the site uses now.
  const version = benchmark.scoreVersion;
  if (!isScoreVersion(version) || !SOLD_SCORE_VERSIONS.includes(version)) {
    return { ok: false, code: "score_version_unsupported" };
  }

  let dataset: ScoringDataset;
  let datasetVersionId: string;
  try {
    const frozen = await datasets.loadDatasetVersion(benchmark.datasetVersionId, version);
    if (!frozen || frozen.scoreVersion !== benchmark.scoreVersion) return { ok: false, code: "dataset_missing" };

    // The same usability gate the canonical scorer applies: computeScore below
    // would otherwise fall back to a raw index on an undersized population.
    assertDatasetUsable(frozen, version);
    datasetVersionId = frozen.datasetVersionId;
    const reference = referenceFor(frozen, benchmark.sex);
    dataset = { strengthScores: reference.strength, enduranceScores: reference.endurance };
  } catch (error: unknown) {
    if (error instanceof ScoringError) return { ok: false, code: "dataset_unusable" };
    throw error;
  }

  const input = {
    sex: benchmark.sex,
    bodyweightKg: benchmark.bodyweightKg,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
    enduranceSeconds: benchmark.enduranceSeconds,
  };
  const computed = computeScore(input, dataset, version);
  const scenarios = computeScenarios({
    input,
    dataset,
    current: computed,
    primaryGoal: answers.primaryGoal,
    priorityLift: answers.priorityLift,
    version,
  });

  // The report's numeric findings, from the canonical score and scenarios only.
  // Rendered as-is; the model explains them and cannot change them.
  const diagnosis = diagnose(computed, scenarios, {
    unitSystem: benchmark.unitSystem,
    benchKg: benchmark.benchKg,
    squatKg: benchmark.squatKg,
    deadliftKg: benchmark.deadliftKg,
    run: benchmark.run,
    scoreVersion: version,
  });

  const computedFacts: AthleteReviewComputed = {
    hq: computed.hq,
    tier: computed.tier,
    archetype: computed.archetype,
    strengthIndex: computed.strengthIndex,
    enduranceIndex: computed.enduranceIndex,
    strengthPercentile: computed.strengthPercentile,
    endurancePercentile: computed.endurancePercentile,
  };

  // The plan engine is pure and cannot fail on a valid snapshot; if it does,
  // that is our fault, and nothing is sent anywhere.
  let plan: TrainingPlan;
  try {
    plan = buildPlan({ snapshot, diagnosis, scenarios });
  } catch {
    return { ok: false, code: "plan_failed" };
  }
  const facts = aiTextFacts(plan, diagnosis, answers);

  return {
    ok: true,
    prepared: {
      plan,
      facts,
      prompt: buildAiTextInput(facts),
      computed: computedFacts,
      diagnosis,
      scenarios,
      // Only what the report reads: never the free-text answers.
      recoveryAnswers: {
        sleepHours: answers.sleepHours,
        sleepQuality: answers.sleepQuality,
        stress: answers.stress,
        recovery: answers.recovery,
      },
      datasetVersionId,
      scoreVersion: benchmark.scoreVersion,
    },
  };
}

/**
 * Whether checkout may sell this questionnaire. False when recalculating the
 * score would help. A broken dataset or a plan the engine cannot build is our
 * problem, not the customer's, so like a database failure it throws.
 */
export async function canSellBlueprint(snapshot: BlueprintSnapshot, datasets: DatasetLoader): Promise<boolean> {
  const result = await prepareBlueprint(snapshot, datasets);
  if (!result.ok && result.code === "dataset_unusable") throw new Error("dataset unusable");
  if (!result.ok && result.code === "plan_failed") throw new Error("plan failed");
  return result.ok;
}

export type ModelUsage = { inputTokens: number; outputTokens: number };

export type AiTextOutcome =
  | { ok: true; aiText: BlueprintAiText; usage: ModelUsage }
  | {
      ok: false;
      /** A fixed code: never provider text. */
      code: string;
      /** For text_invalid: which fixed validation rule refused it. */
      reason?: string;
      /**
       * The provider refused the request (a 4xx other than 408): asking again
       * would fail the same way, and nothing was billed.
       */
      refused: boolean;
      usage: ModelUsage;
    };

const NO_USAGE: ModelUsage = { inputTokens: 0, outputTokens: 0 };

/**
 * Exactly one OpenAI request. SDK retries are off and nothing here retries: a
 * timeout or error may still have been billed. `signal` is the caller's hard
 * deadline.
 */
export async function writeAiText(
  prepared: PreparedBlueprint,
  options: { apiKey: string; settings: AiTextModelSettings; signal?: AbortSignal },
): Promise<AiTextOutcome> {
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
            name: "blueprint_ai_text",
            strict: true,
            schema: AI_TEXT_JSON_SCHEMA as unknown as Record<string, unknown>,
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
  const unusable = (code: string, reason?: string): AiTextOutcome => ({ ok: false, code, reason, refused: false, usage });

  if (resp.status === "incomplete") return unusable("incomplete");
  const text = typeof resp.output_text === "string" ? resp.output_text : "";
  if (!text) return unusable("empty_or_refused");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return unusable("invalid_json");
  }

  // `error` is a fixed code (AI_TEXT_ERROR_CODES), never the model's text.
  const result = validateOpening(parsed, prepared.facts);
  if (!result.ok) return unusable("text_invalid", result.error);
  const summaryLead = summaryLeadFor(prepared.facts.scores, prepared.facts.athlete.newTo);
  return { ok: true, aiText: { summaryLead, summary: null, why: null, opening: result.paragraphs }, usage };
}

/** The stored v2 report: the engine's plan and facts, and the three texts. */
export function assembleV2Result(
  prepared: PreparedBlueprint,
  aiText: BlueprintAiText,
  provenance: { model: string; aiTextSource: AiTextSource },
): BlueprintV2Result {
  return {
    format: BLUEPRINT_V2_FORMAT,
    plan: prepared.plan,
    aiText,
    computed: prepared.computed,
    diagnosis: prepared.diagnosis,
    scenarios: prepared.scenarios,
    recoveryAnswers: prepared.recoveryAnswers,
    meta: {
      model: provenance.model,
      promptVersion: AI_TEXT_PROMPT_VERSION,
      datasetVersionId: prepared.datasetVersionId,
      scoreVersion: prepared.scoreVersion,
      aiTextSource: provenance.aiTextSource,
    },
  };
}

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** Provider error details are never kept: a status or a class of failure only. */
function failedRequest(error: unknown): AiTextOutcome {
  const status = error instanceof OpenAI.APIError && typeof error.status === "number" ? error.status : null;

  // A 4xx answer means the request was refused before any model ran. 408 is the
  // exception: it can arrive after work began.
  if (status !== null && status >= 400 && status < 500 && status !== 408) {
    const quota = status === 429 && (error as { code?: unknown }).code === "insufficient_quota";
    return { ok: false, code: quota ? "openai_429_quota" : `openai_${status}`, refused: true, usage: NO_USAGE };
  }
  const timedOut = error instanceof OpenAI.APIConnectionTimeoutError || error instanceof OpenAI.APIUserAbortError;
  return {
    ok: false,
    code: status !== null ? `openai_${status}` : timedOut ? "openai_timeout" : "openai_unreachable",
    refused: false,
    usage: NO_USAGE,
  };
}
