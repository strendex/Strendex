// Athlete type for score version 3.0.0.
//
// PURE MODULE — no database, HTTP, environment, or React dependencies.
//
// Same seven names as 2.0.0 (../formulas.ts getArchetype). What changed: a name
// that praises one side now needs that side to be good in itself, not only
// better than the other one. Anyone who misses a gate is a Base Builder.

import type { Archetype } from "../types";

export const LABEL_GATES_V3 = {
  /** Both sides under this: Base Builder. */
  bothLow: 25,
  /** Both sides at or over this: Power Hybrid. */
  bothHigh: 75,
  /**
   * Beast and Machine: the gap, and the least the leading side may be. Running
   * needs more because its reference is everyone who entered a 5 km race, while
   * the lifting reference is people who train. 75 is also the Power Hybrid bar.
   */
  farGap: 35,
  beastLead: 60,
  machineLead: 75,
  /** Balanced: the widest the gap may be, and the least the higher side may be. */
  balancedGap: 8,
  balancedLead: 40,
  /** Leaning: the least each side may be. */
  leaningLead: 40,
  leaningOther: 25,
} as const;

export function getArchetypeV3(strengthPercentile: number, endurancePercentile: number): Archetype {
  const g = LABEL_GATES_V3;
  const lead = Math.max(strengthPercentile, endurancePercentile);
  const other = Math.min(strengthPercentile, endurancePercentile);
  const gap = lead - other;
  const strengthLeads = strengthPercentile > endurancePercentile;

  if (lead < g.bothLow) return "BASE BUILDER";
  if (other >= g.bothHigh) return "POWER HYBRID";
  if (gap >= g.farGap) {
    if (strengthLeads) return lead >= g.beastLead ? "STRENGTH BEAST" : "BASE BUILDER";
    if (lead >= g.machineLead) return "ENDURANCE MACHINE";
    // Short of Machine with a real strength side is Leaning. Falling straight to
    // Base Builder would make some people's label worse for running faster.
    return other >= g.leaningOther ? "ENDURANCE-LEANING HYBRID" : "BASE BUILDER";
  }
  if (gap <= g.balancedGap) return lead < g.balancedLead ? "BASE BUILDER" : "BALANCED HYBRID";
  if (lead < g.leaningLead || other < g.leaningOther) return "BASE BUILDER";
  return strengthLeads ? "STRENGTH-LEANING HYBRID" : "ENDURANCE-LEANING HYBRID";
}
