// The calculator's lb/kg switch.
//
// PURE MODULE: no React, no DOM.
//
// The switch sits on step 1 (bodyweight) and step 2 (lifts), so one tap changes
// the unit of numbers the athlete can see AND of numbers on the other step.
//   * Numbers on the step where the switch is tapped keep their value; only the
//     label changes. The athlete is saying what unit they are typing in.
//   * Numbers on the other step are out of sight, so they are converted and
//     still mean the same weight: 180 lb never silently becomes 180 kg.
//   * A converted number that was not edited goes back to exactly what was
//     typed when the unit is switched back: 180 lb → 81.6 kg → 180 lb.
//
// What is sent to POST /api/score is still the number on screen and the unit
// beside it; the server converts and validates as it always has.

import { kilogramsToPounds, poundsToKilograms, type UnitSystem } from "@/lib/scoring/core";

export const WEIGHT_FIELDS = ["bodyweight", "bench", "squat", "deadlift"] as const;
export type WeightField = (typeof WEIGHT_FIELDS)[number];
export type Weights = Record<WeightField, string>;

/** For a converted number: what it shows now, and what the athlete had typed. */
export type ConvertedFrom = Partial<Record<WeightField, { shown: string; typed: string; unit: UnitSystem }>>;

/** The weights that are on screen on each step. */
export const FIELDS_ON_STEP: Record<1 | 2, readonly WeightField[]> = {
  1: ["bodyweight"],
  2: ["bench", "squat", "deadlift"],
};

/** The same weight in the other unit, to one decimal. Anything that is not a weight is left as typed. */
export function convertWeightText(text: string, to: UnitSystem): string {
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value) || value <= 0) return text;
  const converted = to === "kg" ? poundsToKilograms(value) : kilogramsToPounds(value);
  return String(Math.round(converted * 10) / 10);
}

export function switchUnits(
  current: { unit: UnitSystem; weights: Weights; converted: ConvertedFrom },
  to: UnitSystem,
  onScreen: readonly WeightField[],
): { unit: UnitSystem; weights: Weights; converted: ConvertedFrom } {
  if (to === current.unit) return current;
  const weights = { ...current.weights };
  const converted: ConvertedFrom = { ...current.converted };

  for (const field of WEIGHT_FIELDS) {
    const text = weights[field];
    const from = converted[field];
    // Still the number we converted, going back to the unit it was typed in.
    if (from && from.shown === text && from.unit === to) {
      weights[field] = from.typed;
      delete converted[field];
      continue;
    }
    delete converted[field];
    if (onScreen.includes(field)) continue;
    const shown = convertWeightText(text, to);
    if (shown === text) continue;
    weights[field] = shown;
    converted[field] = { shown, typed: text, unit: current.unit };
  }
  return { unit: to, weights, converted };
}
