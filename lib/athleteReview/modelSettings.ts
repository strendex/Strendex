// OpenAI request settings for the Performance Blueprint: the original (ar-v11)
// report, and the v2 report's three short texts (aiTextModelSettings).
// Pure module, so the settings can be unit tested without importing the route.

/** The Blueprint's model. OPENAI_REVIEW_MODEL overrides it (for example, to roll back). */
export const DEFAULT_REVIEW_MODEL = "gpt-6-astra";

// The visible report (structured week, three phases, recovery guardrails) has
// word budgets per field (FIELD_BUDGETS). With every list at its maximum
// length, a report at the word budgets is roughly 2,900 output tokens, and one
// at every hard character ceiling roughly 4,100. 4,500 covers the largest valid
// report, so a valid report is never cut off (a truncated reply is a paid
// attempt wasted). Estimates computed from the budgets, not measured output.
export const REPORT_MAX_TOKENS = 4500;

// Reasoning models count their hidden reasoning against max_output_tokens, so
// they get an allowance on top of the report. Every attempt stays bounded.
// The allowance is a starting value for medium effort, to be checked against
// the reasoning tokens a real generation actually uses.
export const REASONING_EFFORT = "medium" as const;
export const REASONING_TOKEN_ALLOWANCE = 12_000;

// A reasoning model at medium effort takes far longer than gpt-4.1-mini did.
// The OpenAI timeout stays under the route's maxDuration (300 s).
const REASONING_TIMEOUT_MS = 240_000;
const STANDARD_TIMEOUT_MS = 60_000;

/** Families that take `reasoning.effort` (and reject temperature / top_p). */
export function isReasoningModel(model: string): boolean {
  return /^(?:gpt-5|gpt-6|o\d)/.test(model);
}

export type ReviewModelSettings = {
  model: string;
  reasoning: { effort: typeof REASONING_EFFORT } | null;
  maxOutputTokens: number;
  timeoutMs: number;
};

/**
 * The settings for one Blueprint request. Only the review-specific override is
 * read: the generic OPENAI_MODEL no longer applies here, so a leftover value of
 * it cannot silently replace the Blueprint's model.
 */
export function reviewModelSettings(override: string | undefined): ReviewModelSettings {
  const model = override?.trim() || DEFAULT_REVIEW_MODEL;
  const reasoning = isReasoningModel(model);
  return {
    model,
    reasoning: reasoning ? { effort: REASONING_EFFORT } : null,
    maxOutputTokens: reasoning ? REPORT_MAX_TOKENS + REASONING_TOKEN_ALLOWANCE : REPORT_MAX_TOKENS,
    timeoutMs: reasoning ? REASONING_TIMEOUT_MS : STANDARD_TIMEOUT_MS,
  };
}

// ---- Blueprint v2: the three short texts (prompt bp-v2.1) ----------------------
//
// The model writes at most about 125 words (summaryLead, summary, why): roughly
// 250 output tokens of JSON. Medium effort, with a reasoning allowance on top,
// 3,000 tokens in all. Both are starting values: the stored token counts and
// scripts/aiTextEval.ts show what real generations use.
export const AI_TEXT_MAX_TOKENS = 300;
export const AI_TEXT_REASONING_EFFORT = "medium" as const;
export const AI_TEXT_REASONING_ALLOWANCE = 2_700;
/** Per call. Two calls fit inside the route's model deadline (delivery.ts). */
export const AI_TEXT_TIMEOUT_MS = 90_000;

export type AiTextModelSettings = {
  model: string;
  reasoning: { effort: typeof AI_TEXT_REASONING_EFFORT } | null;
  maxOutputTokens: number;
  timeoutMs: number;
};

/** The settings for one v2 text request. OPENAI_REVIEW_MODEL overrides the model, as for the original report. */
export function aiTextModelSettings(override: string | undefined): AiTextModelSettings {
  const model = override?.trim() || DEFAULT_REVIEW_MODEL;
  const reasoning = isReasoningModel(model);
  return {
    model,
    reasoning: reasoning ? { effort: AI_TEXT_REASONING_EFFORT } : null,
    maxOutputTokens: reasoning ? AI_TEXT_MAX_TOKENS + AI_TEXT_REASONING_ALLOWANCE : AI_TEXT_MAX_TOKENS,
    timeoutMs: AI_TEXT_TIMEOUT_MS,
  };
}
