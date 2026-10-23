// Section B — What's limiting your score, and what's already working.
// The scoring limitation is Strendex's own (from the diagnosis); the training
// limitations and strengths are the model's — one to three of each, never padded.

import { scoringLimitation } from "@/lib/athleteReview/reportFormat";
import type { AthleteReviewResponse } from "@/lib/athleteReview/types";
import { KICKER_CLASS, ReportSection, Tag } from "./shared";

export default function LimitingFactors({ result }: { result: AthleteReviewResponse }) {
  const { report, diagnosis } = result;
  const scoring = scoringLimitation(diagnosis);
  return (
    <ReportSection
      id="limiting-heading"
      index={2}
      kicker="What’s limiting you"
      title="What’s limiting your score"
      intro="First how your score is built, then what in your training is getting in the way."
    >
      <ol className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
        <li className="py-4" data-limit="scoring">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[15px] font-semibold leading-snug text-white">{scoring.title}</h3>
            <span className="shrink-0 pt-0.5">
              <Tag>Scoring</Tag>
            </span>
          </div>
          <p className="mt-1.5 text-[15px] leading-relaxed text-white/75">{scoring.detail}</p>
        </li>
        {report.limiters.map((l, i) => (
          <li key={i} className="py-4" data-limit="training">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-[15px] font-semibold leading-snug text-white">{l.title}</h3>
              <span className="shrink-0 pt-0.5">
                <Tag>Training</Tag>
              </span>
            </div>
            <p className="mt-1.5 text-[15px] leading-relaxed text-white/75">{l.detail}</p>
            <p className="mt-1.5 text-[12px] leading-relaxed text-white/45">Based on: {l.evidence}</p>
          </li>
        ))}
      </ol>

      <h3 className={`mt-8 ${KICKER_CLASS}`}>What’s already working</h3>
      <ul className="mt-3 space-y-3">
        {report.strengths.map((s, i) => (
          <li key={i} className="flex gap-3">
            <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-white/50" />
            <div className="min-w-0">
              <p className="text-[15px] leading-relaxed text-white/80">
                <span className="font-semibold text-white">{s.title}.</span> {s.detail}
              </p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-white/45">Based on: {s.evidence}</p>
            </div>
          </li>
        ))}
      </ul>
    </ReportSection>
  );
}
