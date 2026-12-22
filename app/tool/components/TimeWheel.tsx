"use client";

// The run time on phones and tablets: a wheel to flick through. Each column is
// a spin button, so arrows, Page Up/Down, Home, End and digits work too, and a
// screen reader hears "22 minutes".

import { useLayoutEffect, useRef, useState } from "react";
import type { RunDistance } from "@/lib/scoring/core";
import { boxesFor, type RunTimeBox, type RunTimeBoxes } from "@/lib/tool/runTimeBoxes";
import { moveWheel, wheelColumn, wheelDigit, wheelKey, wheelMax, wheelValue } from "@/lib/tool/timeWheel";

/** Height of one number. In step with .wheel-scroll in app/tool/tool.css. */
const ROW = 50;
/** How long after a digit the next one still belongs to the same number. */
const DIGIT_MS = 1200;

const COLUMN: Record<RunTimeBox, { label: string; unit: string; one: string; many: string }> = {
  h: { label: "Hours", unit: "hr", one: "hour", many: "hours" },
  m: { label: "Minutes", unit: "min", one: "minute", many: "minutes" },
  s: { label: "Seconds", unit: "sec", one: "second", many: "seconds" },
};

export default function TimeWheel({
  id,
  labelledBy,
  describedBy,
  invalid,
  distance,
  value,
  onChange,
}: {
  /** The first column's id. */
  id: string;
  labelledBy: string;
  describedBy?: string;
  invalid: boolean;
  distance: RunDistance;
  value: RunTimeBoxes;
  /** Given a change to make to the latest time: two columns can move in the same moment. */
  onChange: (change: (latest: RunTimeBoxes) => RunTimeBoxes) => void;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} aria-describedby={describedBy} className="wheel">
      {boxesFor(distance).map((box, i) => {
        const current = wheelValue(value, box);
        return (
          <Column
            // A new distance starts its columns afresh, at rest on the new time.
            key={`${distance}-${box}`}
            id={i === 0 ? id : `${id}-${box}`}
            box={box}
            value={current}
            max={wheelMax(box, distance, current)}
            describedBy={describedBy}
            invalid={invalid}
            onChange={(next) => onChange(moveWheel(box, next))}
          />
        );
      })}
    </div>
  );
}

function Column({
  id,
  box,
  value,
  max,
  describedBy,
  invalid,
  onChange,
}: {
  id: string;
  box: RunTimeBox;
  value: number;
  max: number;
  describedBy?: string;
  invalid: boolean;
  onChange: (next: number) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const [wheel] = useState(() => wheelColumn(ROW));
  const { label, unit, one, many } = COLUMN[box];

  // Keep the wheel on the value, but never move it while it is being scrolled.
  useLayoutEffect(() => {
    if (ref.current) wheel.show(ref.current, value);
  }, [wheel, value]);
  useLayoutEffect(() => () => wheel.stop(), [wheel]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    let next = wheelKey(e.key, value, max);
    if (/^\d$/.test(e.key)) {
      const fresh = e.timeStamp - typed.current.at > DIGIT_MS;
      const text = wheelDigit(fresh ? "" : typed.current.text, e.key, max);
      typed.current = { text, at: e.timeStamp };
      next = Number(text);
    }
    if (next === null) return;
    e.preventDefault();
    if (next !== value) onChange(next);
  }

  return (
    <div className="wheel-col">
      <div
        ref={ref}
        id={id}
        role="spinbutton"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={`${value} ${value === 1 ? one : many}`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="wheel-scroll"
        onScroll={(e) => {
          const next = wheel.scrolled(e.currentTarget);
          // `value` may be a moment old here, so the change itself checks for "no difference".
          if (next !== null) onChange(Math.min(max, Math.max(0, next)));
        }}
        onTouchStart={() => wheel.hold(true)}
        onTouchEnd={(e) => wheel.hold(e.targetTouches.length > 0)}
        onTouchCancel={(e) => wheel.hold(e.targetTouches.length > 0)}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          // Tapping a number above or below brings it to the middle.
          const n = (e.target as HTMLElement).dataset.n;
          if (n) onChange(Number(n));
        }}
      >
        {Array.from({ length: max + 1 }, (_, n) => (
          <span key={n} data-n={n} aria-hidden="true">
            {box === "h" ? n : String(n).padStart(2, "0")}
          </span>
        ))}
      </div>
      <span aria-hidden="true" className="wheel-unit">
        {unit}
      </span>
    </div>
  );
}
