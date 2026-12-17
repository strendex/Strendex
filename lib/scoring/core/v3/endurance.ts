// Running for score version 3.0.0: every run as a 5K time, ranked within sex.
//
// PURE MODULE — no database, HTTP, environment, or React dependencies.
//
// 2.0.0 (half-marathon seconds, Riegel 1.06, ../units.ts) stays the rule for
// every result and order made with it.
//
// DO NOT "FIX" THE EXPONENTS TO MATCH. The scoring conversion here deliberately
// differs from the Blueprint's training paces (lib/blueprint/paces.ts, Riegel
// 1.06). This one is fitted so the same fitness scores about the same whichever
// distance is entered; the paces are a coaching rule. Changing either to match
// the other would move scores or training paces for no reason.
//
// The numbers in runModel.json are written by
// scripts/scoring-dataset/build_endurance.py. Never edit them by hand.

import { ScoringError } from "../errors";
import type { RunDistance } from "../types";
import { distanceMetres, isRunDistance } from "../units";
import model from "./runModel.json";

/** 3 miles is so close to 5K that one fixed exponent does. */
const THREE_MILE_EXPONENT = 1.07;

/** 5K seconds at each end of the 0-100 endurance value. Must match build_endurance.py. */
export const FIVE_K_SECONDS_V3 = { top: 600, bottom: 6600 } as const;

type Fit = (typeof model)[keyof typeof model];

const fitted = (fit: Fit, seconds: number) => Math.exp(fit.intercept + fit.slope * Math.log(seconds));

/**
 * Unrounded 5K time for a run. Outside the times the fit was made on, the pace
 * relationship at the nearest end is kept, so it is never stretched further
 * than the data goes.
 */
function fiveKSeconds(seconds: number, distance: RunDistance): number {
  if (distance === "5k") return seconds;
  if (distance === "3mi") {
    return seconds * Math.pow(distanceMetres("5k") / distanceMetres("3mi"), THREE_MILE_EXPONENT);
  }
  const fit = model[distance];
  const held = Math.min(Math.max(seconds, fit.fromSeconds), fit.toSeconds);
  return fitted(fit, held) * (seconds / held);
}

/** A run as whole 5K seconds: the number that is stored and ranked. */
export function toFiveKSecondsV3(seconds: number, distance: RunDistance): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new ScoringError("INVALID_NUMBER", "Run time must be a positive, finite number of seconds.", "runSeconds");
  }
  if (!isRunDistance(distance)) {
    throw new ScoringError("UNSUPPORTED_DISTANCE", "Unsupported running distance.", "runDistance");
  }
  return Math.round(fiveKSeconds(seconds, distance));
}

/** The other way round: the time at `distance` that converts to this 5K time. Whole seconds. */
export function fromFiveKSecondsV3(seconds: number, distance: RunDistance): number {
  if (distance === "5k") return Math.round(seconds);
  if (distance === "3mi") {
    return Math.round(seconds / Math.pow(distanceMetres("5k") / distanceMetres("3mi"), THREE_MILE_EXPONENT));
  }
  const fit = model[distance];
  const low = fitted(fit, fit.fromSeconds);
  const high = fitted(fit, fit.toSeconds);
  if (seconds <= low) return Math.round((seconds / low) * fit.fromSeconds);
  if (seconds >= high) return Math.round((seconds / high) * fit.toSeconds);
  return Math.round(Math.exp((Math.log(seconds) - fit.intercept) / fit.slope));
}

/** 0-100 from a 5K time, three decimals. The value that gets ranked, not a percentile. */
export function enduranceIndexV3(fiveK: number): number {
  const { top, bottom } = FIVE_K_SECONDS_V3;
  const index = (100 * (bottom - fiveK)) / (bottom - top);
  return Math.min(100, Math.max(0, Number(index.toFixed(3))));
}

/** The 5K time behind a ranked value. */
export function fiveKSecondsFromIndexV3(index: number): number {
  const { top, bottom } = FIVE_K_SECONDS_V3;
  return bottom - (index / 100) * (bottom - top);
}
