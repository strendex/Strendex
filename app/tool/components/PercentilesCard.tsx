// The two percentiles behind the score, each against the frozen reference
// dataset. Leaderboard placement is a different thing measured against a
// different group, so it is never a percentage and only shows with rankings.

import type { ReactNode } from "react";
import { betterThanLine, wholePercentile } from "@/lib/tool/resultPresentation";
import type { ScoreResultView } from "@/lib/tool/scoreSubmission";

export default function PercentilesCard({
  result,
  ticks,
  children,
}: {
  result: ScoreResultView;
  /** How many ticks fit across the card. */
  ticks: number;
  /** Leaderboard placement, when rankings are open. */
  children?: ReactNode;
}) {
  return (
    <section aria-label="Your percentiles" className="rcard">
      <Percentile side="strength" label="Strength percentile" percentile={result.strengthPercentile} ticks={ticks} />
      <Percentile side="endurance" label="Endurance percentile" percentile={result.endurancePercentile} ticks={ticks} />
      {/* A new tab, so nobody loses their result. */}
      <a href="/methodology" target="_blank" rel="noopener" className="compare-link tool-tap">
        Who am I compared with?
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      {children}
    </section>
  );
}

function Percentile({
  side,
  label,
  percentile,
  ticks,
}: {
  side: "strength" | "endurance";
  label: string;
  percentile: number;
  ticks: number;
}) {
  const shown = wholePercentile(percentile);
  const end = Math.max(0, Math.round((shown / 100) * ticks) - 1);
  const colour = side === "strength" ? "text-strength" : "text-endurance";
  return (
    <>
      <div className="pct">
        <span>
          {label}
          <small>{betterThanLine(percentile)}</small>
        </span>
        <b className={colour}>{shown}</b>
      </div>
      <div aria-hidden="true" className={`ticks ${colour}`}>
        {Array.from({ length: ticks }, (_, i) => (
          <i key={i} data-on={i === end ? "end" : i < end ? "" : undefined} />
        ))}
      </div>
    </>
  );
}
