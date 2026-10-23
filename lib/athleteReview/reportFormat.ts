// Presentation helpers for the Performance Blueprint report. Pure module — no
// I/O, no React — so the wording and the number handling can be unit tested.
// Every number here is read from the server's diagnosis and scenarios; nothing
// is calculated beyond picking, ordering and formatting those values.

import { REPORT_PROMPT_VERSION } from "./reportSchema";
import type { ScenarioTargets } from "./targets";
import type { AthleteReviewDiagnosis, AthleteReviewResponse, ScenarioId } from "./types";

export const SCENARIO_LABEL: Record<ScenarioId, string> = {
  endurance_push: "Endurance emphasis",
  strength_push: "Strength emphasis",
  balanced: "Balanced build",
};

/** Comparison order is fixed, so the three rows read the same for every athlete. */
export const SCENARIO_ORDER: readonly ScenarioId[] = ["endurance_push", "strength_push", "balanced"];

export function formatGain(gain: number): string {
  if (gain === 0) return "No change";
  return `${gain > 0 ? "+" : "−"}${Math.abs(gain)} pt${Math.abs(gain) === 1 ? "" : "s"}`;
}

/**
 * Why this scenario is the block's focus — the scenario engine's own rule
 * (goal first, then the gap between the sides), in plain words. It is a
 * scoring rule, not an assessment of what is safe or feasible for the athlete,
 * so it never says "recommended for you".
 */
export function recommendationReason(d: AthleteReviewDiagnosis): string | null {
  const b = d.bestFit;
  if (!b) return null;
  switch (b.selectedFor) {
    case "goal":
      return `Matches your goal: your main goal is ${b.id === "strength_push" ? "strength" : "endurance"}-focused.`;
    case "lower_side":
      return d.trailingSide && d.leadingSide !== "balanced"
        ? `Based on your performance profile: your ${d.trailingSide} trails your ${d.leadingSide} by 15 or more percentile points.`
        : "Based on your performance profile.";
    case "close_profile":
      return "Based on your performance profile: your strength and endurance are close, so both progress together.";
    case "only_option":
      return "The only scenario Strendex could model from your numbers.";
  }
}

/** The short label on the focus scenario in the comparison. */
export function focusTag(selectedFor: NonNullable<AthleteReviewDiagnosis["bestFit"]>["selectedFor"]): string {
  if (selectedFor === "goal") return "Matches your goal";
  if (selectedFor === "only_option") return "Only modelled option";
  return "Based on your profile";
}

/**
 * The scoring limitation — Strendex's own, from the diagnosis. It explains how
 * the score is built; the numbers themselves are shown once, in section one.
 */
export function scoringLimitation(d: AthleteReviewDiagnosis): { title: string; detail: string } {
  if (d.leadingSide === "balanced" || d.trailingSide === null) {
    return {
      title: "Neither side is holding your score down",
      detail: "Your strength and endurance are close, and the Hybrid Score counts both equally, so a gain on either side moves it the same.",
    };
  }
  return {
    title: `Your ${d.trailingSide} side holds the total down`,
    detail: `The Hybrid Score is the average of your strength and endurance percentiles, so your lower ${d.trailingSide} percentile pulls it below your ${d.leadingSide}. A gain on either side counts the same.`,
  };
}

/** The plain statement of the athlete's balance, from the diagnosis. */
export function balanceStatement(d: AthleteReviewDiagnosis): string {
  if (d.leadingSide === "balanced" || d.trailingSide === null) {
    return d.percentileGap === 0
      ? "Your strength and endurance percentiles are level."
      : `Your strength and endurance are closely matched — ${d.percentileGap} percentile points apart.`;
  }
  return `Your ${d.trailingSide} trails your ${d.leadingSide} by ${d.percentileGap} percentile points.`;
}

export type HeadlineTarget = { label: string; current: string; target: string };

/**
 * The one performance target to show first: the run when the scenario moves it,
 * otherwise the first lift it moves. Exactly the scenario's own values.
 */
export function headlineTarget(t: ScenarioTargets): HeadlineTarget | null {
  if (t.run && t.run.target) return { label: t.run.label, current: t.run.current, target: `~${t.run.target}` };
  const lift = t.lifts.find((l) => l.target !== null);
  if (lift && lift.target !== null) {
    return { label: lift.label, current: `${lift.current} ${t.unit}`, target: `~${lift.target} ${t.unit}` };
  }
  return null;
}

/**
 * A shared axis for the scenario score tracks: a little either side of the
 * current and modelled scores, within 0–100, at least 10 points wide so small
 * changes stay readable without being exaggerated.
 */
export function scoreScale(values: number[]): { min: number; max: number } {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  let min = Math.max(0, Math.floor((lo - 3) / 5) * 5);
  let max = Math.min(100, Math.ceil((hi + 3) / 5) * 5);
  while (max - min < 10) {
    if (min > 0) min -= 5;
    else max = Math.min(100, max + 5);
    if (min === 0 && max === 100) break;
  }
  return { min, max };
}

export const toPercent = (value: number, scale: { min: number; max: number }) =>
  ((value - scale.min) / (scale.max - scale.min)) * 100;

/**
 * Whether a review response is in the format this page renders. Older formats
 * are not drawn half-empty: the page asks for a fresh Blueprint instead.
 */
export function isCurrentReport(r: Pick<AthleteReviewResponse, "meta"> | null | undefined): boolean {
  return r?.meta?.promptVersion === REPORT_PROMPT_VERSION;
}
