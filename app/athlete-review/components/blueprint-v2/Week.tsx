// "Your training, week by week": the week picker, the selected week's panel
// (with the km / mi switch) and the at-a-glance table.

import type { RunUnit } from "@/lib/blueprint/types";
import type { GlanceViewRow, SessionView, WeekView } from "@/lib/blueprint/reportView";
import { C } from "./styles";

const DOT: Record<SessionView["dot"], string> = {
  lift: "var(--bp-lift)",
  run: "var(--bp-run)",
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
                ? "border-[var(--bp-lime)] bg-[var(--bp-lime)] text-[var(--bp-on-lime)]"
                : "border-[var(--bp-tab-line)] bg-[var(--bp-tab)] text-[var(--bp-ink)]"
            }`}
          >
            <span className="block text-[11px] opacity-70 max-[380px]:text-[9px]">Week</span>
            <span className="block text-[18px] font-semibold">{k + 1}</span>
          </button>
        );
      })}
    </div>
  );
}

export function RunUnitSwitch({ unit, onChange }: { unit: RunUnit; onChange: (u: RunUnit) => void }) {
  return (
    <div className="inline-flex flex-none rounded-full bg-[var(--bp-inner)] p-[3px]" role="group" aria-label="Running units">
      {(["km", "mi"] as const).map((u) => (
        <button
          key={u}
          type="button"
          aria-pressed={unit === u}
          onClick={() => onChange(u)}
          className={`cursor-pointer rounded-full border-0 px-[14px] py-[6px] font-[inherit] text-[13px] font-semibold ${
            unit === u ? "bg-[var(--bp-ink)] text-[var(--bp-on-lime)]" : "bg-transparent text-[var(--bp-ink2)]"
          }`}
        >
          {u}
        </button>
      ))}
    </div>
  );
}

function SessionRow({ s }: { s: SessionView }) {
  return (
    <div className="grid grid-cols-[52px_minmax(0,1fr)] gap-[14px] border-t border-[var(--bp-line)] py-5">
      <div className="flex flex-col gap-2 pt-[3px]">
        <div className="text-[14px] font-medium text-[var(--bp-ink2)]">{s.day}</div>
        <div className="h-2 w-2 rounded-[9px]" style={{ background: DOT[s.dot] }} />
      </div>
      <div className="flex min-w-0 flex-col gap-[10px]">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-[17px] font-semibold tracking-[-0.01em]">{s.title}</div>
          {s.mins ? <div className="flex-none text-[13px] text-[var(--bp-ink3)]">{s.mins}</div> : null}
        </div>
        <div className="text-[14px] leading-[1.55] text-[var(--bp-ink2)]">{s.line}</div>
        {s.items.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--bp-inner)] px-[14px] py-3 text-[14px] leading-[1.45]">
            {s.items.map((it, i) => (
              <div key={`${it.name}-${i}`} className="flex flex-wrap justify-between gap-x-4 gap-y-[6px]">
                <span className="font-medium">{it.name}</span>
                <span className="text-right text-[var(--bp-spec)]">{it.spec}</span>
              </div>
            ))}
          </div>
        ) : null}
        {s.how.length > 0 ? (
          <details className="text-[14px] text-[var(--bp-ink2)]">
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

export function WeekPanel({
  view,
  unit,
  onUnit,
  showUnitSwitch,
}: {
  view: WeekView;
  unit: RunUnit;
  onUnit: (u: RunUnit) => void;
  showUnitSwitch: boolean;
}) {
  const cols = view.tiles.length;
  return (
    <div className={`${C.panel} px-6 pb-[10px] pt-6`}>
      <div className="flex flex-col gap-[6px] pb-[18px]">
        {/* The km / mi switch shares the phase line, so the title and note keep the full width on phones. */}
        <div className="flex min-h-[34px] items-center justify-between gap-3">
          <div className={C.kicker13}>{view.range}</div>
          {showUnitSwitch ? <RunUnitSwitch unit={unit} onChange={onUnit} /> : null}
        </div>
        <div className="text-[26px] font-semibold tracking-[-0.025em]">{view.title}</div>
        <div className="text-[15px] leading-[1.55] text-[var(--bp-ink2)]">{view.note}</div>
      </div>
      <div
        className={`grid gap-2 pb-5 ${cols > 2 ? "max-[419px]:!grid-cols-2" : ""}`}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {view.tiles.map((t) => (
          <div key={t.label} className="rounded-[14px] bg-[var(--bp-inner)] p-[14px]">
            <div className={`text-[22px] font-semibold tracking-[-0.02em] ${t.run ? "text-[var(--bp-run)]" : ""}`}>{t.value}</div>
            <div className="mt-[2px] text-[12px] text-[var(--bp-ink3)]">{t.label}</div>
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
    <div className={`${C.panelFlat} flex flex-col gap-[6px] px-6 pb-2 pt-[22px]`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="text-[18px] font-semibold tracking-[-0.015em]">All 8 weeks at a glance</div>
        <div className="text-[12px] text-[var(--bp-ink3)]">Tap a week number to open it</div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-center text-[14px]">
          <thead>
            <tr>
              <th className="w-[150px] py-[14px] text-left text-[12px] font-normal text-[var(--bp-ink3)]">Week</th>
              {Array.from({ length: 8 }, (_, k) => (
                <th key={k} className="px-[2px] py-2">
                  <button
                    type="button"
                    aria-label={`Open week ${k + 1}`}
                    aria-pressed={k === week}
                    onClick={() => onPick(k)}
                    className={`h-[30px] w-[34px] cursor-pointer rounded-[9px] border-0 font-[inherit] text-[13px] font-semibold ${
                      k === week ? "bg-[var(--bp-lime)] text-[var(--bp-on-lime)]" : "bg-[var(--bp-head)] text-[var(--bp-spec)]"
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
              <tr key={r.key} className="border-t border-[var(--bp-line)]">
                <td className="py-[14px] text-left">
                  <div className="font-medium" style={{ color: r.kind === "lift" ? "var(--bp-ink)" : "var(--bp-run)" }}>
                    {r.name}
                  </div>
                  <div className="text-[12px] text-[var(--bp-ink3)]">{r.sub}</div>
                </td>
                {r.cells.map((c, k) => {
                  const on = k === week;
                  const muted = k === 7;
                  return (
                    <td
                      key={k}
                      className={`px-[2px] py-[14px] ${
                        on
                          ? "bg-[rgba(223,255,0,0.06)] font-bold text-[var(--bp-lime)]"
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
