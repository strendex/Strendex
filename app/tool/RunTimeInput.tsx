"use client";

import { useRef } from "react";
import type { RunDistance } from "@/lib/scoring/core";
import {
  boxesFor,
  boxesFromText,
  isBoxFull,
  type RunTimeBox,
  type RunTimeBoxes,
} from "@/lib/tool/runTimeBoxes";

const BOX: Record<RunTimeBox, { label: string; unit: string; placeholder: string }> = {
  h: { label: "Hours", unit: "hr", placeholder: "0" },
  m: { label: "Minutes", unit: "min", placeholder: "00" },
  s: { label: "Seconds", unit: "sec", placeholder: "00" },
};

/**
 * The run time as typed boxes, for desktops: minutes and seconds, with hours
 * for the distances that need them. Phones get the wheel (TimeWheel.tsx).
 */
export default function RunTimeInput({
  id,
  labelledBy,
  describedBy,
  invalid,
  distance,
  value,
  onChange,
}: {
  /** The first box's id. */
  id: string;
  labelledBy: string;
  describedBy?: string;
  invalid: boolean;
  distance: RunDistance;
  value: RunTimeBoxes;
  onChange: (next: RunTimeBoxes) => void;
}) {
  const refs = useRef<Partial<Record<RunTimeBox, HTMLInputElement | null>>>({});
  const boxes = boxesFor(distance);

  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      data-invalid={invalid || undefined}
      className="time-boxes"
    >
      {boxes.map((box, i) => (
        <label key={box}>
          <input
            ref={(el) => {
              refs.current[box] = el;
            }}
            id={i === 0 ? id : `${id}-${box}`}
            type="text"
            inputMode="numeric"
            enterKeyHint={i === boxes.length - 1 ? "go" : "next"}
            autoComplete="off"
            aria-label={BOX[box].label}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            placeholder={BOX[box].placeholder}
            value={value[box]}
            // Coming back to a filled box replaces what is in it.
            onFocus={(e) => e.currentTarget.select()}
            onClick={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const raw = e.target.value;
              // A whole time put here without a paste event (keyboard suggestions).
              const whole = raw.includes(":") ? boxesFromText(raw, distance) : null;
              if (whole) return onChange(whole);
              onChange({ ...value, [box]: raw.replace(/\D/g, "").slice(0, 2) });
            }}
            // Not in onChange: React skips that when a digit is typed over itself.
            onInput={(e) => {
              const deleting = (e.nativeEvent as InputEvent).inputType?.startsWith("delete");
              const digits = e.currentTarget.value.replace(/\D/g, "").slice(0, 2);
              const next = boxes[i + 1];
              if (next && !deleting && isBoxFull(box, digits, distance)) refs.current[next]?.focus();
            }}
            onKeyDown={(e) => {
              const prev = boxes[i - 1];
              const next = boxes[i + 1];
              if (e.key === "Backspace" && value[box] === "" && prev) {
                e.preventDefault();
                refs.current[prev]?.focus();
              } else if (e.key === ":" && next) {
                e.preventDefault();
                refs.current[next]?.focus();
              }
            }}
            onPaste={(e) => {
              e.preventDefault();
              const pasted = boxesFromText(e.clipboardData.getData("text"), distance);
              if (!pasted) return;
              onChange(pasted);
              refs.current[boxes[boxes.length - 1]]?.focus();
            }}
          />
          <span aria-hidden="true">{BOX[box].unit}</span>
        </label>
      ))}
    </div>
  );
}
