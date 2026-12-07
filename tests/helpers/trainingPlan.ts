// Sample athletes for the plan-engine tests. One source: lib/blueprint/devSample.ts
// (also used by the sample printer and the locked design preview route).

export {
  BASE_ANSWERS,
  PLAN_DATASET,
  REFERENCE_ATHLETE,
  answersFor,
  athleteInput,
  buildAthlete,
  type AthleteSpec,
} from "../../lib/blueprint/devSample";

import type { PlanText, TrainingPlan, WeightUnit } from "../../lib/blueprint/types";

/**
 * The plan as it read before weights were stored in both units: one weight
 * unit, every weight a plain number, every piece of text a { km, mi } pair.
 * Used to check that a plan in the athlete's own unit is unchanged.
 */
export function planInOneUnit(plan: TrainingPlan, unit: WeightUnit): unknown {
  const text = (t: PlanText) => ("kg" in t ? { km: t[unit], mi: t[unit] } : t);
  return {
    ...plan,
    units: { weight: unit, runDefault: plan.units.runDefault, step: plan.units.step[unit], bar: plan.units.bar[unit] },
    goal: {
      ...plan.goal,
      lifts: plan.goal.lifts.map((l) => ({
        ...l,
        current: l.current[unit],
        target: l.target?.[unit] ?? null,
        targetRaw: l.targetRaw?.[unit] ?? null,
      })),
    },
    weeks: plan.weeks.map((w) => ({
      ...w,
      days: w.days.map((d) => ({
        ...d,
        items: d.items.map((i) => ({ ...i, spec: text(i.spec) })),
        howTo: d.howTo.map(text),
        lift: d.lift ? { ...d.lift, sets: d.lift.sets.map((s) => ({ ...s, weight: s.weight?.[unit] ?? null })) } : null,
      })),
    })),
    atAGlance: { ...plan.atAGlance, rows: plan.atAGlance.rows.map((r) => ({ ...r, sub: text(r.sub), cells: r.cells.map(text) })) },
    warmUps: plan.warmUps.map((w) => ({ lift: w.lift, byWeight: w.byWeight[unit] })),
  };
}
