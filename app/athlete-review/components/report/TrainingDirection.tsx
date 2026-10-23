// Section D — Your training direction: prioritise, maintain, reduce.

import type { AthleteReviewReport } from "@/lib/athleteReview/types";
import { PROSE, ReportSection, SURFACE } from "./shared";

const GROUPS = [
  { key: "prioritize", label: "Prioritise", mark: "↑" },
  { key: "maintain", label: "Maintain", mark: "=" },
  { key: "reduce", label: "Reduce", mark: "↓" },
] as const;

export default function TrainingDirection({ report }: { report: AthleteReviewReport }) {
  const td = report.trainingDirection;
  return (
    <ReportSection id="direction-heading" index={4} kicker="Your training direction" title={td.emphasis}>
      <p className={PROSE}>{td.why}</p>
      <div className={`mt-6 grid grid-cols-1 divide-y divide-white/[0.08] sm:grid-cols-3 sm:divide-x sm:divide-y-0 ${SURFACE}`}>
        {GROUPS.map((g) => (
          <div key={g.key} className="px-5 py-4 sm:px-5">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.12em] text-white">
              <span aria-hidden="true" className="grid h-5 w-5 place-items-center rounded border border-white/25 text-[12px] leading-none text-white/80">
                {g.mark}
              </span>
              {g.label}
            </h3>
            <ul className="mt-3 space-y-2.5">
              {td[g.key].map((item, i) => (
                <li key={i} className="text-[14px] leading-relaxed text-white/80">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </ReportSection>
  );
}
