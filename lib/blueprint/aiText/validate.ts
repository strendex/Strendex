// Checks the model's opening passage (validateOpening) before it is stored, and
// the template's summary and why (validateAiText), which keep today's rules.
// The summary's bold lead is written in code (lead.ts). Pure module.
//
// A reply that breaks any rule is refused whole, never trimmed or edited: the
// caller uses the template (template.ts), which must pass validateAiText.
// Every refusal is a fixed code, safe to log: never the model's text.

import { INTERNAL_TERMS } from "@/lib/athleteReview/reportSchema";

import type { AiTextFacts } from "./facts";

export const AI_TEXT_ERROR_CODES = [
  "shape",
  "formatting",
  "question_or_exclamation",
  "length_summary",
  "length_why",
  "sentences",
  "banned_phrase",
  "internal_terms",
  "medical_claim",
  "mentions_injury",
  "units_or_paces",
  "invented_number",
  "score_mismatch",
  "repeats_summary",
  "paragraphs",
  "length_opening",
  "unsupported_cause",
  "mentions_body",
  "rule_narration",
] as const;
export type AiTextErrorCode = (typeof AI_TEXT_ERROR_CODES)[number];

/** Word limits per field, inclusive. */
export const AI_TEXT_WORDS = {
  summary: { min: 8, max: 20 },
  why: { min: 25, max: 55 },
} as const;

/** The opening passage: paragraphs, words in all, and words per paragraph, inclusive. */
export const OPENING_LIMITS = {
  paragraphs: { min: 3, max: 4 },
  words: { min: 150, max: 240 },
  paragraphWords: { min: 20, max: 90 },
} as const;

/** Sentences per field, inclusive. */
export const AI_TEXT_SENTENCES = { summary: [1, 1], why: [2, 3] } as const;
const SENTENCES = AI_TEXT_SENTENCES;

/** `why` may not share a run of this many words with `summary`. */
export const SHARED_RUN_WORDS = 5;

/**
 * Words and phrases the text may never use. The prompt prints this list, so the
 * two cannot drift apart. Each also refuses its longer forms ("unlocks",
 * "guaranteed").
 */
export const BANNED_PHRASES: readonly string[] = [
  "unlock",
  "journey",
  "elevate",
  "next level",
  "take your training to the next level",
  "game-changer",
  "unleash",
  "supercharge",
  "level up",
  "crush",
  "smash",
  "transform",
  "hack",
  "secret",
  "guarantee",
  "optimal",
  "synergy",
  "holistic",
  "dive in",
  "embark",
  "beast",
  "no excuses",
  // Restating the athlete's answers instead of coaching them.
  "already follow",
  "structured program",
  "several years",
  "many years",
  "programming knowledge",
  "main constraint",
  "profile",
  "clear progression",
  "clear steps",
  "within your available days",
  "hybrid training",
  "maintaining endurance",
  "foundation",
  "held steady",
  "neither side",
  "worth considering for a later block",
];

/** The metric's only name is "Hybrid Score". */
const RETIRED_NAMES = [/\bHQ\s+Score\b/i, /\bHybrid\s+Quotient\b/i];

const FIELDS = ["summary", "why"] as const;

class Reject extends Error {
  constructor(readonly code: AiTextErrorCode) {
    super(code);
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BANNED = BANNED_PHRASES.map((p) => new RegExp(`\\b${p.split(/[\s-]+/).map(escape).join("[\\s-]+")}\\w*`, "i"));

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

// ---- Formatting ----

const LINE_BREAK = /[\n\r\t\u2028\u2029]/;
const MARKUP = /[*#`>|[\]{}<]/;
const LIST_START = /^(?:[-•–—]|\d+[.)])\s/;
const DOUBLE_QUOTES = /["“”„«»]/;
const EMOJI = /\p{Extended_Pictographic}/u;

// ---- Numbers and units ----

/** A number with a unit of weight, distance, time or share; a clock time; or a ranked percentile. */
const UNITS_OR_PACES: readonly RegExp[] = [
  /\b\d+(?:[.,]\d+)?\s*(?:kgs?|kilo\w*|lbs?|pounds?|km|k|mi|miles?|m|metres?|meters?|mins?|minutes?|hrs?|hours?|secs?|seconds?|%|percent|per\s*cent)(?![a-z])/i,
  /\b\d{1,2}:\d{2}\b/,
  /\b\d+(?:st|nd|rd|th)?\s*percentile/i,
];

const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

function numbersWritten(t: string): number[] {
  const out = [...t.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  for (const m of t.matchAll(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi)) {
    out.push(NUMBER_WORDS[m[1].toLowerCase()]);
  }
  return out;
}

// ---- Health ----

const MEDICAL: readonly RegExp[] = [
  /\b(?:diagnos\w*|tendin\w*|tendon\w*|sprain\w*|fractur\w*|torn|tears?|arthrit\w*|inflam\w*|cures?|cured|heal(?:s|ed|ing)?|treat(?:s|ed|ing|ment|ments)?|therapy|therapies|rehab\w*|pain[\s-]free)\b/i,
  /\binjury[\s-]?proof\w*/i,
  /\bprevent\w*\s+(?:an?\s+|any\s+|future\s+|further\s+)?injur\w*/i,
  /\breduc\w*\s+(?:the\s+|your\s+)?risk\s+of\s+(?:an?\s+)?injur\w*/i,
];
/**
 * The text never speaks of an injury, pain or a limitation, or says the plan
 * was adapted to one: the lifting is not, and the report's own fixed note says
 * so. "Limited recovery" is allowed: it is one of the facts.
 */
const INJURY_TALK =
  /\b(?:injur\w*|pain\w*|hurt\w*|aches?|aching|limitations?|aggravat\w*|doctor\w*|physio\w*|physical\s+therapist|clinician|work(?:s|ed|ing)?\s+around)\b/i;

// ---- Causes the model was never told about ----

/**
 * The model is sent no sleep, stress, diet, age, experience, background,
 * consistency, session length or programming answers. A reason built on any of
 * them is invented, so the words are refused outright.
 */
const UNSUPPORTED_CAUSE: readonly RegExp[] = [
  /\b(?:sleep\w*|stress\w*|diet\w*|nutrition\w*|eating|calories|hydrat\w*|alcohol)\b/i,
  /\b(?:age|aged|ageing|aging|older|younger)\b/i,
  /\b(?:inconsisten\w*|skip(?:s|ped|ping)?|miss(?:es|ed|ing)?\s+(?:sessions?|workouts?|runs?|lifts?|days?|weeks?)|on\s+and\s+off|sporadic\w*|motivat\w*|disciplin\w*|lazy|laziness)\b/i,
  /\b(?:beginners?|novices?|veterans?|seasoned|experienced|inexperienced|(?:your|training|lifting|running|little|no|limited)\s+experience|years?\s+of|training\s+age|background|new\s+to\s+training)\b/i,
  /\b(?:self[\s-]programm\w*|programm(?:ing|ed)\s+(?:it\s+)?yourself|your\s+own\s+program\w*|coach\w*|trainers?|session\s+length|how\s+long\s+your\s+sessions|(?:short|long|shorter|longer)\s+sessions)\b/i,
];
/**
 * Harmless phrases a real model run used, cleared before the word rules below
 * and the "treat" in MEDICAL run. Exactly these phrases: nothing broader.
 */
const HARMLESS_SKIP = /\bnot\s+something\s+to\s+skip\b/gi;
const HARMLESS_CONSISTENT = /\bstays\s+consistent\b|\bis\s+consistent\s+with\b/gi;
const HARMLESS_TREAT = /\btreat\s+the\s+walk(?:ing|s)?\s+as\s+part\s+of\b/gi;

/**
 * The model talking about its own rules ("There is no need to invent a reason",
 * "the split does not explain the gap") instead of coaching.
 */
const RULE_NARRATION =
  /\b(?:invent\w*|(?:does|do)\s+not\s+(?:fully\s+)?(?:explain|establish)\w*|(?:doesn't|doesn’t|don't|don’t)\s+(?:fully\s+)?(?:explain|establish)\w*)\b/i;

/** Only with the structure insight: they trained without a consistent plan. */
const CONSISTENCY_TALK = /\b(?:consisten\w*|without\s+a\s+(?:consistent\s+|set\s+)?plan|no\s+(?:set|consistent)\s+plan)\b/i;
/** Only when time is their main constraint and it cut the sessions. */
const TIME_TALK = /\b(?:short\s+on\s+time|limited\s+time|pressed\s+for\s+time|time\s+is\s+tight|busy|schedule)\b/i;
/** Only with the safety insight's recoveryLimited. */
const RECOVERY_TALK =
  /\b(?:poor|limited|low|slow|bad)\s+recover\w*|\brecover\w*\s+(?:is|has\s+been|was)\s+(?:limited|poor|low|slow)\b|\bstruggl\w*\s+to\s+recover\b/i;

// ---- The reader's body ----

/**
 * Never a word about the reader's body, frame, build, weight or physique, nor
 * a talent or genetics claim. A hard refusal: the text goes to a stranger who
 * has just paid. The goal's own words ("Lose body fat…", "Build muscle…") are
 * the only exception, and only for that goal (GOAL_BODY_WORDS).
 */
const BODY_TALK: readonly RegExp[] = [
  /\b(?:body|bodies|bodily|bodyweight|physiques?|frames?|figure(?!\s+out)|silhouette|anatomy|metabolism|genetic\w*|genes)\b/i,
  /\byour\s+(?:build|size|height|weight|shape|muscles?|mass|legs|arms|chest|waist|hips|belly|stomach|torso|shoulders|glutes)\b/i,
  /\b(?:overweight|underweight|obes\w*|fat|fatter|skinny|lanky|stocky|bulky|bulk|muscular|muscularity|leaner|slim\w*|heavyset|petite|tall|taller|weigh|weighs|weighed|weighing)\b/i,
  /\b(?:weight\s+(?:loss|gain)|(?:lose|losing|gain|gaining|drop|dropping)\s+weight|carry(?:ing)?\s+(?:extra|more|less|a\s+lot\s+of)\s+(?:weight|mass|muscle|size))\b/i,
  /\byou(?:'re|’re|\s+are)\s+(?:built|big|bigger|heavy|heavier|light|lighter|small|smaller|short|shorter|thin|strongly\s+built)\b/i,
  /\b(?:built|made)\s+(?:for|like)\s+(?:a\s+)?(?:strength|power|lifting|running|endurance|distance|speed|lifter|runner)\b/i,
  /\bnatural(?:ly)?\s+(?:strong|fast|quick|gifted|built|runner|lifter|athlete|talent\w*)\b|\bgifted\b|\btalent\w*\b/i,
];
/** The goal's own words, removed before BODY_TALK runs: allowed for that goal only. */
const GOAL_BODY_WORDS: Readonly<Record<string, RegExp>> = {
  "Lose body fat while preserving performance": /\b(?:los(?:e|ing)\s+)?body\s+fat\b/gi,
  "Build muscle while maintaining endurance": /\b(?:build(?:ing)?\s+)?muscle\b/gi,
};

// ---- Agreement with the scores ----

const SIDE = {
  strength: "(?:strength|lifting|lifts?|lifter)",
  endurance: "(?:endurance|running|runs?|runner|aerobic|cardio)",
} as const;
type Side = keyof typeof SIDE;

const AHEAD_AFTER =
  "(?:leads?|leading|(?:is|are)\\s+(?:further\\s+)?ahead|ahead\\s+of|(?:is|are)\\s+(?:your\\s+|the\\s+)?stronger|stronger\\s+than|(?:is|are)\\s+higher|higher\\s+than|outpaces?)";
const BEHIND_AFTER =
  "(?:trails?|trailing|lags?|lagging|(?:is|are)\\s+(?:further\\s+)?behind|behind\\s+your|(?:is|are)\\s+lower|lower\\s+than|(?:is|are)\\s+(?:your\\s+|the\\s+)?weaker|weaker\\s+than|needs\\s+the\\s+most\\s+work|is\\s+holding\\s+(?:you|your\\s+score)\\s+(?:back|down))";
const BEHIND_BEFORE =
  "(?:catch\\s+up\\s+(?:your|on\\s+your)|bring\\s+up\\s+your|(?:weaker|lower|trailing)\\s+side,?\\s+(?:is\\s+)?(?:your\\s+)?)";
/** "Most room" is a claim about where the score can grow: true of the biggest score lever. */
const ROOM_AFTER = "(?:has\\s+(?:the\\s+)?(?:most|more)\\s+room|is\\s+the\\s+side\\s+with\\s+the\\s+(?:most|more)\\s+room)";
const ROOM_BEFORE = "(?:(?:most|more)\\s+room\\s+(?:to\\s+(?:grow|improve|build)\\s+)?(?:is\\s+)?in(?:\\s+your)?)";
const AHEAD_BEFORE = "(?:(?:stronger|leading|higher)\\s+side,?\\s+(?:is\\s+)?(?:your\\s+)?)";

const claimsAhead = (side: Side) =>
  new RegExp(`\\b${SIDE[side]}\\b[^.,;]{0,25}?\\b${AHEAD_AFTER}\\b|\\b${AHEAD_BEFORE}${SIDE[side]}\\b`, "i");
const claimsBehind = (side: Side) =>
  new RegExp(`\\b${SIDE[side]}\\b[^.,;]{0,25}?\\b${BEHIND_AFTER}\\b|\\b${BEHIND_BEFORE}\\s*${SIDE[side]}\\b`, "i");
const claimsRoom = (side: Side) =>
  new RegExp(`\\b${SIDE[side]}\\b[^.,;]{0,25}?\\b${ROOM_AFTER}\\b|\\b${ROOM_BEFORE}\\s*${SIDE[side]}\\b`, "i");
const BAD_SIDE = new RegExp(
  `\\b(?:bad|weak|poor)\\s+(?:side|${SIDE.strength}|${SIDE.endurance})\\b|\\b(?:side|${SIDE.strength}|${SIDE.endurance})\\s+(?:is|are)\\s+(?:bad|weak|poor)\\b`,
  "i",
);

/**
 * Whether `text` agrees with which side leads. A side may be called the one
 * with the most room when it is the trailing side, or the biggest score lever.
 */
export function agreesWithScores(text: string, facts: Pick<AiTextFacts, "scores" | "insights">): boolean {
  const { scores } = facts;
  if (BAD_SIDE.test(text)) return false;
  const lever = facts.insights.goalVsScore?.biggestScoreLever;
  const roomOk = (s: Side) =>
    lever === "both" || (lever === "running" && s === "endurance") || (lever === "lifting" && s === "strength");
  const sides = ["strength", "endurance"] as const;
  if (scores.leadingSide === "balanced" || scores.trailingSide === null) {
    return !sides.some((s) => claimsAhead(s).test(text) || claimsBehind(s).test(text) || (!roomOk(s) && claimsRoom(s).test(text)));
  }
  const leading = scores.leadingSide;
  return (
    !claimsBehind(leading).test(text) &&
    !(claimsRoom(leading).test(text) && !roomOk(leading)) &&
    !claimsAhead(scores.trailingSide).test(text)
  );
}

const wordsOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9'’/\s-]/g, " ").split(/\s+/).filter(Boolean);

/** Whether `b` repeats a run of SHARED_RUN_WORDS words from `a`. */
export function sharesRun(a: string, b: string, n = SHARED_RUN_WORDS): boolean {
  const aw = wordsOf(a);
  const runs = new Set<string>();
  for (let i = 0; i + n <= aw.length; i += 1) runs.add(aw.slice(i, i + n).join(" "));
  const bw = wordsOf(b);
  for (let i = 0; i + n <= bw.length; i += 1) if (runs.has(bw.slice(i, i + n).join(" "))) return true;
  return false;
}

// ---- The check ----

function sentences(t: string): string[] {
  return t.split(/(?<=\.)\s+/).filter(Boolean);
}

/** What the model writes: the summary's lead comes from code. */
export type ModelText = { summary: string; why: string };

function check(value: unknown, facts: AiTextFacts): ModelText {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Reject("shape");
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join() !== [...FIELDS].sort().join()) throw new Reject("shape");
  const text = {} as Record<(typeof FIELDS)[number], string>;
  for (const f of FIELDS) {
    const v = record[f];
    if (typeof v !== "string" || v.trim().length === 0) throw new Reject("shape");
    text[f] = v.trim();
  }
  const all = FIELDS.map((f) => text[f]).join(" ");

  for (const f of FIELDS) {
    const t = text[f];
    if (LINE_BREAK.test(t) || MARKUP.test(t) || LIST_START.test(t) || DOUBLE_QUOTES.test(t) || EMOJI.test(t)) {
      throw new Reject("formatting");
    }
    if (/[?!]/.test(t)) throw new Reject("question_or_exclamation");
  }

  const lengthCode = { summary: "length_summary", why: "length_why" } as const;
  for (const f of FIELDS) {
    const n = words(text[f]);
    if (n < AI_TEXT_WORDS[f].min || n > AI_TEXT_WORDS[f].max) throw new Reject(lengthCode[f]);
  }

  for (const f of FIELDS) {
    const s = sentences(text[f]);
    const [min, max] = SENTENCES[f];
    if (!text[f].endsWith(".") || s.length < min || s.length > max) throw new Reject("sentences");
  }

  contentChecks(all, facts);
  if (sharesRun(text.summary, text.why)) throw new Reject("repeats_summary");

  return text;
}

/** The rules every text obeys, whichever shape it has. */
function contentChecks(all: string, facts: AiTextFacts) {
  if (BANNED.some((re) => re.test(all)) || RETIRED_NAMES.some((re) => re.test(all))) throw new Reject("banned_phrase");
  if (INTERNAL_TERMS.some((re) => re.test(all)) || /\b[a-z]+_[a-z_]+\b/i.test(all) || /\bfacts\b/i.test(all)) {
    throw new Reject("internal_terms");
  }

  const forMedical = all.replace(HARMLESS_TREAT, " ");
  if (MEDICAL.some((re) => re.test(forMedical))) throw new Reject("medical_claim");
  if (INJURY_TALK.test(all)) throw new Reject("mentions_injury");

  if (UNITS_OR_PACES.some((re) => re.test(all))) throw new Reject("units_or_paces");
  const citable = new Set(facts.citableNumbers);
  if (numbersWritten(all).some((n) => !citable.has(n))) throw new Reject("invented_number");

  if (!agreesWithScores(all, facts)) throw new Reject("score_mismatch");
}

/** Whether `text` speaks of the reader's body. The goal's own words are allowed. */
export function mentionsBody(text: string, goal: string): boolean {
  const allowed = GOAL_BODY_WORDS[goal];
  const rest = allowed ? text.replace(allowed, " ") : text;
  return BODY_TALK.some((re) => re.test(rest));
}

/** Whether `text` gives a reason the model was never told about. */
export function claimsUnsupportedCause(original: string, facts: AiTextFacts): boolean {
  const text = original.replace(HARMLESS_SKIP, " ").replace(HARMLESS_CONSISTENT, " ");
  if (UNSUPPORTED_CAUSE.some((re) => re.test(text))) return true;
  const insights = facts.allInsights;
  if (!insights.some((i) => i.kind === "structure") && CONSISTENCY_TALK.test(text)) return true;
  const timeLimited = facts.plan.limitedBy.includes("time") && facts.plan.sessionsCapped;
  if (!timeLimited && TIME_TALK.test(text)) return true;
  const recoveryLimited = insights.some((i) => i.kind === "safety" && i.recoveryLimited);
  return !recoveryLimited && RECOVERY_TALK.test(text);
}

function checkOpening(value: unknown, facts: AiTextFacts): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Reject("shape");
  const record = value as Record<string, unknown>;
  if (Object.keys(record).join() !== "paragraphs" || !Array.isArray(record.paragraphs)) throw new Reject("shape");
  const raw = record.paragraphs as unknown[];
  if (raw.some((p) => typeof p !== "string" || p.trim().length === 0)) throw new Reject("shape");
  const paragraphs = (raw as string[]).map((p) => p.trim());
  const L = OPENING_LIMITS;
  if (paragraphs.length < L.paragraphs.min || paragraphs.length > L.paragraphs.max) throw new Reject("paragraphs");

  for (const p of paragraphs) {
    if (LINE_BREAK.test(p) || MARKUP.test(p) || LIST_START.test(p) || DOUBLE_QUOTES.test(p) || EMOJI.test(p)) {
      throw new Reject("formatting");
    }
    if (/[?!]/.test(p)) throw new Reject("question_or_exclamation");
    if (!p.endsWith(".")) throw new Reject("sentences");
    const n = words(p);
    if (n < L.paragraphWords.min || n > L.paragraphWords.max) throw new Reject("length_opening");
  }
  const all = paragraphs.join(" ");
  const n = words(all);
  if (n < L.words.min || n > L.words.max) throw new Reject("length_opening");

  contentChecks(all, facts);
  if (RULE_NARRATION.test(all)) throw new Reject("rule_narration");
  if (mentionsBody(all, facts.athlete.goal)) throw new Reject("mentions_body");
  if (claimsUnsupportedCause(all, facts)) throw new Reject("unsupported_cause");
  return paragraphs;
}

export type OpeningValidation = { ok: true; paragraphs: string[] } | { ok: false; error: AiTextErrorCode };

/** The model's opening passage: three or four paragraphs, every rule above. */
export function validateOpening(value: unknown, facts: AiTextFacts): OpeningValidation {
  try {
    return { ok: true, paragraphs: checkOpening(value, facts) };
  } catch (error: unknown) {
    if (error instanceof Reject) return { ok: false, error: error.code };
    throw error;
  }
}

export type AiTextValidation = { ok: true; text: ModelText } | { ok: false; error: AiTextErrorCode };

export function validateAiText(value: unknown, facts: AiTextFacts): AiTextValidation {
  try {
    return { ok: true, text: check(value, facts) };
  } catch (error: unknown) {
    if (error instanceof Reject) return { ok: false, error: error.code };
    throw error;
  }
}
