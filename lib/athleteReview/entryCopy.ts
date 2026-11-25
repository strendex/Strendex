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
  /** A factual statement about the athlete's own profile, with the gap where there is one. */
  summary: string;
  /** What the Blueprint does about it. Never a projection. */
  copy: string;
  /** The lower side, when there is one. */
  trailing: "strength" | "endurance" | null;
};

const FOCUS_COPY =
  "Your Blueprint sets the training focus that fits your goals, then plans eight weeks around it.";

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
      summary: "Part of your profile is still missing.",
      copy: "Your Blueprint plans eight weeks from the results you have and the goals you set.",
      trailing: null,
    };
  }

  const gap = Math.round(Math.abs(sp - ep));
  if (p.archetype !== "BALANCED HYBRID" && gap >= 1) {
    const [trailing, leading] =
      ep < sp ? (["endurance", "strength"] as const) : (["strength", "endurance"] as const);
    return {
      variant: "gap",
      summary: `Your ${trailing} trails your ${leading} by ${gap} percentile point${gap === 1 ? "" : "s"}.`,
      copy: FOCUS_COPY,
      trailing,
    };
  }

  return {
    variant: "balanced",
    summary: "Your strength and endurance are closely matched.",
    copy: FOCUS_COPY,
    trailing: null,
  };
}

export type BlueprintRow = { title: string; detail: string };

/**
 * What the finished Blueprint contains, in the report's own order — every row
 * maps to a real report section. The plan is a typical week plus three phases,
 * not eight separate weeks, so nothing here says "week by week".
 */
export const BLUEPRINT_DELIVERABLES: readonly BlueprintRow[] = [
  {
    title: "What’s limiting your score",
    detail: "What holds your score back, and what’s already working.",
  },
  {
    title: "What-if scenarios",
    detail: "How your score could change, calculated by Strendex scoring. Illustrations, not predictions.",
  },
  {
    title: "Your training direction",
    detail: "What to prioritize, maintain and reduce, chosen for your goal and profile.",
  },
  {
    title: "Your training week",
    detail: "Each session with its type, duration and effort, built around the days you can train.",
  },
  {
    title: "Eight weeks in three phases",
    detail: "How training changes across the block, with recovery guidance.",
  },
  {
    title: "A week 8 retest",
    detail: "What to retest, how to test it, and what progress looks like.",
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
