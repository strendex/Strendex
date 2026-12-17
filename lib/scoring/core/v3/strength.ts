// Strength for score version 3.0.0: lifts adjusted for bodyweight, within sex.
//
// PURE MODULE — no database, HTTP, environment, or React dependencies.
//
// 2.0.0 keeps its own formulas (../formulas.ts) for every result and order made
// with them.
//
// The numbers in strengthModel.json are written by
// scripts/scoring-dataset/build_strength.py. Never edit them by hand: they
// belong to one exact reference population (data/scoring/3.0.0/strength.json).

import { ScoringError } from "../errors";
import model from "./strengthModel.json";

export const SEXES = ["male", "female"] as const;
export type Sex = (typeof SEXES)[number];

const LIFTS = ["squat", "bench", "deadlift"] as const;

export type StrengthInput = {
  sex: Sex;
  bodyweightKg: number;
  benchKg: number;
  squatKg: number;
  deadliftKg: number;
};

export function isSex(value: unknown): value is Sex {
  return typeof value === "string" && (SEXES as readonly string[]).includes(value);
}

/**
 * How far each lift is from the middle of the reference for this sex and
 * bodyweight, in standard deviations of that lift.
 */
export function liftStandingsV3(input: StrengthInput): Record<(typeof LIFTS)[number], number> {
  const { sex, bodyweightKg } = input;
  if (!isSex(sex)) {
    throw new ScoringError("MISSING_FIELD", "Sex must be 'male' or 'female'.", "sex");
  }
  const kilos = { squat: input.squatKg, bench: input.benchKg, deadlift: input.deadliftKg };
  const { referenceBodyweightKg, lifts } = model[sex];
  const u = Math.log(bodyweightKg / referenceBodyweightKg);

  const standing = { squat: 0, bench: 0, deadlift: 0 };
  for (const lift of LIFTS) {
    const m = lifts[lift];
    // The fitted curve flattens and then bends down at very high bodyweights.
    // Hold it at its top, so being heavier never makes the same lift count more.
    const at = Math.min(u, -m.bodyweight / (2 * m.bodyweightSquared));
    const expected = m.bodyweightSquared * at * at + m.bodyweight * at + m.centreLogKg;
    standing[lift] = (Math.log(kilos[lift]) - expected) / m.spread;
  }
  return standing;
}

/** A standing as the share of people below it, 0-100, if that lift follows a normal curve. For charts only. */
export function standingToShareV3(standing: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(standing));
  const tail =
    Math.exp((-standing * standing) / 2) *
    0.3989422804 *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return 100 * (standing < 0 ? tail : 1 - tail);
}

/**
 * 0-100, where 50 is the middle of the reference for that sex and 10 points is
 * one standard deviation of a single lift. It is the value that gets ranked,
 * not a percentile.
 *
 * Each lift is compared with what the reference lifts at the same bodyweight,
 * so a light and a heavy athlete of the same standing get the same value.
 */
export function strengthIndexV3(input: StrengthInput): number {
  const standing = liftStandingsV3(input);
  const total = LIFTS.reduce((sum, lift) => sum + standing[lift], 0);

  const index = 50 + (10 * total) / LIFTS.length;
  if (!Number.isFinite(index)) {
    throw new ScoringError("INVALID_NUMBER", "Lifts and bodyweight must be positive numbers.", "strength");
  }
  return Math.min(100, Math.max(0, Number(index.toFixed(3))));
}
