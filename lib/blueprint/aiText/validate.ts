// Checks the model's two short texts (summary and why) before they are stored.
// The summary's bold lead is written in code (lead.ts). Pure module.
//
// A reply that breaks any rule is refused whole, never trimmed or edited: the
// caller asks once more or uses the template (template.ts), which must pass
// these same rules. Every refusal is a fixed code, safe to log: never the
// model's text.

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
] as const;
export type AiTextErrorCode = (typeof AI_TEXT_ERROR_CODES)[number];

/** Word limits per field, inclusive. */
export const AI_TEXT_WORDS = {
  summary: { min: 8, max: 20 },
  why: { min: 25, max: 55 },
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

  if (BANNED.some((re) => re.test(all)) || RETIRED_NAMES.some((re) => re.test(all))) throw new Reject("banned_phrase");
  if (INTERNAL_TERMS.some((re) => re.test(all)) || /\b[a-z]+_[a-z_]+\b/i.test(all) || /\bfacts\b/i.test(all)) {
    throw new Reject("internal_terms");
  }

  if (MEDICAL.some((re) => re.test(all))) throw new Reject("medical_claim");
  if (INJURY_TALK.test(all)) throw new Reject("mentions_injury");

  if (UNITS_OR_PACES.some((re) => re.test(all))) throw new Reject("units_or_paces");
  const citable = new Set(facts.citableNumbers);
  if (numbersWritten(all).some((n) => !citable.has(n))) throw new Reject("invented_number");

  if (!agreesWithScores(all, facts)) throw new Reject("score_mismatch");
  if (sharesRun(text.summary, text.why)) throw new Reject("repeats_summary");

  return text;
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
