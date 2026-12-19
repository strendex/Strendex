// Running paces and distances for the Blueprint plan engine. Pure module.
//
// Paces are worked out from the athlete's own run, converted to a 5K-equivalent
// time with the Riegel exponent and distances kept in lib/scoring/core — no
// second copy of either. Nothing here feeds a score.
//
// DO NOT "FIX" THE EXPONENT TO MATCH THE SCORE. From score version 3.0.0 the
// scoring conversion (lib/scoring/core/v3/endurance.ts) deliberately differs
// from these training paces. Scoring is fitted so the same fitness scores about
// the same at any distance; paces keep Riegel's 1.06.

import { KM_PER_MILE } from "@/lib/athleteReview/runVolume";
import { RIEGEL_EXPONENT, distanceMetres, type RunDistance } from "@/lib/scoring/core";
import type { PaceRange, PlanDistance } from "./types";

/** Multipliers on the 5K-equivalent pace: [fast end, slow end]. */
export const PACE_ZONES = {
  easy: [1.28, 1.37],
  tempo: [1.055, 1.09],
  interval: [0.99, 1.02],
} as const;

export const PACE_ROUND_SECONDS = 5;

const FIVE_K_METRES = 5000;

export const roundTo = (value: number, step: number) => Math.round(value / step + 1e-9) * step;

/** A run time converted to another distance with Riegel (T2 = T1 × (D2 / D1)^1.06). */
export function equivalentSeconds(run: { distance: RunDistance; seconds: number }, to: RunDistance): number {
  if (run.distance === to) return run.seconds;
  return run.seconds * Math.pow(distanceMetres(to) / distanceMetres(run.distance), RIEGEL_EXPONENT);
}

/** The run as a 5K time, unrounded. A 5K passes through unchanged. */
export function fiveKEquivalentSeconds(run: { distance: RunDistance; seconds: number }): number {
  return equivalentSeconds(run, "5k");
}

/** "4:30", or "1:02:05" past the hour. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** "mm:ss" or "h:mm:ss" to seconds; null when the text is not a time. */
export function parseClock(text: string): number | null {
  const m = text.trim().match(/^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/);
  if (!m || (m[1] && Number(m[2]) > 59)) return null;
  const seconds = (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]);
  return seconds > 0 ? seconds : null;
}

/** A range from two unrounded per-km paces, rounded to 5 s in each unit on its own. */
export function paceRangeFromSecPerKm(fastSecPerKm: number, slowSecPerKm: number): PaceRange {
  const fastKm = roundTo(fastSecPerKm, PACE_ROUND_SECONDS);
  const slowKm = roundTo(slowSecPerKm, PACE_ROUND_SECONDS);
  const fastMi = roundTo(fastSecPerKm * KM_PER_MILE, PACE_ROUND_SECONDS);
  const slowMi = roundTo(slowSecPerKm * KM_PER_MILE, PACE_ROUND_SECONDS);
  const show = (a: number, b: number, unit: string) =>
    a === b ? `${formatClock(a)} /${unit}` : `${formatClock(a)}–${formatClock(b)} /${unit}`;
  return {
    fastSecPerKm: fastKm,
    slowSecPerKm: slowKm,
    fastSecPerMi: fastMi,
    slowSecPerMi: slowMi,
    display: { km: show(fastKm, slowKm, "km"), mi: show(fastMi, slowMi, "mi") },
  };
}

/** A training zone from the base (5K-equivalent) pace in seconds per km. */
export function zoneRange(basePaceSecPerKm: number, zone: keyof typeof PACE_ZONES): PaceRange {
  const [fast, slow] = PACE_ZONES[zone];
  return paceRangeFromSecPerKm(basePaceSecPerKm * fast, basePaceSecPerKm * slow);
}

/** The middle of a range as displayed in km, used to turn minutes into distance. */
export function midSecPerKm(range: PaceRange): number {
  return (range.fastSecPerKm + range.slowSecPerKm) / 2;
}

const formatAmount = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** An unrounded distance in km, shown to the nearest half unit in both km and mi. */
export function planDistance(km: number): PlanDistance {
  const k = roundTo(km, 0.5);
  const mi = roundTo(km / KM_PER_MILE, 0.5);
  return { exactKm: km, km: k, mi, display: { km: `≈${formatAmount(k)} km`, mi: `≈${formatAmount(mi)} mi` } };
}

/**
 * A week's distance: the sessions' unrounded estimates added up, then rounded
 * once in each unit. Adding already-rounded session distances would let the
 * rounding alone move a weekly total by more than the running did.
 */
export function sumDistances(parts: PlanDistance[]): PlanDistance | null {
  if (parts.length === 0) return null;
  return planDistance(parts.reduce((a, p) => a + p.exactKm, 0));
}

/** The race distance in km, for a time trial. */
export function distanceKm(distance: RunDistance): number {
  return distanceMetres(distance) / 1000;
}

export const FIVE_K_KM = FIVE_K_METRES / 1000;
