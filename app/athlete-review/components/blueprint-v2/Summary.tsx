// Top of the report: the score dial with percentile bars, and the goal card.

import type { GoalView, SummaryBar } from "@/lib/blueprint/reportView";
import type { BlueprintAiText } from "@/lib/blueprint/reportTypes";
import { C } from "./styles";

const CIRCUMFERENCE = 377; // 2π × 60, as the design draws it

function ScoreDial({ score }: { score: number }) {
  const filled = Math.max(0, Math.min(100, score)) * (CIRCUMFERENCE / 100);
  return (
    <div className="relative h-[140px] w-[140px] flex-none">
      <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`Hybrid Score ${score} out of 100`}>
        <circle cx="70" cy="70" r="60" fill="none" stroke="var(--bp-track)" strokeWidth="10" />
        <circle
          cx="70"
          cy="70"
          r="60"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${filled.toFixed(1)} ${CIRCUMFERENCE}`}
          transform="rotate(-90 70 70)"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="type-score text-[40px] leading-none">{score}</div>
        <div className="mt-1 text-xs text-[var(--bp-ink3)]">Hybrid Score</div>
      </div>
    </div>
  );
}

/**
 * The model's opening passage, under the score and goal cards. Only a report
 * the model wrote has one; template and older reports show summary and why.
 */
export function OpeningPassage({ paragraphs }: { paragraphs: readonly string[] }) {
  return (
    <div className="flex max-w-[640px] flex-col gap-4 text-base leading-[1.6] text-[var(--bp-ink2)]">
      {paragraphs.map((p, i) => (
        <p key={i} className="m-0">
          {p}
        </p>
      ))}
    </div>
  );
}

export function SummaryCard({ score, bars, aiText }: { score: number; bars: SummaryBar[]; aiText: BlueprintAiText }) {
  const hasText = Boolean(aiText.summaryLead || aiText.summary);
  return (
    <div className={`${C.panel} flex min-w-0 flex-[1_1_380px] flex-wrap items-center gap-6 p-5 sm:p-6`}>
      <ScoreDial score={score} />
      <div className="flex min-w-[200px] flex-1 flex-col gap-4">
        {hasText ? (
          <div className="text-base leading-[1.5] text-[var(--bp-ink2)]">
            {aiText.summaryLead ? <span className="font-medium text-[var(--bp-ink)]">{aiText.summaryLead}</span> : null}
            {aiText.summaryLead && aiText.summary ? " " : null}
            {aiText.summary}
          </div>
        ) : null}
        {bars.length > 0 ? (
          <div className="flex flex-col gap-3">
            {bars.map((b) => (
              <div key={b.label} className="flex flex-col gap-2">
                <div className="flex justify-between gap-2 text-xs">
                  <span className="text-[var(--bp-ink2)]">{b.label}</span>
                  <span className="font-medium">{b.text}</span>
                </div>
                <div className="h-[5px] rounded-[9px] bg-[var(--bp-track)]">
                  <div
                    className="h-[5px] rounded-[9px]"
                    style={{
                      width: `${Math.max(0, Math.min(100, b.value))}%`,
                      background: b.kind === "lift" ? "var(--strength)" : "var(--endurance)",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function GoalCard({ goal }: { goal: GoalView }) {
  return (
    <div className={`${C.panel} flex min-w-0 flex-[1_1_260px] flex-col justify-between gap-4 p-5 sm:p-6`}>
      <div className={C.kicker13}>Goal by week 8</div>
      <div className="flex flex-col gap-1">
        <div className="text-5xl font-semibold leading-none tracking-[-0.04em]">{goal.big}</div>
        <div className="text-sm text-[var(--bp-ink2)]">{goal.caption}</div>
        {goal.note ? <div className="text-xs text-[var(--bp-ink2)]">{goal.note}</div> : null}
      </div>
      {goal.rows.length > 0 ? (
        <div className="flex flex-col gap-3 border-t border-[var(--bp-line)] pt-4 text-xs text-[var(--bp-ink2)]">
          {goal.rows.map((r) => (
            <div key={r.label} className="flex justify-between gap-3">
              <span>{r.label}</span>
              <span className="text-right text-[var(--bp-ink)]">{r.value}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
