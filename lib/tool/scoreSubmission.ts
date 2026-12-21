// Client-side submission pipeline for POST /api/score.
//
// PURE MODULE — no React, no DOM, no environment access. `fetch` and the key
// generator are injected, so the whole flow is exercisable under node:test.
//
// The browser never calculates a result. This module only:
//   * builds ONE request from what the athlete typed, in their own units;
//   * keeps ONE idempotency key per logical submission, and rotates it when the
//     submission changes;
//   * refuses to fire a second request while one is in flight;
//   * turns the route's structured error envelope into copy a person can act
//     on, without ever discarding what they entered.
//
// The validation performed here is a PRE-FLIGHT ONLY. It calls the same
// canonical validator the server runs (parseCanonicalBenchmark), so an
// impossible entry is caught without spending one of the athlete's five
// requests per minute — and the server still re-validates every value from the
// originals, which remain the only thing this module transmits.

import { findBannedWord } from "@/lib/nameFilter";
import {
  ARCHETYPES,
  DATASET_CONFIDENCE_TIERS,
  DATASET_KINDS,
  DEFAULT_VISIBILITY,
  MODERATION_STATUSES,
  PROVENANCES,
  RUN_DISTANCES,
  SEXES,
  ScoringError,
  TIERS,
  UNIT_SYSTEMS,
  VALIDATION_BOUNDS,
  VERIFICATION_STATUSES,
  VISIBILITIES,
  isRunDistance,
  kilogramsToPounds,
  parseCanonicalBenchmark,
  parseDisplayName,
  stableStringify,
} from "@/lib/scoring/core";
import type {
  RunDistance,
  Sex,
  UnitSystem,
  Visibility,
} from "@/lib/scoring/core";
import type { CanonicalResultView } from "@/lib/server/scoreService";

/**
 * The saved result exactly as POST /api/score returns it.
 *
 * Type-only re-export: it is erased at build time, so no server module is
 * pulled into the browser bundle, but the compiler still fails if the route's
 * response contract and what the calculator renders ever drift apart.
 */
export type ScoreResultView = CanonicalResultView;

export const SCORE_ENDPOINT = "/api/score";

/**
 * Publication is OPT-IN (Group 4). The calculator sends `public` only when the
 * athlete ticks "Add my result to the public leaderboard", and `private`
 * otherwise. Scoring is identical either way; only a public, approved result
 * can receive a leaderboard placement. Visibility is part of the request draft,
 * so it is part of the submission signature (stale-result detection) and of
 * the server's request fingerprint (idempotency).
 */
export function submissionVisibility(publishToLeaderboard: boolean): Visibility {
  return publishToLeaderboard ? "public" : "private";
}

/**
 * The name used when the athlete leaves the field blank. A plain string the
 * contract already accepts (2–60 chars, clean) — the server's own absent-name
 * fallback ("Anonymous Athlete") is unchanged.
 */
export const ANONYMOUS_NAME = "Anonymous";

/** What the athlete has typed. Weights stay strings so empties survive. */
export type ScoreFormValues = {
  displayName: string;
  unitSystem: UnitSystem;
  /** Null until chosen: there is no default. */
  sex: Sex | null;
  bodyweight: string;
  bench: string;
  squat: string;
  deadlift: string;
  runDistance: RunDistance;
  /** Parsed from the run-time field; null while it is empty or unparseable. */
  runSeconds: number | null;
  /**
   * The run-time field exactly as shown. Only consulted when runSeconds is
   * null, to tell an empty field apart from a malformed one.
   */
  runTimeText?: string;
  visibility: Visibility;
};

/** One submission's inputs, in the athlete's ORIGINAL unit system. */
export type ScoreRequestDraft = {
  display_name: string;
  unit_system: UnitSystem;
  sex: Sex;
  bodyweight: number;
  bench: number;
  squat: number;
  deadlift: number;
  run_distance: RunDistance;
  run_seconds: number;
  visibility: Visibility;
};

export type ScoreRequestBody = ScoreRequestDraft & { idempotency_key: string };

export type SubmissionError = {
  /** Stable machine code, from the route envelope or generated locally. */
  code: string;
  /** Safe to show a person. Never echoes a submitted value. */
  message: string;
  /** Which input to point at, when the failure is about one. */
  field?: string;
  /**
   * True when tapping again, with nothing changed, could succeed — a transient
   * or server-side failure. False when the athlete has to adjust an entry
   * first. Either way nothing is cleared: every failure stays recoverable.
   */
  canRetry: boolean;
};

export type SubmissionOutcome =
  | { status: "ok"; result: ScoreResultView; replayed: boolean; emailKey: string | null }
  | { status: "error"; error: SubmissionError }
  /** A request was already in flight; this click did nothing. */
  | { status: "busy" };

// --- Draft building ----------------------------------------------------------

const FIELD_LABELS: Record<string, string> = {
  display_name: "Display name",
  sex: "Sex",
  bodyweight: "Bodyweight",
  bench: "Bench",
  squat: "Squat",
  deadlift: "Deadlift",
  run_distance: "Run distance",
  run_seconds: "Run time",
  visibility: "Visibility",
};

function label(field: string | undefined): string {
  return (field && FIELD_LABELS[field]) || "That entry";
}

/**
 * Failures the athlete has to fix before trying again. Everything not listed —
 * an unavailable dataset, a rate limit, a network drop, an internal error — can
 * succeed on an unchanged retry, which is exactly what the stored idempotency
 * key makes safe.
 */
const NEEDS_AN_EDIT: ReadonlySet<string> = new Set([
  "MISSING_EVENT",
  "MISSING_FIELD",
  "OUT_OF_RANGE",
  "INVALID_NUMBER",
  "IMPLAUSIBLE_RATIO",
  "INVALID_DISPLAY_NAME",
  "UNSUPPORTED_DISTANCE",
  "UNSUPPORTED_UNIT_SYSTEM",
  "INVALID_VISIBILITY",
  "INVALID_BODY",
  "UNKNOWN_FIELD",
  "PAYLOAD_TOO_LARGE",
]);

function parseWeightField(
  raw: string,
  field: string,
): { ok: true; value: number } | { ok: false; error: SubmissionError } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      error: {
        code: "MISSING_EVENT",
        field,
        message: `${label(field)} is required.`,
        canRetry: false,
      },
    };
  }

  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_NUMBER",
        field,
        message: `${label(field)} must be a number greater than zero.`,
        canRetry: false,
      },
    };
  }

  return { ok: true, value };
}

const RUN_DISTANCE_LABELS: Record<RunDistance, string> = {
  "3mi": "3-mile",
  "5k": "5K",
  "10k": "10K",
  half: "Half marathon",
  marathon: "Marathon",
};

/** Whole seconds as m:ss, or h:mm:ss from an hour up. */
export function formatRunTime(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = String(s % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

const MINUTES_ONLY_LIMIT_SECONDS = 100 * 60;

/** Distances entered as mm : ss only: their window ends at 99:59. */
export function isMinutesOnly(distance: RunDistance): boolean {
  return RUN_DISTANCES[distance].maxSeconds < MINUTES_ONLY_LIMIT_SECONDS;
}

/** A limit as the athlete would enter it: 99:59 rather than 1:39:59 for mm : ss. */
function formatLimit(seconds: number, distance: RunDistance): string {
  return isMinutesOnly(distance)
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : formatRunTime(seconds);
}

/** Set when a time is 100 minutes or more for a distance entered as mm : ss. */
export function runTimeTooLong(seconds: number, distance: RunDistance): string | null {
  return isMinutesOnly(distance) && seconds >= MINUTES_ONLY_LIMIT_SECONDS ? "Enter a time under 100 minutes." : null;
}

/** The accepted entered-time window for a distance, e.g. "5K: 11:40–99:59". */
export function runTimeRangeText(distance: RunDistance): string {
  const window = RUN_DISTANCES[distance];
  return `${RUN_DISTANCE_LABELS[distance]}: ${formatLimit(window.minSeconds, distance)}–${formatLimit(window.maxSeconds, distance)}`;
}

function runTimeRangeMessage(distance: RunDistance): string {
  const window = RUN_DISTANCES[distance];
  return `${RUN_DISTANCE_LABELS[distance]} time must be between ${formatLimit(window.minSeconds, distance)} and ${formatLimit(window.maxSeconds, distance)}.`;
}

function runTimeError(message: string, code = "INVALID_NUMBER"): SubmissionError {
  return { code, field: "run_seconds", message, canRetry: false };
}

/**
 * Parse the run-time field (m:ss or h:mm:ss). Out-of-range seconds or minutes
 * are an error, never corrected into a different, valid-looking time.
 */
export function parseRunTime(
  text: string,
): { ok: true; seconds: number } | { ok: false; error: SubmissionError } {
  const s = text.trim();
  if (!s) {
    return {
      ok: false,
      error: runTimeError("Enter your run time as mm:ss or hh:mm:ss.", "MISSING_EVENT"),
    };
  }

  const parts = s.split(":").map((p) => p.trim());
  if (
    (parts.length !== 2 && parts.length !== 3) ||
    parts.some((p) => !/^\d+$/.test(p))
  ) {
    return { ok: false, error: runTimeError("Enter your run time as mm:ss or hh:mm:ss.") };
  }

  const [hh, mm, ss] =
    parts.length === 3 ? parts.map(Number) : [0, ...parts.map(Number)];

  if (ss >= 60) {
    return { ok: false, error: runTimeError("Seconds must be between 00 and 59.") };
  }
  if (parts.length === 3 && mm >= 60) {
    return {
      ok: false,
      error: runTimeError("Minutes must be between 00 and 59 when hours are included."),
    };
  }

  const seconds = hh * 3600 + mm * 60 + ss;
  if (seconds <= 0) {
    return { ok: false, error: runTimeError("Enter a run time greater than zero.") };
  }
  return { ok: true, seconds };
}

/** Range hint in the athlete's own units, derived from the canonical bounds. */
function rangeHint(field: string, unitSystem: UnitSystem): string | null {
  const bounds =
    field === "bodyweight"
      ? VALIDATION_BOUNDS.bodyweightKg
      : field === "bench"
        ? VALIDATION_BOUNDS.benchKg
        : field === "squat"
          ? VALIDATION_BOUNDS.squatKg
          : field === "deadlift"
            ? VALIDATION_BOUNDS.deadliftKg
            : null;

  if (!bounds) return null;

  const min =
    unitSystem === "kg" ? bounds.min : Math.ceil(kilogramsToPounds(bounds.min));
  const max =
    unitSystem === "kg" ? bounds.max : Math.floor(kilogramsToPounds(bounds.max));

  return `${min}–${max} ${unitSystem}`;
}

/**
 * Turn a ScoringError — raised by the shared validator here, or reconstructed
 * from the route's error envelope — into copy the athlete can act on.
 */
export function describeScoringFailure(
  code: string,
  serverMessage: string,
  field: string | undefined,
  unitSystem: UnitSystem,
  runDistance?: RunDistance,
): SubmissionError {
  // Anything about a submitted value needs an edit before it can succeed;
  // everything else is transient and a plain retry may work.
  const needsAnEdit = NEEDS_AN_EDIT.has(code);
  const base = { code, field, canRetry: !needsAnEdit };

  switch (code) {
    case "MISSING_EVENT":
    case "MISSING_FIELD":
      return {
        ...base,
        message: `${label(field)} is required.`,
      };

    case "OUT_OF_RANGE": {
      if (field === "run_seconds" && runDistance && runDistance in RUN_DISTANCES) {
        return { ...base, message: runTimeRangeMessage(runDistance) };
      }
      const hint = field ? rangeHint(field, unitSystem) : null;
      return {
        ...base,
        message: hint
          ? `${label(field)} must be between ${hint}.`
          : `${label(field)} is outside the supported range.`,
      };
    }

    case "INVALID_NUMBER":
      return { ...base, message: `${label(field)} must be a valid number.` };

    case "IMPLAUSIBLE_RATIO":
      return {
        ...base,
        message: `That ${label(field).toLowerCase()} is very high for the bodyweight entered. Double-check both numbers.`,
      };

    case "INVALID_DISPLAY_NAME":
      return {
        ...base,
        message: "Please choose a different display name.",
        field: "display_name",
      };

    case "UNSUPPORTED_DISTANCE":
      return { ...base, message: "Choose one of the listed run distances." };

    case "UNSUPPORTED_UNIT_SYSTEM":
      return { ...base, message: "Choose either pounds or kilograms." };

    // Unreachable in practice — the calculator always sends a valid, explicit
    // visibility — but there is no chooser any more, so the copy must not send
    // the athlete looking for one.
    case "INVALID_VISIBILITY":
      return {
        ...base,
        field: undefined,
        message:
          "We couldn't send that submission correctly. Your entries are still here — please try again.",
      };

    case "IDEMPOTENCY_CONFLICT":
      return {
        ...base,
        field: undefined,
        message:
          "Your entries changed since the last attempt. Your numbers are still here — tap again to score them.",
      };

    case "INVALID_IDEMPOTENCY_KEY":
      return {
        ...base,
        field: undefined,
        message: "Something went wrong starting that submission. Try again.",
      };

    // Request-shape failures are this app's bug, not the athlete's. The route's
    // own wording ("Content-Type must be application/json") must never be shown
    // to a person, and there is no entry for them to correct.
    case "INVALID_BODY":
    case "UNKNOWN_FIELD":
      return {
        ...base,
        field: undefined,
        message:
          "We couldn't send that submission correctly. Your entries are still here — please try again, or reload the page if it keeps happening.",
      };

    case "DATASET_UNAVAILABLE":
    case "DATASET_INSUFFICIENT":
    case "DATASET_CORRUPT":
    case "SCORE_VERSION_MISMATCH":
      return {
        ...base,
        field: undefined,
        message:
          "Scoring is temporarily unavailable. Your entries are still here — please try again shortly.",
      };

    case "RATE_LIMITED":
      return {
        ...base,
        field: undefined,
        // The route's own message says how long to wait.
        message: serverMessage || "Too many requests. Please wait a minute.",
      };

    case "PAYLOAD_TOO_LARGE":
      return {
        ...base,
        field: undefined,
        message: "That submission was too large to send.",
      };

    case "NETWORK":
      return {
        ...base,
        field: undefined,
        message:
          "We couldn't reach the scoring service. Your entries are still here — check your connection and try again.",
      };

    default:
      return {
        ...base,
        field: undefined,
        message:
          serverMessage ||
          "Something went wrong. Your entries are still here — please try again.",
      };
  }
}

/**
 * Validate what the athlete typed and produce the request body.
 *
 * Sends the ORIGINAL values and unit system. No conversion, no Riegel
 * normalisation, and no score is computed in the browser.
 */
export function buildScoreRequestDraft(
  values: ScoreFormValues,
): { ok: true; draft: ScoreRequestDraft } | { ok: false; error: SubmissionError } {
  const weights: Array<[keyof ScoreFormValues & string, string]> = [
    ["bodyweight", values.bodyweight],
    ["bench", values.bench],
    ["squat", values.squat],
    ["deadlift", values.deadlift],
  ];

  const parsed: Record<string, number> = {};
  for (const [field, raw] of weights) {
    const result = parseWeightField(raw, field);
    if (!result.ok) return { ok: false, error: result.error };
    parsed[field] = result.value;
    // Asked beside bodyweight, so it is checked there, before the later steps.
    if (field === "bodyweight" && values.sex === null) {
      return { ok: false, error: describeScoringFailure("MISSING_FIELD", "", "sex", values.unitSystem) };
    }
  }
  const sex = values.sex as Sex;

  if (values.runSeconds === null) {
    // Say what is wrong with a malformed time rather than calling it missing.
    const typed = parseRunTime(values.runTimeText ?? "");
    return {
      ok: false,
      error: typed.ok
        ? runTimeError("Enter your run time as mm:ss or hh:mm:ss.", "MISSING_EVENT")
        : typed.error,
    };
  }

  if (!(values.runDistance in RUN_DISTANCES)) {
    return {
      ok: false,
      error: {
        code: "UNSUPPORTED_DISTANCE",
        field: "run_distance",
        message: "Choose one of the listed run distances.",
        canRetry: false,
      },
    };
  }

  const tooLong = runTimeTooLong(values.runSeconds, values.runDistance);
  if (tooLong) return { ok: false, error: runTimeError(tooLong, "OUT_OF_RANGE") };

  // The canonical validator, not a browser copy of it. Anything it rejects the
  // server would reject too, so this costs the athlete nothing but a round trip.
  let displayName: string;
  try {
    // A blank field becomes "Anonymous" — decided here, not left to the
    // server's absent-name fallback, so the leaderboard name is deliberate
    // and part of the fingerprinted request.
    displayName = parseDisplayName(
      values.displayName.trim() ? values.displayName : ANONYMOUS_NAME,
    );
    parseCanonicalBenchmark({
      sex,
      unitSystem: values.unitSystem,
      bodyweight: parsed.bodyweight,
      bench: parsed.bench,
      squat: parsed.squat,
      deadlift: parsed.deadlift,
      runDistance: values.runDistance,
      runSeconds: values.runSeconds,
    });
  } catch (error) {
    if (error instanceof ScoringError) {
      return {
        ok: false,
        error: describeScoringFailure(
          error.code,
          error.message,
          error.field,
          values.unitSystem,
          values.runDistance,
        ),
      };
    }
    throw error;
  }

  if (findBannedWord(displayName)) {
    return {
      ok: false,
      error: {
        code: "INVALID_DISPLAY_NAME",
        field: "display_name",
        message: "Please choose a different display name.",
        canRetry: false,
      },
    };
  }

  return {
    ok: true,
    draft: {
      display_name: displayName,
      unit_system: values.unitSystem,
      sex,
      bodyweight: parsed.bodyweight,
      bench: parsed.bench,
      squat: parsed.squat,
      deadlift: parsed.deadlift,
      run_distance: values.runDistance,
      run_seconds: values.runSeconds,
      visibility: values.visibility ?? DEFAULT_VISIBILITY,
    },
  };
}

// --- Idempotency -------------------------------------------------------------

export type IdempotencyRecord = { signature: string; key: string };

/**
 * Identity of a logical submission: every field the server folds into its
 * request fingerprint, and nothing else. Two drafts with the same signature are
 * the same submission, so they may share a key; anything else must not.
 */
export function submissionSignature(draft: ScoreRequestDraft): string {
  return stableStringify(draft);
}

function randomToken(): string {
  const webCrypto = globalThis.crypto;

  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }

  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    const bytes = webCrypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/** Url-safe, well inside the route's 8–128 character window. */
export function newIdempotencyKey(): string {
  return `sx-${randomToken()}`;
}

/**
 * One key per logical submission.
 *
 * Same inputs as last time -> the same key, so a retry after a timeout replays
 * the stored result instead of creating a second row. Any input changed -> a
 * new key, because reusing one for different inputs is a 409 by design.
 */
export function resolveIdempotency(
  previous: IdempotencyRecord | null,
  draft: ScoreRequestDraft,
  makeKey: () => string = newIdempotencyKey,
): IdempotencyRecord {
  const signature = submissionSignature(draft);
  if (previous && previous.signature === signature) return previous;
  return { signature, key: makeKey() };
}

// --- Response parsing --------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function member<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/**
 * Read the saved result out of a response body, FAIL CLOSED.
 *
 * A response missing a field is not patched up with an input or a default —
 * there is nothing here that could stand in for a server-owned value, so an
 * unreadable payload becomes an error the athlete can retry.
 */
export function parseScoreResponse(
  payload: unknown,
): { result: ScoreResultView; replayed: boolean; emailKey: string | null } | null {
  if (!isRecord(payload) || !isRecord(payload.result)) return null;
  const raw = payload.result;

  const resultId = str(raw.resultId);
  const hybridScore = num(raw.hybridScore);
  const strengthIndex = num(raw.strengthIndex);
  const enduranceIndex = num(raw.enduranceIndex);
  const strengthPercentile = num(raw.strengthPercentile);
  const endurancePercentile = num(raw.endurancePercentile);
  const tier = member(raw.tier, TIERS);
  const archetype = member(raw.archetype, ARCHETYPES);
  const moderationStatus = member(raw.moderationStatus, MODERATION_STATUSES);
  const verificationStatus = member(raw.verificationStatus, VERIFICATION_STATUSES);
  const provenance = member(raw.provenance, PROVENANCES);
  const visibility = member(raw.visibility, VISIBILITIES);
  const scoreVersion = str(raw.scoreVersion);
  const datasetVersionId = str(raw.datasetVersionId);
  const datasetLabel = str(raw.datasetLabel);
  const datasetKind = member(raw.datasetKind, DATASET_KINDS);
  const datasetSampleSize = num(raw.datasetSampleSize);
  const datasetConfidence = member(raw.datasetConfidence, DATASET_CONFIDENCE_TIERS);
  const calculatedAt = str(raw.calculatedAt);

  if (
    resultId === null ||
    hybridScore === null ||
    strengthIndex === null ||
    enduranceIndex === null ||
    strengthPercentile === null ||
    endurancePercentile === null ||
    tier === null ||
    archetype === null ||
    moderationStatus === null ||
    verificationStatus === null ||
    provenance === null ||
    visibility === null ||
    scoreVersion === null ||
    datasetVersionId === null ||
    datasetLabel === null ||
    datasetKind === null ||
    datasetSampleSize === null ||
    datasetConfidence === null ||
    calculatedAt === null
  ) {
    return null;
  }

  let leaderboard: ScoreResultView["leaderboard"] = null;
  if (raw.leaderboard !== null && raw.leaderboard !== undefined) {
    if (!isRecord(raw.leaderboard)) return null;
    const rank = num(raw.leaderboard.rank);
    const total = num(raw.leaderboard.total);
    if (rank === null || total === null) return null;
    leaderboard = { rank, total };
  }

  return {
    replayed: payload.idempotentReplay === true,
    // Present only while email is on. Lets this browser have the result emailed.
    emailKey: typeof payload.emailKey === "string" && /^[A-Za-z0-9_-]{43}$/.test(payload.emailKey) ? payload.emailKey : null,
    result: {
      resultId,
      hybridScore,
      strengthIndex,
      enduranceIndex,
      strengthPercentile,
      endurancePercentile,
      tier,
      archetype,
      moderationStatus,
      verificationStatus,
      provenance,
      visibility,
      scoreVersion,
      datasetVersionId,
      datasetLabel,
      datasetKind,
      datasetSampleSize,
      datasetConfidence,
      calculatedAt,
      leaderboard,
    },
  };
}

/**
 * The inputs an emailed results link returns with its saved result
 * (POST /api/email/open-result), FAIL CLOSED. They are what that result was scored
 * from, so the calculator shows them exactly as it would after scoring.
 */
export function parseSavedInputs(value: unknown): ScoreRequestDraft | null {
  if (!isRecord(value)) return null;
  const displayName = typeof value.display_name === "string" ? value.display_name : null;
  const unitSystem = member(value.unit_system, UNIT_SYSTEMS);
  const sex = member(value.sex, SEXES);
  const visibility = member(value.visibility, VISIBILITIES);
  const runDistance = isRunDistance(value.run_distance) ? value.run_distance : null;
  const weights = [value.bodyweight, value.bench, value.squat, value.deadlift].map(num);
  const runSeconds = num(value.run_seconds);
  if (
    displayName === null ||
    unitSystem === null ||
    sex === null ||
    visibility === null ||
    runDistance === null ||
    runSeconds === null ||
    !Number.isInteger(runSeconds) ||
    runSeconds <= 0 ||
    weights.some((w) => w === null || w <= 0)
  ) {
    return null;
  }
  const [bodyweight, bench, squat, deadlift] = weights as number[];
  return {
    display_name: displayName,
    unit_system: unitSystem,
    sex,
    bodyweight,
    bench,
    squat,
    deadlift,
    run_distance: runDistance,
    run_seconds: runSeconds,
    visibility,
  };
}

function readErrorEnvelope(payload: unknown): {
  code: string;
  message: string;
  field?: string;
} {
  if (isRecord(payload) && isRecord(payload.error)) {
    return {
      code: str(payload.error.code) ?? "INTERNAL",
      message: str(payload.error.message) ?? "",
      field: str(payload.error.field) ?? undefined,
    };
  }
  return { code: "INTERNAL", message: "" };
}

// --- The one request ---------------------------------------------------------

/** Mutable, caller-owned. The calculator keeps exactly one in a ref. */
export type SubmissionSession = {
  inFlight: boolean;
  idempotency: IdempotencyRecord | null;
};

export function createSubmissionSession(): SubmissionSession {
  return { inFlight: false, idempotency: null };
}

export type SubmitOptions = {
  fetchImpl?: typeof fetch;
  makeKey?: () => string;
};

/**
 * The single request the calculator makes.
 *
 * Refuses to start while one is in flight, so a double click cannot produce two
 * submissions. The athlete's inputs are never touched here — a failure returns
 * an error and leaves both the form and the stored key alone, so tapping again
 * retries the identical submission rather than creating a second one.
 */
export async function submitScore(
  session: SubmissionSession,
  draft: ScoreRequestDraft,
  options: SubmitOptions = {},
): Promise<SubmissionOutcome> {
  if (session.inFlight) return { status: "busy" };

  // Called through a wrapper: some engines reject a `fetch` reference that has
  // been detached from the global object.
  const fetchImpl =
    options.fetchImpl ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init));

  session.inFlight = true;

  try {
    const record = resolveIdempotency(
      session.idempotency,
      draft,
      options.makeKey ?? newIdempotencyKey,
    );
    session.idempotency = record;

    const body: ScoreRequestBody = { ...draft, idempotency_key: record.key };

    let response: Response;
    try {
      response = await fetchImpl(SCORE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      return {
        status: "error",
        error: describeScoringFailure("NETWORK", "", undefined, draft.unit_system),
      };
    }

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const envelope = readErrorEnvelope(payload);
      const error = describeScoringFailure(
        envelope.code,
        envelope.message,
        envelope.field,
        draft.unit_system,
        draft.run_distance,
      );

      // The stored key belongs to a different submission, so the next attempt
      // must not reuse it. Nothing the athlete entered is discarded.
      if (envelope.code === "IDEMPOTENCY_CONFLICT") {
        session.idempotency = null;
      }

      return { status: "error", error };
    }

    const parsed = parseScoreResponse(payload);
    if (!parsed) {
      return {
        status: "error",
        error: {
          code: "MALFORMED_RESPONSE",
          message:
            "We couldn't read the result that came back. Your entries are still here — please try again.",
          canRetry: true,
        },
      };
    }

    return { status: "ok", result: parsed.result, replayed: parsed.replayed, emailKey: parsed.emailKey };
  } finally {
    session.inFlight = false;
  }
}
