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

/** One column's new number, on top of whatever the time is by then. The same object when nothing changes. */
export function moveWheel(box: RunTimeBox, value: number): (latest: RunTimeBoxes) => RunTimeBoxes {
  return (latest) => (wheelValue(latest, box) === value ? latest : setWheel(latest, box, value));
}

/** No scrolling for this long, and no finger down: the column has stopped. */
export const WHEEL_STOP_MS = 150;

/**
 * Keeps one column of the wheel and its number together. The person's scrolling
 * always wins: the column is only ever moved by the page while it is still, and
 * a change that arrives in the meantime is shown once it has stopped.
 */
export function wheelColumn(row: number, stopMs = WHEEL_STOP_MS) {
  let el: { scrollTop: number } | null = null;
  let value = 0;
  let held = false;
  let moving = false;
  /** Where the page itself last put the column, until that scroll is reported. */
  let placed: number | null = null;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const place = () => {
    if (!el || held || moving || Math.round(el.scrollTop / row) === value) return;
    const before = el.scrollTop;
    el.scrollTop = value * row;
    if (el.scrollTop !== before) placed = el.scrollTop;
  };
  const waitForStop = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!el || held) return;
      // It has moved on without telling us yet (a busy phone): not stopped.
      if (Math.abs(el.scrollTop - last) >= 1) {
        last = el.scrollTop;
        return waitForStop();
      }
      moving = false;
      place();
    }, stopMs);
  };

  return {
    /** The number to show: moved to now, or as soon as the column stops. */
    show(column: { scrollTop: number }, next: number) {
      el = column;
      value = next;
      place();
    },
    /** A scroll event. The number now in the middle, or null when the page did the scrolling. */
    scrolled(column: { scrollTop: number }): number | null {
      el = column;
      const own = placed !== null && Math.abs(column.scrollTop - placed) < 1;
      placed = null;
      if (own) return null;
      moving = true;
      last = column.scrollTop;
      waitForStop();
      return Math.round(column.scrollTop / row);
    },
    /** A finger goes down on the column, or comes off it. */
    hold(down: boolean) {
      held = down;
      if (el) last = el.scrollTop;
      if (!down) waitForStop();
    },
    stop() {
      clearTimeout(timer);
      el = null;
      held = moving = false;
      placed = null;
    },
  };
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
