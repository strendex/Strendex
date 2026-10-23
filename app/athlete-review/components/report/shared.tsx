// Shared building blocks for the Performance Blueprint report sections.

import type { ReactNode } from "react";
import { KICKER_CLASS } from "../primitives";

export { KICKER_CLASS };

export const PROSE = "text-[15px] leading-relaxed text-white/75";
export const SURFACE = "rounded-2xl border border-white/10 bg-[#16191F]";

/** A numbered report section: "02 · What's limiting your score". */
export function ReportSection({
  id,
  index,
  kicker,
  title,
  intro,
  children,
}: {
  id: string;
  index: number;
  kicker: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="break-inside-avoid-page border-t border-white/10 pt-10" data-report-section>
      <p className={KICKER_CLASS}>
        <span className="tabular-nums">{String(index).padStart(2, "0")}</span> · {kicker}
      </p>
      <h2 id={id} className="mt-2 text-[22px] font-semibold leading-tight tracking-[-0.01em] text-white sm:text-2xl">
        {title}
      </h2>
      {intro ? <div className="mt-2 max-w-[60ch] text-sm leading-relaxed text-white/55">{intro}</div> : null}
      <div className="mt-6">{children}</div>
    </section>
  );
}

/** Small factual label, e.g. "Recommended for your goal". Neutral colours only. */
export function Tag({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-px text-[10px] font-semibold uppercase tracking-[0.12em] ${
        strong ? "border-white/60 text-white" : "border-white/20 text-white/65"
      }`}
    >
      {children}
    </span>
  );
}

/** A percentile bar with its value in text; the bar itself is presentation only. */
export function PercentileBar({ label, value, lower }: { label: string; value: number; lower: boolean }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-2 text-[13px] text-white/70">
          {label}
          {lower ? <Tag>Lower side</Tag> : null}
        </span>
        <span className="text-[15px] font-semibold tabular-nums text-white">{value.toFixed(1)}%</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden="true">
        <div
          data-print-bar
          className="h-full rounded-full bg-white/60"
          style={{ width: `${Math.max(2, Math.min(100, value))}%` }}
        />
      </div>
    </div>
  );
}
