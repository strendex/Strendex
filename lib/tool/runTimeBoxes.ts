// The calculator's run time as separate boxes: mm : ss for the short distances,
// hh : mm : ss for the rest. Pure: the boxes only build the text that
// parseRunTime (lib/tool/scoreSubmission.ts) has always validated, so the rules
// and the seconds sent to scoring are the same ones.

import { RUN_DISTANCES, type RunDistance } from "@/lib/scoring/core";
import { isMinutesOnly, parseRunTime } from "./scoreSubmission";

export type RunTimeBox = "h" | "m" | "s";
export type RunTimeBoxes = Record<RunTimeBox, string>;

export const EMPTY_RUN_TIME: RunTimeBoxes = { h: "", m: "", s: "" };

/** 3 miles and 5K are mm : ss; every longer distance has hours. */
export function hasHoursBox(distance: RunDistance): boolean {
  return !isMinutesOnly(distance);
}

export function boxesFor(distance: RunDistance): RunTimeBox[] {
  return hasHoursBox(distance) ? ["h", "m", "s"] : ["m", "s"];
}

/** "22:30" or "1:45:30" for parseRunTime; a blank box counts as zero. "" when all are blank. */
export function boxesToText({ h, m, s }: RunTimeBoxes): string {
  if (!h && !m && !s) return "";
  const ss = (s || "0").padStart(2, "0");
  return h ? `${Number(h)}:${(m || "0").padStart(2, "0")}:${ss}` : `${Number(m || "0")}:${ss}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The same time laid out for `distance`: hours fold into minutes where there is
 * no hours box, and 60+ minutes move into it where there is one. A time that
 * does not parse (22:75) is left as typed, for its error message.
 */
export function fitBoxes(boxes: RunTimeBoxes, distance: RunDistance): RunTimeBoxes {
  const parsed = parseRunTime(boxesToText(boxes));
  if (hasHoursBox(distance)) {
    if (!parsed.ok || boxes.h || Number(boxes.m) < 60) return boxes;
    return { h: String(Math.floor(parsed.seconds / 3600)), m: pad(Math.floor(parsed.seconds / 60) % 60), s: pad(parsed.seconds % 60) };
  }
  if (!boxes.h) return boxes;
  if (parsed.ok) return { h: "", m: String(Math.floor(parsed.seconds / 60)), s: pad(parsed.seconds % 60) };
  return { h: "", m: String(Number(boxes.h) * 60 + Number(boxes.m || "0")), s: boxes.s };
}

/** A pasted or shared time: "22:30", "1:45:30", or bare digits ("2230"). Null when it is not one. */
export function boxesFromText(text: string, distance: RunDistance): RunTimeBoxes | null {
  const t = text.trim();
  let parts: string[];
  if (/^\d{1,3}(:\d{1,2}){1,2}$/.test(t)) parts = t.split(":");
  else if (/^\d{1,2}$/.test(t)) parts = [t, "00"];
  else if (/^\d{3,4}$/.test(t)) parts = [t.slice(0, -2), t.slice(-2)];
  else if (/^\d{5,6}$/.test(t)) parts = [t.slice(0, -4), t.slice(-4, -2), t.slice(-2)];
  else return null;
  const [h, m, s] = parts.length === 3 ? parts : ["", ...parts];
  return fitBoxes({ h, m, s }, distance);
}

/**
 * Whether typing can move on from a box: after two digits, or after one hour
 * digit when no second could follow it (no accepted time reaches 20 hours, and
 * only a marathon reaches 10).
 */
export function isBoxFull(box: RunTimeBox, value: string, distance: RunDistance): boolean {
  if (value.length >= 2) return true;
  if (box !== "h" || value === "" || value === "0") return false;
  return Number(value) * 10 * 3600 > RUN_DISTANCES[distance].maxSeconds;
}
