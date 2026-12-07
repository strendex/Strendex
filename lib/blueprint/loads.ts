// Lift loads for the Blueprint plan engine. Pure module.
//
// Every weight is worked out natively in each unit: kg in 2.5 kg steps on a
// 20 kg bar, lb in 5 lb steps on a 45 lb bar. A plate weight is never
// converted from the other unit and then rounded. The entered lift is read back
// from the diagnosis' benchmark in the athlete's unit, converted exactly for
// the other unit, and treated as their current one-rep max.

import { kilogramsToPounds, poundsToKilograms } from "@/lib/scoring/core/units";
import type { LiftId, WeightUnit, Weights } from "./types";

export const WEIGHT_UNITS: Record<WeightUnit, { step: number; bar: number }> = {
  kg: { step: 2.5, bar: 20 },
  lb: { step: 5, bar: 45 },
};

/** A weight in each unit, from a function worked out natively per unit. */
export function inBothUnits(fn: (unit: WeightUnit) => number): Weights {
  return { kg: fn("kg"), lb: fn("lb") };
}

/** The same weight in another unit, exactly — not rounded. */
export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return value;
  return to === "lb" ? kilogramsToPounds(value) : poundsToKilograms(value);
}

/** The nearest half unit: how a converted lift is shown, as on the rest of the site. */
export const toHalf = (value: number) => Math.round(value * 2) / 2;

export const WORKING_FRACTION = 0.78;
export const TEST_LIGHT_FRACTION = 0.9;
export const LIGHT_DAY_STEPS_DOWN = 2;

/** Steps added to the week-1 weight, by week (1–7), for a building lift. */
export const BUILD_STEPS = [0, 0, 1, 1, 2, 2, 3] as const;
/** Maintenance lifts (ENDURANCE FOCUS) add one step from week 5 only. */
export const MAINTENANCE_STEPS = [0, 0, 0, 0, 1, 1, 1] as const;

export const LIFT_LABEL: Record<LiftId, string> = { bench: "Bench", squat: "Squat", deadlift: "Deadlift" };
export const LEG_LIFTS: readonly LiftId[] = ["squat", "deadlift"];

/** Rounded to the nearest whole step, computed in step units so no float drift is kept. */
export function roundToStep(value: number, step: number): number {
  const steps = Math.round(value / step + 1e-9);
  return Number((steps * step).toFixed(2));
}

const atLeastBar = (weight: number, unit: WeightUnit) => Math.max(WEIGHT_UNITS[unit].bar, weight);

/** Week 1–2 working weight: 78% of the entered lift, to the step, never below the bar. */
export function weekOneWeight(entered: number, unit: WeightUnit): number {
  return atLeastBar(roundToStep(WORKING_FRACTION * entered, WEIGHT_UNITS[unit].step), unit);
}

/** The working weight in weeks 1–7. */
export function workingWeight(weekOne: number, week: number, progression: "build" | "maintenance", unit: WeightUnit): number {
  const steps = (progression === "build" ? BUILD_STEPS : MAINTENANCE_STEPS)[Math.min(week, 7) - 1];
  return Number((weekOne + steps * WEIGHT_UNITS[unit].step).toFixed(2));
}

/** Light-day weight: two steps under the working weight, never below the bar. */
export function lightWeight(working: number, unit: WeightUnit): number {
  return atLeastBar(Number((working - LIGHT_DAY_STEPS_DOWN * WEIGHT_UNITS[unit].step).toFixed(2)), unit);
}

/** Week-8 light sets: 90% of the week-1 weight, to the step, never below the bar. */
export function testLightWeight(weekOne: number, unit: WeightUnit): number {
  return atLeastBar(roundToStep(TEST_LIGHT_FRACTION * weekOne, WEIGHT_UNITS[unit].step), unit);
}

/**
 * Warm-up sets before a working weight: the empty bar × 10, 60% × 5, 80% × 3.
 * Only sets lighter than the working weight are kept, rising, with no repeats;
 * a working weight that is the bar itself needs none.
 */
export function warmUpSets(working: number, unit: WeightUnit): { weight: number; reps: number }[] {
  const { step, bar } = WEIGHT_UNITS[unit];
  const candidates = [
    { weight: bar, reps: 10 },
    { weight: roundToStep(0.6 * working, step), reps: 5 },
    { weight: roundToStep(0.8 * working, step), reps: 3 },
  ];
  const out: { weight: number; reps: number }[] = [];
  for (const c of candidates) {
    const last = out.length > 0 ? out[out.length - 1].weight : -Infinity;
    if (c.weight < working && c.weight > last && c.weight >= bar) out.push(c);
  }
  return out;
}

export function formatWeight(weight: number, unit: WeightUnit): string {
  return `${Number.isInteger(weight) ? weight : weight.toFixed(1)} ${unit}`;
}
