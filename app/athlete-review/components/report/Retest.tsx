// Section F — Retest at week eight. What to measure, "Today" and "Scenario
// assumed" are Strendex's: the measures are named on the server from the
// athlete's own benchmark (coachingContext.retestPlan), never by the model.
// How to test, what progress looks like and the next decision are the model's.
// How to compare fairly, and what a retest does not do to the Hybrid Score, are
// Strendex's own guidance — worded for any test, timed or easy-effort.

import type { AthleteReviewResponse } from "@/lib/athleteReview/types";
import { KICKER_CLASS, ReportSection, SURFACE } from "./shared";

/** Server-owned: the conditions that make two tests comparable. */
export const FAIR_COMPARISON = [
  "Repeat each check the way you did it first: the same route or surface, the same exercise standard and depth, the same warm-up.",
  "Test rested — not the day after a hard session — at a similar time of day if you can.",
  "Do the run check and the lift checks on different days, and compare each result with your own first result.",
] as const;

/** Server-owned: a retest shows whether training worked; it is not a new benchmark. */
export const RETEST_SCORE_NOTE =
  "These checks show whether your training is working. They don’t produce a new Hybrid Score — that comes from entering a new benchmark.";

export default function Retest({ result }: { result: AthleteReviewResponse }) {
  const { report, diagnosis } = result;
  const t = diagnosis.bestFit?.targets ?? null;
  const rows: { label: string; today: string; assumed: string }[] = [];
  if (t) {
    if (t.run) rows.push({ label: t.run.label, today: t.run.current, assumed: t.run.target ? `~${t.run.target}` : "Held" });
    for (const l of t.lifts) {
      rows.push({ label: l.label, today: `${l.current} ${t.unit}`, assumed: l.target !== null ? `~${l.target} ${t.unit}` : "Held" });
    }
  }

  return (
    <ReportSection id="retest-heading" index={6} kicker="Retest at week 8" title="How you’ll know it worked">
      {report.retest.metrics.length > 0 ? (
        <>
          <h3 className={`mb-2 ${KICKER_CLASS}`}>What to measure</h3>
          <ul className="mb-6 flex flex-wrap gap-2">
            {report.retest.metrics.map((m) => (
              <li key={m} className="rounded-lg border border-white/15 px-3 py-1.5 text-[14px] text-white/85">
                {m}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h3 className={KICKER_CLASS}>How to retest</h3>
      <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-white/80">{report.retest.protocol}</p>

      {rows.length > 0 ? (
        <div className={`mt-5 ${SURFACE} px-4 py-2 sm:px-5`}>
          <table className="w-full text-left text-[14px] tabular-nums">
            <caption className="sr-only">Your starting numbers and what the recommended scenario assumed</caption>
            <thead>
              <tr className="text-[11px] uppercase tracking-[0.12em] text-white/45">
                <th scope="col" className="py-2 font-medium">Measure</th>
                <th scope="col" className="py-2 text-right font-medium">Today</th>
                <th scope="col" className="py-2 text-right font-medium">Scenario assumed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row" className="py-2.5 font-normal text-white/65">{r.label}</th>
                  <td className="py-2.5 text-right text-white/80">{r.today}</td>
                  <td className="py-2.5 text-right font-semibold text-white">{r.assumed}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="pb-2 pt-1 text-[11px] leading-relaxed text-white/40">
            What the scenario assumed — for comparison, not a target.
          </p>
        </div>
      ) : null}

      <p className="mt-6 text-[15px] leading-relaxed text-white/80">
        <span className="font-semibold text-white">Progress looks like:</span> {report.retest.successSignal}
      </p>

      <h3 className={`mt-6 ${KICKER_CLASS}`}>Compare fairly</h3>
      <ul className="mt-2 space-y-1.5">
        {FAIR_COMPARISON.map((line) => (
          <li key={line} className="flex gap-3 text-[14px] leading-relaxed text-white/70">
            <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-white/40" />
            {line}
          </li>
        ))}
      </ul>

      <p className="mt-6 text-[15px] leading-relaxed text-white/80">
        <span className="font-semibold text-white">Then decide your next block:</span> {report.retest.nextDecision}
      </p>

      <p className="mt-4 text-[13px] leading-relaxed text-white/55">{RETEST_SCORE_NOTE}</p>
    </ReportSection>
  );
}
