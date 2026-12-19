// Weekly running distance: canonical buckets and their km / mi labels.
// Pure module — no I/O.
//
// The stored answer is always one of the canonical bucket codes below, and the
// codes are the questionnaire's kilometre bands: none | u10 | 10_20 | 21_35 |
// 36_50 | 50p. The distance unit the athlete picks only changes how a band is
// LABELLED — it is never stored, never sent to the server, and never
// converted back. Every label, in either unit, is derived from the same
// kilometre endpoints in one step, so nothing is converted twice.
//
// Only the endpoints the original labels state are used ("10–20 km" means 10
// and 20). No boundary between bands is invented: the kilometre labels leave
// the same small gaps they always had (20–21, 35–36). Mile labels are those
// same endpoints converted and rounded to the nearest half mile — a runner's
// precision, not a false tenth — and read "About …", with the kilometre band
// beneath them. Half-mile rounding keeps neighbouring mile bands apart (…22
// then 22.5…), so no two labels overlap.

import type { UnitSystem } from "./types";

export type DistanceUnit = "km" | "mi";

export const WEEKLY_RUN_VOLUME_VALUES = ["none", "u10", "10_20", "21_35", "36_50", "50p"] as const;
export type WeeklyRunVolume = (typeof WEEKLY_RUN_VOLUME_VALUES)[number];

export const KM_PER_MILE = 1.609344;

/** Each bucket's endpoints in kilometres, exactly as the original labels state them. */
export const WEEKLY_RUN_BANDS_KM: Record<
  Exclude<WeeklyRunVolume, "none">,
  { under: number } | { from: number; to: number } | { over: number }
> = {
  u10: { under: 10 },
  "10_20": { from: 10, to: 20 },
  "21_35": { from: 21, to: 35 },
  "36_50": { from: 36, to: 50 },
  "50p": { over: 50 },
};

export const NO_RUNNING_LABEL = "I don't currently run";

/** A kilometre endpoint in `unit`: whole kilometres, or miles to the nearest half. */
export function formatDistance(km: number, unit: DistanceUnit): string {
  return unit === "km" ? String(km) : String(Math.round((km / KM_PER_MILE) * 2) / 2);
}

/** The band's range in `unit` without wording, e.g. "10–20 km" or "13–22 mi". */
function bandRange(value: Exclude<WeeklyRunVolume, "none">, unit: DistanceUnit): string {
  const band = WEEKLY_RUN_BANDS_KM[value];
  const d = (km: number) => formatDistance(km, unit);
  if ("under" in band) return `under ${d(band.under)} ${unit}`;
  if ("over" in band) return `over ${d(band.over)} ${unit}`;
  return `${d(band.from)}–${d(band.to)} ${unit}`;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Label for one bucket in one unit: "10–20 km", or the approximate
 * "About 6–12.5 mi" / "Under 6 mi" / "Over 31 mi".
 */
export function weeklyRunVolumeLabel(value: WeeklyRunVolume, unit: DistanceUnit): string {
  if (value === "none") return NO_RUNNING_LABEL;
  const range = bandRange(value, unit);
  if (unit === "km" || value === "u10" || value === "50p") return capitalise(range);
  return `About ${range}`;
}

/** Every bucket with its label in `unit`, in canonical order. */
export function weeklyRunVolumeOptions(unit: DistanceUnit): { value: WeeklyRunVolume; label: string }[] {
  return WEEKLY_RUN_VOLUME_VALUES.map((value) => ({ value, label: weeklyRunVolumeLabel(value, unit) }));
}

/**
 * The bucket as the review engine reads it: the canonical kilometre band and
 * its approximate mile equivalent, in the athlete's own unit first. The unit
 * comes from the calculator (lb → miles first); the band is the same either
 * way, so the meaning never depends on what the questionnaire displayed.
 */
export function weeklyRunVolumePromptLabel(value: WeeklyRunVolume, unitSystem: UnitSystem): string {
  if (value === "none") return "No current running";
  const km = bandRange(value, "km");
  const mi = bandRange(value, "mi");
  // "about 13–21.5 mi", "under about 6 mi", "over about 31 mi"
  const approxMi = value === "u10" || value === "50p" ? mi.replace(" ", " about ") : `about ${mi}`;
  return unitSystem === "lb"
    ? `${capitalise(approxMi)} per week (canonical band: ${km})`
    : `${capitalise(km)} per week (${approxMi})`;
}

/** The calculator's unit system decides the default distance unit. */
export function defaultDistanceUnit(unitSystem: UnitSystem): DistanceUnit {
  return unitSystem === "lb" ? "mi" : "km";
}

export function isDistanceUnit(value: unknown): value is DistanceUnit {
  return value === "km" || value === "mi";
}
