// The phone's scrolling time wheel, as numbers. Pure: no React, no DOM.
//
// The wheel is another way to fill the same run-time boxes (runTimeBoxes.ts),
// so what it sends to scoring is what typing the time would send.

import { RUN_DISTANCES, type RunDistance } from "@/lib/scoring/core";
import { EMPTY_RUN_TIME, hasHoursBox, type RunTimeBox, type RunTimeBoxes } from "./runTimeBoxes";

/** A box as the wheel shows it: blank is 0. */
export function wheelValue(boxes: RunTimeBoxes, box: RunTimeBox): number {
  const n = Number(boxes[box] || "0");
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

/**
 * The last number on a column. Where there are no hours, minutes run to 99.
 * A carried-over time that is past the end keeps its place, so the wheel never
 * shows a different time from the one its error message is about.
 */
export function wheelMax(box: RunTimeBox, distance: RunDistance, current: number): number {
  const last =
    box === "h"
      ? Math.floor(RUN_DISTANCES[distance].maxSeconds / 3600)
      : box === "m" && !hasHoursBox(distance)
        ? 99
        : 59;
  return Math.max(last, current);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The boxes after one column moves. All at zero is no time at all, not 0:00. */
export function setWheel(boxes: RunTimeBoxes, box: RunTimeBox, value: number): RunTimeBoxes {
  const n = { h: wheelValue(boxes, "h"), m: wheelValue(boxes, "m"), s: wheelValue(boxes, "s"), [box]: value };
  if (!n.h && !n.m && !n.s) return EMPTY_RUN_TIME;
  return { h: n.h ? String(n.h) : "", m: pad(n.m), s: pad(n.s) };
}

/** Where a key moves a column to; null for a key it does not use. */
export function wheelKey(key: string, value: number, max: number): number | null {
  const to: Record<string, number> = {
    ArrowUp: value + 1,
    ArrowDown: value - 1,
    PageUp: value + 10,
    PageDown: value - 10,
    Home: 0,
    End: max,
  };
  return key in to ? Math.min(max, Math.max(0, to[key])) : null;
}

/** Typing digits on a column: "4" then "2" is 42; a digit that no longer fits starts again. */
export function wheelDigit(typed: string, digit: string, max: number): string {
  const both = `${typed}${digit}`;
  return both.length <= 2 && Number(both) <= max ? both : digit;
}
