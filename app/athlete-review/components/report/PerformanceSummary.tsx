// Section A — Your performance. Every number here is Strendex scoring
// (result.diagnosis); the interpretation underneath is the model's.

import {
  balanceStatement,
  formatGain,
  headlineTarget,
  recommendationReason,
  SCENARIO_LABEL,
} from "@/lib/athleteReview/reportFormat";
import type { AthleteReviewResponse } from "@/lib/athleteReview/types";
import { KICKER_CLASS, PercentileBar, PROSE, SURFACE } from "./shared";

export default function PerformanceSummary({ result }: { result: AthleteReviewResponse }) {
  const { diagnosis: d, report } = result;
  const best = d.bestFit;
  const target = best ? headlineTarget(best.targets) : null;

  return (
    <section aria-labelledby="performance-heading" data-section="diagnosis" data-report-section>
      <p className={KICKER_CLASS}>01 · Your performance</p>
      <h2 id="performance-heading" className="sr-only">
        Your performance
      </h2>

      <div className={`mt-3 ${SURFACE}`}>
        {/* Score, tier and type */}
        <div className="flex items-end justify-between gap-4 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="shrink-0">
            <div className="text-[13px] text-white/55">Hybrid Score</div>
            <div className="mt-1 flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="font-display text-[64px] leading-[0.85] tabular-nums text-[#DFFF00]">
                {d.hybridScore}
              </span>
              <span className="text-[14px] font-medium text-white/45">/ 100</span>
            </div>
          </div>
          <div className="min-w-0 text-right">
            <span className="inline-flex rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 text-[11px] font-semibold tracking-widest text-white/85">
              {d.tier}
            </span>
            <div className="mt-2 text-[12px] font-medium leading-snug text-white/60">{d.archetype}</div>
          </div>
        </div>

        {/* Strength vs endurance */}
        <div className="space-y-4 px-5 pt-6 sm:px-6">
          <PercentileBar label="Strength" value={d.strengthPercentile} lower={d.trailingSide === "strength"} />
          <PercentileBar label="Endurance" value={d.endurancePercentile} lower={d.trailingSide === "endurance"} />
          <p className="text-[14px] leading-snug text-white/80">{balanceStatement(d)}</p>
          <p className="text-[12px] leading-snug text-white/50">
            {d.nextTier
              ? `Next tier: ${d.nextTier.tier} from ${d.nextTier.threshold} — ${d.nextTier.pointsAway} point${d.nextTier.pointsAway === 1 ? "" : "s"} away.`
              : "Top tier reached — WORLD CLASS is the highest Strendex tier."}
          </p>
        </div>

        {/* Recommended focus and its modelled outcome */}
        <div className="mt-6 border-t border-white/[0.08] px-5 py-5 sm:px-6">
          <p className={KICKER_CLASS}>Focus for this block</p>
          {best ? (
            <>
              <p className="mt-2 text-lg font-semibold leading-snug text-white">{SCENARIO_LABEL[best.id]}</p>
              <p className="mt-1 text-[13px] leading-snug text-white/55">{recommendationReason(d)}</p>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                <div>
                  <dt className="text-[12px] text-white/50">What-if Hybrid Score</dt>
                  <dd className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-[15px] text-white/50">{best.currentHybridScore}</span>
                    <span aria-hidden="true" className="text-white/35">→</span>
                    <span className="sr-only">to</span>
                    <span className="text-2xl font-semibold text-white">{best.projectedHybridScore}</span>
                    <span className="text-[13px] font-semibold text-white/75">{formatGain(best.projectedGain)}</span>
                  </dd>
                </div>
                {target ? (
                  <div>
                    <dt className="text-[12px] text-white/50">Scenario assumes · {target.label}</dt>
                    <dd className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                      <span className="text-[15px] text-white/50">{target.current}</span>
                      <span aria-hidden="true" className="text-white/35">→</span>
                      <span className="sr-only">to</span>
                      <span className="text-[17px] font-semibold text-white">{target.target}</span>
                    </dd>
                  </div>
                ) : null}
              </dl>
              {best.reachesHigherTier ? (
                <p className="mt-3 text-[13px] font-medium text-white">That what-if score would be in {best.projectedTier}.</p>
              ) : null}
            </>
          ) : (
            <p className="mt-2 text-sm leading-relaxed text-white/70">
              Strendex couldn’t model a score change from your numbers, so this Blueprint makes no score estimate.
            </p>
          )}
        </div>
      </div>

      {/* The model's reading of it */}
      <div className="mt-6" data-ai="interpretation">
        <p className="text-[19px] font-semibold leading-snug text-white">{report.headline}</p>
        <p className={`mt-2 ${PROSE}`}>{report.insight}</p>
      </div>
    </section>
  );
}
