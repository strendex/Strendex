// JSON schema for the OpenAI structured output plus a defensive server-side
// validator. OpenAI strict mode is the primary shape guarantee; validateReport
// is defense-in-depth: it hard-fails on missing keys, wrong types, wrong arity,
// anything that breaks the athlete's plan limits, and numbers the model is not
// allowed to state. Every failure has a fixed, content-free code for logs.
//
// The schema uses only the keywords the shipped schema already used with
// strict mode (type, properties, required, additionalProperties, enum, items,
// minItems, maxItems). Every number range — session minutes, counts against
// the athlete's own limits, text lengths — is enforced here, in code.

import { PHASE_WEEKS, SESSION_INTENSITIES, SESSION_TYPES } from "./types";
import type {
  AthleteReviewReport,
  PlanPhase,
  PlanSession,
  ReportLimiter,
  ReportStrength,
  ScenarioId,
  SessionIntensity,
  SessionType,
} from "./types";
import { SESSION_MINUTES_MIN, type PlanLimits } from "./planLimits";
import type { RetestPlan } from "./coachingContext";
import {
  assignsHardEffort,
  describesHardRunning,
  describesHardRunningClause,
  describesHardWork,
  describesMaxLiftTest,
  describesMaxRunTest,
  describesRunning,
  findScoreClaim,
} from "./planChecks";

export const REPORT_PROMPT_VERSION = "ar-v11";

// Canonical legal copy — the server adds it to every report; the model never writes it.
export const CANONICAL_DISCLAIMER =
  "The Strendex Performance Blueprint provides informational training guidance and is not medical advice. Performance comparisons use the current Strendex reference baseline; see the methodology for details.";

/**
 * Length budgets for every generated text field. `words` is what the prompt
 * asks for; `max` (characters) is the hard ceiling the validator enforces,
 * set with headroom above the word budget. One table, so the prompt and the
 * validator can never disagree.
 */
export const FIELD_BUDGETS = {
  headline: { words: 15, max: 140 },
  insight: { words: 55, max: 480 },
  itemTitle: { words: 8, max: 90 },
  itemDetail: { words: 35, max: 300 },
  evidence: { words: 15, max: 160 },
  emphasis: { words: 8, max: 90 },
  why: { words: 50, max: 380 },
  listItem: { words: 25, max: 200 },
  sessionTitle: { words: 5, max: 60 },
  prescription: { words: 50, max: 380 },
  purpose: { words: 20, max: 180 },
  arrangement: { words: 45, max: 340 },
  phaseFocus: { words: 6, max: 70 },
  phaseGuidance: { words: 45, max: 340 },
  guardrail: { words: 30, max: 240 },
  protocol: { words: 70, max: 520 },
  successSignal: { words: 45, max: 340 },
  nextDecision: { words: 40, max: 300 },
  confidenceNote: { words: 35, max: 260 },
} as const;

const B = FIELD_BUDGETS;

const str = { type: "string" } as const;
const int = { type: "integer" } as const;
const strList = (minItems: number, maxItems: number) =>
  ({ type: "array", minItems, maxItems, items: str }) as const;

function object<P extends Record<string, unknown>>(properties: P) {
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties) as (keyof P)[],
    properties,
  } as const;
}

export const REPORT_JSON_SCHEMA = object({
  headline: str,
  insight: str,
  strengths: {
    type: "array",
    minItems: 1,
    maxItems: 3,
    items: object({ title: str, detail: str, evidence: str }),
  },
  // Training limitations only. The scoring limitation (the lower side) is
  // Strendex's own and is shown from the diagnosis.
  limiters: {
    type: "array",
    minItems: 1,
    maxItems: 3,
    items: object({ title: str, detail: str, evidence: str }),
  },
  trainingDirection: object({
    emphasis: str,
    why: str,
    prioritize: strList(1, 3),
    maintain: strList(1, 2),
    reduce: strList(1, 2),
  }),
  weekPlan: object({
    // One session per TRAINING day, at most the athlete's limit (enforced in
    // validateReport, which also numbers the days).
    sessions: {
      type: "array",
      minItems: 1,
      maxItems: 7,
      items: object({
        type: { type: "string", enum: [...SESSION_TYPES] },
        intensity: { type: "string", enum: [...SESSION_INTENSITIES] },
        title: str,
        durationMinutes: int,
        prescription: str,
        purpose: str,
      }),
    },
    arrangement: str,
  }),
  // Exactly three, in order: weeks 1–2, 3–6, 7–8 (labels are server-owned).
  phases: {
    type: "array",
    minItems: 3,
    maxItems: 3,
    items: object({ focus: str, guidance: str }),
  },
  recoveryGuardrails: strList(1, 3),
  // What to measure is Strendex's (RetestPlan.measures, from the athlete's own
  // inputs); the model writes how to test and how to read the results.
  retest: object({
    protocol: str,
    successSignal: str,
    nextDecision: str,
  }),
  confidenceNote: str,
});

// ---- Failure codes ----

/** Fixed, content-free reasons a generated report was rejected — safe to log. */
export const REPORT_ERROR_CODES = [
  "not_object",
  "missing_text",
  "text_too_long",
  "strengths_count",
  "strength_item",
  "limiters_count",
  "limiter_item",
  "direction",
  "week_plan",
  "session_fields",
  "session_type",
  "session_duration",
  "long_run",
  "prescription_too_long",
  "session_load",
  "too_many_sessions",
  "too_many_runs",
  "too_many_hard",
  "hard_run_not_allowed",
  "direction_mismatch",
  "phases",
  "guardrails",
  "retest",
  "retest_coverage",
  "max_lift_test",
  "intensity_mismatch",
  "confidence_note",
  "internal_terms",
  "invented_precision",
  "score_claim",
] as const;
export type ReportErrorCode = (typeof REPORT_ERROR_CODES)[number];

// ---- Text helpers ----

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Thrown inside validation to stop with a code; caught in validateReport. */
class Reject extends Error {
  constructor(readonly code: ReportErrorCode) {
    super(code);
  }
}

/**
 * Prose within its ceiling. Over it, the text is cut back to the last whole
 * sentence when that keeps at least half of it — dropping a trailing sentence
 * of explanation, never a word mid-sentence. Otherwise it is rejected.
 */
function prose(v: unknown, max: number, code: ReportErrorCode): string {
  if (typeof v !== "string") throw new Reject(code);
  const t = v.trim();
  if (t.length === 0) throw new Reject(code);
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "), head.lastIndexOf("\n"));
  const cut = end >= 0 ? head.slice(0, end + 1).trim() : "";
  if (cut.length >= max * 0.5) return cut;
  throw new Reject("text_too_long");
}

/** A workout prescription is never shortened: a cut workout is a different workout. */
function prescription(v: unknown): string {
  if (typeof v !== "string" || v.trim().length === 0) throw new Reject("session_fields");
  const t = v.trim();
  if (t.length > B.prescription.max) throw new Reject("prescription_too_long");
  return t;
}

function list(v: unknown, min: number, max: number, itemMax: number, code: ReportErrorCode): string[] {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw new Reject(code);
  return v.map((item) => prose(item, itemMax, code));
}

/**
 * A weekly-plan entry that is only a rest day ("Day 7: Rest", "Sunday —
 * rest and mobility"). Rest is implied on the days without a session, so these
 * are dropped rather than counted as training days.
 */
export function isRestLine(line: string): boolean {
  return /^\s*(?:(?:day\s*\d+|mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s*[:—–-]\s*)?(?:full\s+|complete\s+|active\s+|total\s+)?(?:rest|off)(?![\w-])/i.test(
    line,
  );
}

/**
 * Internal scoring vocabulary the athlete never entered and has no use for.
 * The model is told not to use it; a report that does anyway is unusable.
 */
export const INTERNAL_TERMS: readonly RegExp[] = [
  /half[\s-]*marathon[\s-]+equivalent/i,
  /canonical[\s-]+endurance/i,
  /canonical[\s-]+time/i,
  /endurance[\s-]+index/i,
  /strength[\s-]+index/i,
];

/**
 * Precision Strendex cannot stand behind: loads as a percentage of a max it
 * never measured, exact paces, and heart-rate numbers. Plain effort words —
 * including "zone 2" used as a description of easy effort — are fine; a
 * heart-rate number or range is not.
 */
export const INVENTED_PRECISION: readonly RegExp[] = [
  /\b\d{2,3}\s*%\s*(?:of\s+)?(?:your\s+)?(?:1\s*-?\s*rm|one[\s-]rep|e1rm|max(?:imum)?)\b/i,
  /\b\d{1,2}:\d{2}\s*(?:min(?:utes)?\s*)?(?:\/|per\s+)\s*(?:km|kilomet|mi\b|mile)/i,
  /\b\d{2,3}\s*(?:[-–]\s*\d{2,3}\s*)?bpm\b/i,
  /\bheart[\s-]?rate\b[^.;\n]{0,30}?\b\d{2,3}\b/i,
  /\bzone\s*[1-5]\s*\(?\s*\d{2,3}\s*[-–]\s*\d{2,3}/i,
];

/** A load with a unit inside a session, e.g. "3×5 at 100 kg" or "a 24 kg kettlebell". */
const SESSION_LOAD = /\b\d{2,3}(?:\.\d)?\s*(?:kg|kgs|lb|lbs|pounds|kilos)\b/i;

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (isRecord(value)) return Object.values(value).flatMap(strings);
  return [];
}

/** The first internal term found in any string, at any depth, or null. */
export function findInternalTerm(value: unknown): string | null {
  for (const s of strings(value)) {
    for (const term of INTERNAL_TERMS) {
      const m = s.match(term);
      if (m) return m[0];
    }
  }
  return null;
}

/** Limits used when validating without an athlete (tests, fixtures): the schema's own bounds. */
const OPEN_LIMITS: PlanLimits = {
  maxSessions: 7,
  maxMinutes: 120,
  maxLongRunMinutes: 120,
  maxRunSessions: 7,
  maxHardSessions: 7,
  allowHardRuns: true,
  recoveryLimited: false,
  noAddedSessions: false,
  injury: false,
  newToTraining: false,
  lowRunBase: false,
};

const isSessionType = (v: unknown): v is SessionType =>
  typeof v === "string" && (SESSION_TYPES as readonly string[]).includes(v);
const isIntensity = (v: unknown): v is SessionIntensity =>
  typeof v === "string" && (SESSION_INTENSITIES as readonly string[]).includes(v);

/** What a session actually contains, from its labels AND its text. */
export function sessionProfile(s: PlanSession) {
  const text = `${s.title}\n${s.prescription}`;
  const running = s.type === "run" || describesRunning(text);
  // In a run session every clause is running; elsewhere only running clauses count.
  const hardRunning =
    running && (s.intensity === "hard" || (s.type === "run" ? describesHardWork(text) : describesHardRunning(text)));
  return {
    running,
    hardRunning,
    // Hard if labelled hard or if it describes hard running, whatever its label.
    hard: s.intensity === "hard" || hardRunning,
    endurance: running || s.type === "conditioning" || s.type === "hybrid",
    strength: s.type === "strength" || s.type === "hybrid",
  };
}

/**
 * Whether the week puts the recommended scenario into practice. Endurance
 * work may be running or other conditioning — so an athlete whose injury or
 * recovery rules running out still gets a valid endurance plan.
 */
function matchesFocus(sessions: PlanSession[], focus: ScenarioId, held: { lifts: boolean; run: boolean }, maxSessions: number): boolean {
  const p = sessions.map(sessionProfile);
  // The held side is held by training it, not by dropping it: with room for
  // two or more sessions, lifts the athlete entered keep a strength session
  // and a run they entered keeps an endurance session.
  const room = maxSessions >= 2;
  if (focus === "endurance_push") return p.some((x) => x.endurance) && !(room && held.lifts && !p.some((x) => x.strength));
  if (focus === "strength_push") return p.some((x) => x.strength) && !(room && held.run && !p.some((x) => x.endurance));
  // Balanced: both kinds of work, in different sessions when there are two or more.
  if (p.length === 1) return p[0].endurance && p[0].strength;
  return p.some((e, i) => e.endurance && p.some((s, j) => j !== i && s.strength));
}

export type ReportValidation =
  | { ok: true; report: AthleteReviewReport }
  | { ok: false; error: ReportErrorCode };

/** Words that name each lift in a protocol ("bench press", "back squat", "trap-bar deadlift"). */
const LIFT_WORD: Record<string, RegExp> = {
  Bench: /\bbench/i,
  Squat: /\bsquat/i,
  Deadlift: /\bdead[\s-]?lift/i,
};

/**
 * A rep check may use the version of each movement the plan trains, so a
 * beginner is never pushed into three barbell lifts to satisfy the retest.
 */
const LIFT_MOVEMENT_WORD: Record<string, RegExp> = {
  Bench: /\bbench|\b(?:chest|floor|dumbbell)\s+press|\bpush[\s-]?ups?\b/i,
  Squat: /\bsquat|\bleg\s+press\b/i,
  Deadlift: /\bdead[\s-]?lift|\bhinge\b|\bhip\s+thrusts?\b|\bglute\s+bridges?\b/i,
};
const RUN_CHECK_WORD = /\b(?:run|running|loop|route|5k|10k|mile|marathon)\b/i;

/** "each prescribed exercise", "every lift", "all three movements": the session's exercises as a set. */
const ALL_EXERCISES = /\b(?:each|every|all(?:\s+three)?)\b(?:\s+[\w'’-]+){0,2}?\s+(?:exercises?|lifts?|movements?)\b/i;

/**
 * The retest measures a protocol leaves untested: "run", or a lift label.
 * A lift is covered when the protocol names it. A protocol that names none of
 * the lifts but refers to the session's exercises as a set ("each prescribed
 * exercise") covers every lift the week's strength sessions actually train —
 * the structured plan, not the protocol's wording, says what is tested. A
 * protocol that names some lifts and not others leaves the rest uncovered.
 */
export function uncoveredRetestMeasures(plan: RetestPlan, protocol: string, sessions: PlanSession[]): string[] {
  const words = plan.lifts === "rep_check" ? LIFT_MOVEMENT_WORD : LIFT_WORD;
  const named = (lift: string) => words[lift]?.test(protocol) ?? true;
  const strengthText = sessions
    .filter((s) => sessionProfile(s).strength)
    .map((s) => `${s.title}\n${s.prescription}`)
    .join("\n");
  const trained = (lift: string) => words[lift]?.test(strengthText) ?? true;
  const byReference = !plan.liftsTested.some(named) && ALL_EXERCISES.test(protocol);

  const missing = plan.liftsTested.filter((lift) => !(named(lift) || (byReference && trained(lift))));
  return RUN_CHECK_WORD.test(protocol) ? missing : ["run", ...missing];
}

export function validateReport(
  value: unknown,
  context: { limits?: PlanLimits; focus?: ScenarioId | null; retest?: RetestPlan } = {},
): ReportValidation {
  try {
    return { ok: true, report: validate(value, context.limits ?? OPEN_LIMITS, context.focus ?? null, context.retest ?? null) };
  } catch (err) {
    if (err instanceof Reject) return { ok: false, error: err.code };
    throw err;
  }
}

function validate(value: unknown, limits: PlanLimits, focus: ScenarioId | null, plan: RetestPlan | null): AthleteReviewReport {
  if (!isRecord(value)) throw new Reject("not_object");

  const headline = prose(value.headline, B.headline.max, "missing_text");
  const insight = prose(value.insight, B.insight.max, "missing_text");

  // ---- Strengths and limiters: one to three each, never padded ----
  if (!Array.isArray(value.strengths) || value.strengths.length < 1 || value.strengths.length > 3) {
    throw new Reject("strengths_count");
  }
  const strengths: ReportStrength[] = value.strengths.map((item) => {
    if (!isRecord(item)) throw new Reject("strength_item");
    return {
      title: prose(item.title, B.itemTitle.max, "strength_item"),
      detail: prose(item.detail, B.itemDetail.max, "strength_item"),
      evidence: prose(item.evidence, B.evidence.max, "strength_item"),
    };
  });

  if (!Array.isArray(value.limiters) || value.limiters.length < 1 || value.limiters.length > 3) {
    throw new Reject("limiters_count");
  }
  const limiters: ReportLimiter[] = value.limiters.map((item) => {
    if (!isRecord(item)) throw new Reject("limiter_item");
    return {
      title: prose(item.title, B.itemTitle.max, "limiter_item"),
      detail: prose(item.detail, B.itemDetail.max, "limiter_item"),
      evidence: prose(item.evidence, B.evidence.max, "limiter_item"),
    };
  });

  // ---- Training direction ----
  const td = value.trainingDirection;
  if (!isRecord(td)) throw new Reject("direction");
  const trainingDirection = {
    emphasis: prose(td.emphasis, B.emphasis.max, "direction"),
    why: prose(td.why, B.why.max, "direction"),
    prioritize: list(td.prioritize, 1, 3, B.listItem.max, "direction"),
    maintain: list(td.maintain, 1, 2, B.listItem.max, "direction"),
    reduce: list(td.reduce, 1, 2, B.listItem.max, "direction"),
  };

  // ---- The week: checked against this athlete's limits ----
  const wp = value.weekPlan;
  if (!isRecord(wp) || !Array.isArray(wp.sessions)) throw new Reject("week_plan");
  const arrangement = prose(wp.arrangement, B.arrangement.max, "week_plan");
  const sessions: PlanSession[] = [];
  for (const item of wp.sessions) {
    if (!isRecord(item)) throw new Reject("session_fields");
    const title = prose(item.title, B.sessionTitle.max, "session_fields");
    // Rest is implied on days without a session.
    if (isRestLine(title)) continue;
    if (!isSessionType(item.type) || !isIntensity(item.intensity)) throw new Reject("session_type");
    if (typeof item.durationMinutes !== "number" || !Number.isFinite(item.durationMinutes)) {
      throw new Reject("session_duration");
    }
    // Round to the nearest 5 minutes — the precision a plan is read at. A
    // session outside the athlete's duration is rejected, never shortened: its
    // prescription was written for the length it states.
    const durationMinutes = Math.round(item.durationMinutes / 5) * 5;
    if (durationMinutes < SESSION_MINUTES_MIN || durationMinutes > Math.max(limits.maxMinutes, limits.maxLongRunMinutes)) {
      throw new Reject("session_duration");
    }
    const presc = prescription(item.prescription);
    if (SESSION_LOAD.test(presc)) throw new Reject("session_load");
    sessions.push({
      type: item.type,
      intensity: item.intensity,
      title,
      durationMinutes,
      prescription: presc,
      purpose: prose(item.purpose, B.purpose.max, "session_fields"),
    });
  }
  if (sessions.length === 0) throw new Reject("week_plan");
  if (sessions.length > limits.maxSessions) throw new Reject("too_many_sessions");

  const profiles = sessions.map(sessionProfile);
  // Longer than the athlete's usual session: only one easy run, and only when
  // their answers allow a long run at all.
  const over = sessions.filter((s) => s.durationMinutes > limits.maxMinutes);
  if (over.length > 0) {
    const s = over[0];
    const p = sessionProfile(s);
    if (over.length > 1 || s.type !== "run" || s.intensity !== "easy" || p.hardRunning) throw new Reject("long_run");
  }
  // Running counts wherever it appears — a "hybrid" or "conditioning" session
  // that includes running is a run session too.
  if (profiles.filter((p) => p.running).length > limits.maxRunSessions) throw new Reject("too_many_runs");
  if (profiles.filter((p) => p.hard).length > limits.maxHardSessions) throw new Reject("too_many_hard");
  if (!limits.allowHardRuns && profiles.some((p) => p.hardRunning)) throw new Reject("hard_run_not_allowed");
  const held = { lifts: (plan?.liftsTested.length ?? 0) > 0, run: plan?.runDistance != null };
  if (focus && !matchesFocus(sessions, focus, held, limits.maxSessions)) throw new Reject("direction_mismatch");

  // ---- Phases: exactly three ----
  if (!Array.isArray(value.phases) || value.phases.length !== PHASE_WEEKS.length) throw new Reject("phases");
  const phases: PlanPhase[] = value.phases.map((item) => {
    if (!isRecord(item)) throw new Reject("phases");
    return {
      focus: prose(item.focus, B.phaseFocus.max, "phases"),
      guidance: prose(item.guidance, B.phaseGuidance.max, "phases"),
    };
  });

  const recoveryGuardrails = list(value.recoveryGuardrails, 1, 3, B.guardrail.max, "guardrails");

  const rt = value.retest;
  if (!isRecord(rt)) throw new Reject("retest");
  const retestText = {
    protocol: prose(rt.protocol, B.protocol.max, "retest"),
    successSignal: prose(rt.successSignal, B.successSignal.max, "retest"),
    nextDecision: prose(rt.nextDecision, B.nextDecision.max, "retest"),
  };
  // A timed run is hard running: not a retest a plan without hard runs may set.
  if (!limits.allowHardRuns && describesMaxRunTest(retestText.protocol)) throw new Reject("hard_run_not_allowed");
  // Any metric the model sends is ignored: the names come from Strendex, and
  // the protocol must test each one.
  if (plan && uncoveredRetestMeasures(plan, retestText.protocol, sessions).length > 0) throw new Reject("retest_coverage");
  // The method behind the entered lifts is unknown; the block is never judged
  // on a max — in the retest or in the weeks 7–8 phase that leads into it.
  if ([retestText.protocol, retestText.successSignal, phases[2].guidance].some(describesMaxLiftTest)) {
    throw new Reject("max_lift_test");
  }
  const retest = { metrics: plan ? [...plan.measures] : [], ...retestText };

  // The phases develop the same week: no hard running the plan does not allow…
  if (!limits.allowHardRuns && phases.some((p) => describesHardRunningClause(p.guidance))) {
    throw new Reject("hard_run_not_allowed");
  }
  // …and no hard session the week does not label hard.
  if (!profiles.some((p) => p.hard)) {
    const elsewhere = [arrangement, ...phases.map((p) => p.guidance), ...recoveryGuardrails, retestText.protocol];
    if (elsewhere.some(assignsHardEffort)) throw new Reject("intensity_mismatch");
  }

  const confidenceNote = prose(value.confidenceNote, B.confidenceNote.max, "confidence_note");

  const aiWritten = {
    headline,
    insight,
    strengths,
    limiters,
    trainingDirection,
    weekPlan: { sessions, arrangement },
    phases,
    recoveryGuardrails,
    retest,
    confidenceNote,
  };
  // Fail closed: never rewrite the model's words.
  const text = strings(aiWritten);
  if (findInternalTerm(text)) throw new Reject("internal_terms");
  if (text.some((s) => INVENTED_PRECISION.some((p) => p.test(s)))) throw new Reject("invented_precision");
  // Scores, gains, percentiles and tier distances are Strendex's to state.
  if (text.some((s) => findScoreClaim(s) !== null)) throw new Reject("score_claim");

  // Never trust the model for legal copy.
  return { ...aiWritten, disclaimer: CANONICAL_DISCLAIMER };
}
