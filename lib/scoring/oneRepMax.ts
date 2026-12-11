// Estimated one-rep max from a set of weight × reps (Epley).
//
// Input normalisation only, not scoring: the calculator turns a set into an
// estimated max BEFORE it builds the score request, so POST /api/score and
// lib/scoring/core see an ordinary max and validate it like a typed one.
// Unit-agnostic: the estimate is in whatever unit the weight was entered in.
//
// PURE MODULE — safe to unit test.

/** Sets above this many reps are too unreliable to estimate a max from. */
export const MAX_ESTIMATE_REPS = 10;

export const REPS_TOO_HIGH_MESSAGE = "Use a set of 10 reps or fewer";
export const REPS_MISSING_MESSAGE = "Enter how many reps you did (1–10).";
export const REPS_INVALID_MESSAGE = "Enter reps as a whole number from 1 to 10.";

/** Epley: weight × (1 + reps / 30). One rep is the weight itself. */
export function estimateOneRepMax(weight: number, reps: number): number {
  if (reps === 1) return weight;
  return weight * (1 + reps / 30);
}

export type RepsCheck = { ok: true; reps: number } | { ok: false; message: string };

/** Reps as typed: a whole number from 1 to MAX_ESTIMATE_REPS. */
export function parseReps(text: string): RepsCheck {
  const s = text.trim();
  if (!s) return { ok: false, message: REPS_MISSING_MESSAGE };
  if (!/^\d+$/.test(s)) return { ok: false, message: REPS_INVALID_MESSAGE };
  const reps = Number(s);
  if (reps > MAX_ESTIMATE_REPS) return { ok: false, message: REPS_TOO_HIGH_MESSAGE };
  if (reps < 1) return { ok: false, message: REPS_INVALID_MESSAGE };
  return { ok: true, reps };
}

/**
 * The max to submit for a weight × reps entry, as a form string: "" until both
 * fields hold a usable value. One rep passes the weight through unchanged; a
 * real estimate is rounded to a whole unit (no false precision).
 */
export function estimatedMaxInput(weightText: string, repsText: string): string {
  const weight = Number(weightText);
  const reps = parseReps(repsText);
  if (!weightText.trim() || !Number.isFinite(weight) || weight <= 0 || !reps.ok) return "";
  if (reps.reps === 1) return weightText.trim();
  return String(Math.round(estimateOneRepMax(weight, reps.reps)));
}
