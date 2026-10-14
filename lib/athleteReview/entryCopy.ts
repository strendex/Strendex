// Copy for the Performance Blueprint entry points: the invitation on the
// results page, the intro once a result has carried over, and the landing for
// direct visitors. Pure module — no I/O — so the copy decisions can be unit
// tested.
//
// Internally the feature is still "athlete review" (routes, modules, analytics
// events). Everything an athlete reads says Performance Blueprint.

import { kilogramsToPounds, isRunDistance } from "@/lib/scoring/core";
import { currentBenchmark } from "./targets";
import type { ResultSnapshotV1 } from "./types";

export const BLUEPRINT_NAME = "Performance Blueprint";

export type TensionVariant = "gap" | "balanced" | "incomplete";

export type TensionInput = {
  strengthPercentile: number | null;
  endurancePercentile: number | null;
  /** The archetype the engine assigned to this saved result. */
  archetype: string;
  inputs: Pick<
    ResultSnapshotV1["inputs"],
    "benchKg" | "squatKg" | "deadliftKg" | "enduranceSeconds"
  >;
};

export type Tension = {
  variant: TensionVariant;
  /** A factual statement about the athlete's own profile. */
  headline: string;
  /** The same fact in one line, with the gap where there is one. */
  summary: string;
  /** What the Blueprint does about it. Never a projection. */
  copy: string;
  /** The lower side, when there is one. */
  trailing: "strength" | "endurance" | null;
};

/**
 * What the athlete's own percentiles say, and why the Blueprint helps.
 *
 * Describes the lower side as a fact — it never claims the lower side is the
 * biggest or best opportunity. The scenario engine picks its best-fit plan from
 * the athlete's GOAL first and only then from the gap (lib/athleteReview/
 * scenarios.ts), so a strength-focused athlete with a lower endurance
 * percentile is rightly steered to a strength block. The copy therefore
 * promises a recommendation that fits their goals, not a particular side.
 *
 * "Balanced" follows the archetype the engine assigned, so this line never
 * contradicts the athlete type shown beside it. The only number is the
 * athlete's real percentile gap.
 */
export function ctaTension(p: TensionInput): Tension {
  const { strengthPercentile: sp, endurancePercentile: ep, inputs } = p;
  const missingLifts = [inputs.benchKg, inputs.squatKg, inputs.deadliftKg].filter(
    (v) => v === null,
  ).length;

  if (inputs.enduranceSeconds === null || missingLifts >= 2 || sp === null || ep === null) {
    return {
      variant: "incomplete",
      headline: "Part of your profile is still missing.",
      summary: "Part of your profile is still missing.",
      copy: "Your Blueprint shows what is most useful to test or train next, based on your goals.",
      trailing: null,
    };
  }

  const gap = Math.round(Math.abs(sp - ep));
  if (p.archetype !== "BALANCED HYBRID" && gap >= 1) {
    const [trailing, leading] =
      ep < sp ? (["endurance", "strength"] as const) : (["strength", "endurance"] as const);
    return {
      variant: "gap",
      headline: `Your ${trailing} trails your ${leading}.`,
      summary: `Your ${trailing} trails your ${leading} by ${gap} percentile point${gap === 1 ? "" : "s"}.`,
      copy: `By ${gap} percentile point${gap === 1 ? "" : "s"}. Your Blueprint compares possible changes on both sides and shows which training focus fits your goals.`,
      trailing,
    };
  }

  return {
    variant: "balanced",
    headline: "Your strength and endurance are closely matched.",
    summary: "Your strength and endurance are closely matched.",
    copy: "That makes the next step less obvious. Your Blueprint compares possible changes on both sides and shows which training focus fits your goals.",
    trailing: null,
  };
}

export type BlueprintRow = { title: string; detail: string };

/** What the finished Blueprint contains — every row maps to a real report section. */
export const BLUEPRINT_DELIVERABLES: readonly BlueprintRow[] = [
  {
    title: "What’s limiting your score",
    detail: "Which side keeps your Hybrid Score lower, and how your training may explain it.",
  },
  {
    title: "Your training focus",
    detail: "The main shift for your next block, chosen for your goal and profile.",
  },
  {
    title: "What-if scenarios",
    detail: "Possible improvements, scored by the Strendex engine. Illustrations, not predictions.",
  },
  {
    title: "Your next training block",
    detail: "A weekly structure that fits your days, recovery and constraints.",
  },
  {
    title: "A retest plan",
    detail: "What to retest, and what progress looks like in your lifts and run.",
  },
];

export type BaselineStat = { label: string; value: string };

const half = (n: number) => Math.round(n * 2) / 2;

/**
 * The athlete's carried-over benchmark in their own unit, exactly as the
 * Blueprint report will describe it (lib/athleteReview/targets.ts).
 */
export function baselineStats(inputs: ResultSnapshotV1["inputs"]): BaselineStat[] {
  const unit = inputs.unitSystem;
  const run =
    inputs.enduranceSeconds !== null &&
    isRunDistance(inputs.runDistance) &&
    inputs.runSeconds !== null
      ? { distance: inputs.runDistance, seconds: inputs.runSeconds }
      : null;
  const bench = currentBenchmark({
    unitSystem: unit,
    benchKg: inputs.benchKg,
    squatKg: inputs.squatKg,
    deadliftKg: inputs.deadliftKg,
    run,
  });
  const bodyweight =
    unit === "lb" ? Math.round(kilogramsToPounds(inputs.bodyweightKg)) : half(inputs.bodyweightKg);

  return [
    { label: "Bodyweight", value: `${bodyweight} ${unit}` },
    ...bench.lifts.map((l) => ({ label: l.label, value: `${l.value} ${unit}` })),
    ...(bench.run ? [{ label: bench.run.label, value: bench.run.time }] : []),
  ];
}
