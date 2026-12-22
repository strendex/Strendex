// How a saved result's athlete type and tier are written, and which emblem
// goes with the type. Both come from the server; nothing is worked out here.

import type { Archetype, Tier } from "@/lib/scoring/core";

/** The hyphens don't break, so "Strength-" is never left alone on a line. */
export const ATHLETE_TYPE: Record<Archetype, { name: string; emblem: string }> = {
  "STRENGTH BEAST": { name: "Strength Beast", emblem: "strength-beast" },
  "ENDURANCE MACHINE": { name: "Endurance Machine", emblem: "endurance-machine" },
  "BALANCED HYBRID": { name: "Balanced Hybrid", emblem: "balanced-hybrid" },
  "POWER HYBRID": { name: "Power Hybrid", emblem: "power-hybrid" },
  "STRENGTH-LEANING HYBRID": { name: "Strength\u2011leaning hybrid", emblem: "strength-leaning-hybrid" },
  "ENDURANCE-LEANING HYBRID": { name: "Endurance\u2011leaning hybrid", emblem: "endurance-leaning-hybrid" },
  "BASE BUILDER": { name: "Base Builder", emblem: "base-builder" },
};

/** The tiers, highest first, with the scores each covers. */
export const TIER_ROWS: ReadonlyArray<{ tier: Tier; name: string; range: string }> = [
  { tier: "WORLD CLASS", name: "World class", range: "90+" },
  { tier: "ELITE", name: "Elite", range: "75–89" },
  { tier: "ADVANCED", name: "Advanced", range: "60–74" },
  { tier: "INTERMEDIATE", name: "Intermediate", range: "40–59" },
  { tier: "NOVICE", name: "Novice", range: "0–39" },
];

export function tierRow(tier: Tier) {
  return TIER_ROWS.find((row) => row.tier === tier) ?? TIER_ROWS[TIER_ROWS.length - 1];
}
