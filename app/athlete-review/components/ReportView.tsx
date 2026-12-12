"use client";

// The Performance Blueprint report.
//
// Order: your performance → what's limiting you → what-if scenarios → your
// training direction → your next eight weeks → retest at week 8 → actions.
//
// The boundary between Strendex scoring and AI writing is kept on the page:
// every score, percentile, tier, scenario number and target comes from
// `result.diagnosis` / `result.scenarios` (built on the server by Strendex
// scoring); everything in `result.report` is the model's interpretation and
// coaching, validated on the server against this athlete's limits.

import type { AthleteReviewResponse } from "@/lib/athleteReview/types";
import EightWeekPlan from "./report/EightWeekPlan";
import LimitingFactors from "./report/LimitingFactors";
import PerformanceSummary from "./report/PerformanceSummary";
import ReportActions from "./report/ReportActions";
import Retest from "./report/Retest";
import ScenarioComparison from "./report/ScenarioComparison";
import TrainingDirection from "./report/TrainingDirection";
import { KICKER_CLASS } from "./report/shared";

export default function ReportView({
  result,
  onRetake,
  savedLink,
}: {
  result: AthleteReviewResponse;
  onRetake?: () => void;
  savedLink?: string;
}) {
  const { report } = result;

  return (
    <article className="blueprint-report space-y-8 sm:space-y-10">
      <header className="pt-2">
        <p className={KICKER_CLASS}>Performance Blueprint · 8-week block</p>
        <h1 className="mt-2 font-display text-[clamp(30px,8vw,52px)] uppercase leading-[0.95] tracking-[0.005em] text-white sm:mt-3">
          Your Performance Blueprint
        </h1>
        <p className="mt-2 max-w-[60ch] text-[12px] leading-relaxed text-white/50 sm:mt-3 sm:text-[13px]">
          Numbers are calculated by Strendex scoring. The interpretation and plan are written by AI from those
          numbers and your answers.
        </p>
      </header>

      <PerformanceSummary result={result} />
      <LimitingFactors result={result} />
      <ScenarioComparison result={result} />
      <TrainingDirection report={report} />
      <EightWeekPlan report={report} />
      <Retest result={result} />
      <ReportActions report={report} onRetake={onRetake} savedLink={savedLink} />
    </article>
  );
}
