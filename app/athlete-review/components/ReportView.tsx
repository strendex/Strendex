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
        <h1 data-screen-heading tabIndex={-1} className="type-h1 mt-2 text-white outline-none sm:mt-3">
          Your Performance Blueprint
        </h1>
        <p className="mt-2 max-w-[60ch] text-xs leading-relaxed text-white/50 sm:mt-3">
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
