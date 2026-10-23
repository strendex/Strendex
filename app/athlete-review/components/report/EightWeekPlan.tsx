// Section E — Your next eight weeks: a typical week, three phases, recovery.
// Session content is the model's, checked by the server against this athlete's
// limits (days, minutes, running, hard sessions). Session numbers (an order,
// not weekdays: Strendex knows how many days, not which) and phase week ranges
// are Strendex's own.

import { BLOCK_WEEKS, PHASE_WEEKS, type AthleteReviewReport, type PlanSession } from "@/lib/athleteReview/types";
import { KICKER_CLASS, ReportSection, SURFACE } from "./shared";

const TYPE_LABEL: Record<PlanSession["type"], string> = {
  strength: "Strength",
  run: "Run",
  hybrid: "Hybrid",
  conditioning: "Conditioning",
  mobility: "Mobility",
};

const INTENSITY: Record<PlanSession["intensity"], { label: string; level: number }> = {
  easy: { label: "Easy", level: 1 },
  moderate: { label: "Moderate", level: 2 },
  hard: { label: "Hard", level: 3 },
};

/** Effort as three steps, with the word beside it — never colour or shape alone. */
function Effort({ intensity }: { intensity: PlanSession["intensity"] }) {
  const { label, level } = INTENSITY[intensity];
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-white/65">
      <span aria-hidden="true" className="flex gap-0.5">
        {[1, 2, 3].map((n) => (
          <span key={n} data-print-bar={n <= level ? "" : undefined} className={`h-2.5 w-1 rounded-sm ${n <= level ? "bg-white/80" : "bg-white/15"}`} />
        ))}
      </span>
      {label} effort
    </span>
  );
}

/** Weeks 1–2, 3–6, 7–8 drawn to scale on the eight weeks. */
const PHASE_SPANS = [2, 4, 2];

export default function EightWeekPlan({ report }: { report: AthleteReviewReport }) {
  const { sessions, arrangement } = report.weekPlan;
  const longest = Math.max(...sessions.map((s) => s.durationMinutes));

  return (
    <ReportSection
      id="plan-heading"
      index={5}
      kicker="Your next eight weeks"
      title="Your training week"
      intro={`${sessions.length} training day${sessions.length === 1 ? "" : "s"} a week, up to ${longest} minutes each. Rest or easy movement on the other days.`}
    >
      <ol className={`${SURFACE} divide-y divide-white/[0.08]`}>
        {sessions.map((s, i) => (
          <li key={i} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-3 px-4 py-4 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:px-6">
            <div className="pt-0.5">
              <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-white/45">Session</div>
              <div className="font-display text-[26px] leading-none tabular-nums text-white">{i + 1}</div>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">
                  {TYPE_LABEL[s.type]}
                </span>
                <span className="text-[12px] tabular-nums text-white/65">Up to {s.durationMinutes} min</span>
                <Effort intensity={s.intensity} />
              </div>
              <h3 className="mt-1.5 text-[16px] font-semibold leading-snug text-white">{s.title}</h3>
              <p className="mt-1.5 whitespace-pre-line text-[14px] leading-relaxed text-white/80">{s.prescription}</p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-white/50">Why: {s.purpose}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[14px] leading-relaxed text-white/70">
        <span className="font-semibold text-white">Arranging your week.</span> {arrangement}
      </p>

      {/* Phases */}
      <h3 className={`mt-10 ${KICKER_CLASS}`}>How the {BLOCK_WEEKS} weeks progress</h3>
      <div className="mt-3 flex gap-1" aria-hidden="true">
        {PHASE_WEEKS.map((w, i) => (
          <div key={w} style={{ flexGrow: PHASE_SPANS[i] }} className="basis-0">
            <div data-print-bar className={`h-1.5 rounded-full ${i === 1 ? "bg-white/70" : "bg-white/35"}`} />
            <div className="mt-1.5 text-[11px] tabular-nums text-white/50">{w}</div>
          </div>
        ))}
      </div>
      <ol className="mt-5 space-y-5">
        {report.phases.map((p, i) => (
          <li key={i} className="grid grid-cols-1 gap-1 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4">
            <div className="text-[12px] font-semibold uppercase tracking-[0.12em] text-white/50">{PHASE_WEEKS[i]}</div>
            <div>
              <h4 className="text-[15px] font-semibold text-white">{p.focus}</h4>
              <p className="mt-1 text-[14px] leading-relaxed text-white/75">{p.guidance}</p>
            </div>
          </li>
        ))}
      </ol>

      {/* Recovery */}
      <h3 className={`mt-10 ${KICKER_CLASS}`}>Recovery guardrails</h3>
      <ul className="mt-3 space-y-2.5">
        {report.recoveryGuardrails.map((g, i) => (
          <li key={i} className="flex gap-3 text-[14px] leading-relaxed text-white/80">
            <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-white/50" />
            {g}
          </li>
        ))}
      </ul>
    </ReportSection>
  );
}
