"use client";

// One units control for the whole report: a pill showing the current units
// ("kg · km") that opens a small popover with a Weight row (kg | lb) and a
// Distance row (km | mi). Closes on an outside click or Escape.

import { useEffect, useId, useRef, useState } from "react";

import type { ReportUnits } from "@/lib/blueprint/types";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bp-ink)]";

function SegmentRow<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <span id={id} className="text-[13px] text-[var(--bp-ink2)]">
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="inline-flex rounded-full bg-[var(--bp-inner)] p-[3px]">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={value === o}
            onClick={() => onChange(o)}
            className={`cursor-pointer rounded-full border-0 px-[14px] py-[6px] font-[inherit] text-[13px] font-semibold ${FOCUS} ${
              value === o ? "bg-[var(--bp-ink)] text-[var(--bp-on-lime)]" : "bg-transparent text-[var(--bp-ink2)]"
            }`}
          >
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

export function UnitsMenu({
  units,
  onChange,
  showWeight,
  showRun,
  initialOpen = false,
}: {
  units: ReportUnits;
  onChange: (u: ReportUnits) => void;
  /** Hide a row when the plan has nothing in that kind of unit (e.g. no running distances). */
  showWeight: boolean;
  showRun: boolean;
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const wrap = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      pill.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!showWeight && !showRun) return null;
  const label = [showWeight ? units.weight : null, showRun ? units.run : null].filter(Boolean).join(" · ");

  return (
    <div ref={wrap} className="relative flex-none">
      <button
        ref={pill}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Units: ${label}`}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex cursor-pointer items-center gap-[6px] rounded-full border border-[var(--bp-tab-line)] bg-[var(--bp-panel)] px-[14px] py-[6px] font-[inherit] text-[13px] text-[var(--bp-ink2)] ${FOCUS}`}
      >
        {label}
        <svg
          aria-hidden="true"
          width="10"
          height="10"
          viewBox="0 0 10 10"
          className={`transition-transform ${open ? "rotate-180" : ""}`}
        >
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Units"
          className="absolute right-0 top-[calc(100%+8px)] z-20 flex w-[224px] flex-col gap-3 rounded-[16px] border border-[var(--bp-tab-line)] bg-[var(--bp-panel)] p-3 shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
        >
          {showWeight ? (
            <SegmentRow label="Weight" options={["kg", "lb"] as const} value={units.weight} onChange={(weight) => onChange({ ...units, weight })} />
          ) : null}
          {showRun ? (
            <SegmentRow label="Distance" options={["km", "mi"] as const} value={units.run} onChange={(run) => onChange({ ...units, run })} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
