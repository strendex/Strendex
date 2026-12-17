// "Your training, week by week": the week picker, the selected week's panel
// (with the units control) and the at-a-glance table.

import type { ReactNode } from "react";

import type { GlanceViewRow, SessionView, WeekView } from "@/lib/blueprint/reportView";
import { C } from "./styles";

const DOT: Record<SessionView["dot"], string> = {
  lift: "var(--strength)",
  run: "var(--endurance)",
  rest: "var(--bp-rest)",
};

export function WeekPicker({ week, onPick }: { week: number; onPick: (w: number) => void }) {
  return (
    <div className="grid grid-cols-8 gap-[6px]" role="tablist" aria-label="Week">
      {Array.from({ length: 8 }, (_, k) => {
        const on = k === week;
        return (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onPick(k)}
            className={`cursor-pointer rounded-[14px] border py-[10px] text-center font-[inherit] ${
              on
                ? "border-[var(--bp-ink)] bg-[var(--bp-ink)] text-[var(--bp-on-light)]"
                : "border-[var(--bp-tab-line)] bg-[var(--bp-tab)] text-[var(--bp-ink)]"
            }`}
          >
            <span className="block text-xs opacity-70 max-[380px]:text-xs">Week</span>
            <span className="block text-xl font-semibold">{k + 1}</span>
          </button>
        );
      })}
    </div>
  );
}

function SessionRow({ s }: { s: SessionView }) {
  return (
    <div className="grid grid-cols-[52px_minmax(0,1fr)] gap-3 border-t border-[var(--bp-line)] py-5">
      <div className="flex flex-col gap-2 pt-[3px]">
        <div className="text-sm font-medium text-[var(--bp-ink2)]">{s.day}</div>
        <div className="h-2 w-2 rounded-[9px]" style={{ background: DOT[s.dot] }} />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-base font-semibold tracking-[-0.01em]">{s.title}</div>
          {s.mins ? <div className="flex-none text-xs text-[var(--bp-ink3)]">{s.mins}</div> : null}
        </div>
        <div className="text-sm leading-[1.55] text-[var(--bp-ink2)]">{s.line}</div>
        {s.items.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--bp-inner)] px-4 py-3 text-sm leading-[1.45]">
            {s.items.map((it, i) => (
              <div key={`${it.name}-${i}`} className="flex flex-wrap justify-between gap-x-4 gap-y-[6px]">
                <span className="font-medium">{it.name}</span>
                <span className="text-right text-[var(--bp-spec)]">{it.spec}</span>
              </div>
            ))}
          </div>
        ) : null}
        {s.how.length > 0 ? (
          <details className="text-sm text-[var(--bp-ink2)]">
            <summary className={`${C.summaryMarker} py-[2px] font-medium text-[var(--bp-ink)]`}>How to do it ›</summary>
            <div className="flex flex-col gap-[6px] pb-[2px] pt-[10px] leading-[1.55]">
              {s.how.map((h, i) => (
                <div key={i}>{h}</div>
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </div>
  );
}

export function WeekPanel({ view, unitsControl }: { view: WeekView; unitsControl: ReactNode }) {
  const cols = view.tiles.length;
  return (
    <div className={`${C.panel} px-5 pb-2 pt-5 sm:px-6 sm:pt-6`}>
      <div className="flex flex-col gap-2 pb-4">
        {/* The units control shares the phase line, so the title and note keep the full width on phones. */}
        <div className="flex min-h-[34px] items-center justify-between gap-3">
          <div className={C.kicker13}>{view.range}</div>
          {unitsControl}
        </div>
        <div className="type-h3">{view.title}</div>
        <div className="text-base leading-[1.55] text-[var(--bp-ink2)]">{view.note}</div>
      </div>
      <div
        className={`grid gap-2 pb-5 ${cols > 2 ? "max-[419px]:!grid-cols-2" : ""}`}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {view.tiles.map((t) => (
          <div key={t.label} className="rounded-[14px] bg-[var(--bp-inner)] p-4">
            <div className={`text-2xl font-semibold tracking-[-0.02em] ${t.run ? "text-endurance" : ""}`}>{t.value}</div>
            <div className="mt-[2px] text-xs text-[var(--bp-ink3)]">{t.label}</div>
          </div>
        ))}
      </div>
      {view.sessions.map((s) => (
        <SessionRow key={s.day} s={s} />
      ))}
    </div>
  );
}

export function GlanceTable({ rows, week, onPick }: { rows: GlanceViewRow[]; week: number; onPick: (w: number) => void }) {
  return (
    <div className={`${C.panelFlat} flex flex-col gap-[6px] px-5 pb-2 pt-5 sm:px-6 sm:pt-6`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="type-h3">All 8 weeks at a glance</div>
        <div className="text-xs text-[var(--bp-ink3)]">
          Tap a week number to open it<span className="md:hidden">. Swipe for more.</span>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-separate border-spacing-0 text-center text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-[124px] bg-[var(--bp-panel)] py-[14px] pr-2 text-left md:w-[150px] text-xs font-normal text-[var(--bp-ink3)]">Week</th>
              {Array.from({ length: 8 }, (_, k) => (
                <th key={k} className="px-[2px] py-2">
                  <button
                    type="button"
                    aria-label={`Open week ${k + 1}`}
                    aria-pressed={k === week}
                    onClick={() => onPick(k)}
                    className={`h-[30px] w-[34px] cursor-pointer rounded-[9px] border-0 font-[inherit] text-xs font-semibold ${
                      k === week ? "bg-[var(--bp-ink)] text-[var(--bp-on-light)]" : "bg-[var(--bp-head)] text-[var(--bp-spec)]"
                    }`}
                  >
                    {k + 1}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="sticky left-0 z-10 border-t border-[var(--bp-line)] bg-[var(--bp-panel)] py-[14px] pr-2 text-left">
                  <div className="font-medium" style={{ color: r.kind === "lift" ? "var(--bp-ink)" : "var(--endurance)" }}>
                    {r.name}
                  </div>
                  <div className="text-xs text-[var(--bp-ink3)]">{r.sub}</div>
                </td>
                {r.cells.map((c, k) => {
                  const on = k === week;
                  const muted = k === 7;
                  return (
                    <td
                      key={k}
                      className={`border-t border-[var(--bp-line)] px-[2px] py-[14px] ${
                        on
                          ? "bg-white/[0.06] font-bold text-[var(--bp-ink)]"
                          : `font-medium ${muted ? "text-[var(--bp-ink3)]" : "text-[var(--bp-ink)]"}`
                      }`}
                    >
                      {c}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
