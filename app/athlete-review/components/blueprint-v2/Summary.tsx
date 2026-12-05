// Top of the report: the score dial with percentile bars, and the goal card.

import { useId } from "react";

import type { GoalView, SummaryBar } from "@/lib/blueprint/reportView";
import type { BlueprintAiText } from "@/lib/blueprint/reportTypes";
import { C } from "./styles";

const CIRCUMFERENCE = 377; // 2π × 60, as the design draws it

function ScoreDial({ score }: { score: number }) {
  const id = `dial-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const filled = Math.max(0, Math.min(100, score)) * (CIRCUMFERENCE / 100);
  return (
    <div className="relative h-[140px] w-[140px] flex-none">
      <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`Hybrid Score ${score} out of 100`}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#F2FF7A" />
            <stop offset="1" stopColor="#DFFF00" />
          </linearGradient>
        </defs>
        <circle cx="70" cy="70" r="60" fill="none" stroke="var(--bp-track)" strokeWidth="10" />
        <circle
          cx="70"
          cy="70"
          r="60"
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${filled.toFixed(1)} ${CIRCUMFERENCE}`}
          transform="rotate(-90 70 70)"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-[44px] font-semibold leading-none tracking-[-0.04em]">{score}</div>
        <div className="mt-1 text-[12px] text-[var(--bp-ink3)]">Hybrid Score</div>
      </div>
    </div>
  );
}

export function SummaryCard({ score, bars, aiText }: { score: number; bars: SummaryBar[]; aiText: BlueprintAiText }) {
  const hasText = Boolean(aiText.summaryLead || aiText.summary);
  return (
    <div className={`${C.panel} flex min-w-0 flex-[1_1_380px] flex-wrap items-center gap-6 p-6`}>
      <ScoreDial score={score} />
      <div className="flex min-w-[200px] flex-1 flex-col gap-4">
        {hasText ? (
          <div className="text-[16px] leading-[1.5] text-[var(--bp-ink2)]">
            {aiText.summaryLead ? <span className="font-medium text-[var(--bp-ink)]">{aiText.summaryLead}</span> : null}
            {aiText.summaryLead && aiText.summary ? " " : null}
            {aiText.summary}
          </div>
        ) : null}
        {bars.length > 0 ? (
          <div className="flex flex-col gap-3">
            {bars.map((b) => (
              <div key={b.label} className="flex flex-col gap-[6px]">
                <div className="flex justify-between gap-2 text-[13px]">
                  <span className="text-[var(--bp-ink2)]">{b.label}</span>
                  <span className="font-medium">{b.text}</span>
                </div>
                <div className="h-[5px] rounded-[9px] bg-[var(--bp-track)]">
                  <div
                    className="h-[5px] rounded-[9px]"
                    style={{
                      width: `${Math.max(0, Math.min(100, b.value))}%`,
                      background: b.kind === "lift" ? "var(--bp-lift)" : "var(--bp-run)",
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
    <div className={`${C.panel} flex min-w-0 flex-[1_1_260px] flex-col justify-between gap-[18px] p-6`}>
      <div className={C.kicker13}>Goal by week 8</div>
      <div className="flex flex-col gap-1">
        <div className="text-[52px] font-semibold leading-none tracking-[-0.04em]">{goal.big}</div>
        <div className="text-[14px] text-[var(--bp-ink2)]">{goal.caption}</div>
      </div>
      {goal.rows.length > 0 ? (
        <div className="flex flex-col gap-[10px] border-t border-[var(--bp-line)] pt-[14px] text-[13px] text-[var(--bp-ink2)]">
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
