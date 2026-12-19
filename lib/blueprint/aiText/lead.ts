// The bold lead of the summary ("A strong lifter who runs well."), written in
// code from the two percentiles and the engine's leading side. Pure module.
//
// Each side gets a band from its percentile; the phrase comes from a fixed
// table of (leading side or balanced) × (leading band) × (other side's band).
// Every phrase is at most eight words, never calls a side weak, poor or bad,
// and never contradicts which side leads.
//
// Nine of the thirty lines say something a percentile cannot show: that someone
// is new to a side, or is building both. Each has a gate. When it is not met
// there is no lead, and the summary starts with its next sentence.

import type { AiTextFacts } from "./facts";

export const BANDS = ["elite", "strong", "solid", "developing"] as const;
export type Band = (typeof BANDS)[number];

/** ≥95 elite, ≥80 strong, ≥50 solid, under 50 developing. */
export function bandOf(percentile: number): Band {
  if (percentile >= 95) return "elite";
  if (percentile >= 80) return "strong";
  if (percentile >= 50) return "solid";
  return "developing";
}

const rank = (b: Band) => BANDS.indexOf(b);
const article = (b: Band) => (b === "elite" ? "An" : "A");

/** What the leading lifter does as a runner, by the running band. */
const RUN_CLAUSE: Record<Band, string> = {
  elite: "and an elite runner",
  strong: "who runs well",
  solid: "with solid running",
  developing: "who is newer to running",
};

/** What the leading runner does as a lifter, by the lifting band. */
const LIFT_CLAUSE: Record<Band, string> = {
  elite: "and an elite lifter",
  strong: "who lifts well",
  solid: "with solid strength",
  developing: "who is newer to lifting",
};

function balancedLead(high: Band, low: Band): string {
  if (high === low) {
    return {
      elite: "An elite all-rounder.",
      strong: "A strong all-rounder.",
      solid: "A well-matched all-rounder.",
      developing: "An all-rounder building both sides.",
    }[high];
  }
  if (high === "elite" && low === "strong") return "A near-elite all-rounder.";
  if (high === "strong" && low === "solid") return "A strong, well-matched all-rounder.";
  return "A well-matched all-rounder.";
}

export type LeadKey = { leading: "strength" | "endurance" | "balanced"; leadBand: Band; otherBand: Band };

export function leadFor(key: LeadKey): string {
  const { leading, leadBand, otherBand } = key;
  if (leading === "balanced") return balancedLead(leadBand, otherBand);
  const [noun, otherNoun] = leading === "strength" ? ["lifter", "runner"] : ["runner", "lifter"];
  // Both sides developing: no band word at all.
  if (leadBand === "developing") return `A ${noun} who is newer to ${otherNoun === "runner" ? "running" : "lifting"}.`;
  if (leadBand === "solid" && otherBand === "solid") return `A solid ${noun} and a solid ${otherNoun}.`;
  const clause = (leading === "strength" ? RUN_CLAUSE : LIFT_CLAUSE)[otherBand];
  return `${article(leadBand)} ${leadBand} ${noun} ${clause}.`;
}

/** "A lifter…" with no band word still needs the leading side to be this high. */
export const PLAIN_LEAD_FROM = 40;
/** "Building both sides" needs both sides to be at least this high. */
export const BUILDING_BOTH_FROM = 25;

/** Whether what the line says is true of this athlete. */
function holds(key: LeadKey, scores: AiTextFacts["scores"], newTo: AiTextFacts["athlete"]["newTo"]): boolean {
  if (key.otherBand !== "developing") return true;
  const high = Math.max(scores.strengthPercentile, scores.endurancePercentile);
  const low = Math.min(scores.strengthPercentile, scores.endurancePercentile);
  if (key.leading === "balanced") return key.leadBand !== "developing" || low >= BUILDING_BOTH_FROM;
  if (!(key.leading === "strength" ? newTo.running : newTo.lifting)) return false;
  return key.leadBand !== "developing" || high >= PLAIN_LEAD_FROM;
}

/** The lead for one athlete, or null when the line would not be true of them. */
export function summaryLeadFor(
  scores: AiTextFacts["scores"],
  newTo: AiTextFacts["athlete"]["newTo"],
): string | null {
  const s = bandOf(scores.strengthPercentile);
  const e = bandOf(scores.endurancePercentile);
  const [high, low] = rank(s) <= rank(e) ? [s, e] : [e, s];
  const key: LeadKey =
    scores.leadingSide === "strength"
      ? { leading: "strength", leadBand: s, otherBand: e }
      : scores.leadingSide === "endurance"
        ? { leading: "endurance", leadBand: e, otherBand: s }
        : { leading: "balanced", leadBand: high, otherBand: low };
  return holds(key, scores, newTo) ? leadFor(key) : null;
}

/** Every combination that can occur: the other side's band is never above the leading side's. */
export function summaryLeadTable(): Array<LeadKey & { lead: string }> {
  const rows: Array<LeadKey & { lead: string }> = [];
  for (const leading of ["strength", "endurance", "balanced"] as const) {
    for (const leadBand of BANDS) {
      for (const otherBand of BANDS) {
        if (rank(otherBand) < rank(leadBand)) continue;
        rows.push({ leading, leadBand, otherBand, lead: leadFor({ leading, leadBand, otherBand }) });
      }
    }
  }
  return rows;
}
