// The report's guide sections, in the design's order: why the plan is built
// this way, running paces, lifting well, when things don't go to plan, recovery
// basics, after week 8, how this Blueprint was made, what would move your
// score, and the disclaimer. Sections with nothing to show are not rendered.

import type { PlanWeek } from "@/lib/blueprint/types";
import {
  DISCLAIMER,
  LIFTING_INTRO,
  RECOVERY_INTRO,
  type LiftCard,
  type OutcomeCard,
  type PaceCard,
  type RowItem,
  type ScenarioRow,
} from "@/lib/blueprint/reportView";
import { C, SectionHead } from "./styles";

export function WhySection({ why, phases }: { why: string | null; phases: PlanWeek["phase"][] }) {
  return (
    <section className={C.section}>
      <SectionHead title="Why the plan is built this way" lead={why} />
      <div className={C.cards}>
        {phases.map((p) => (
          <div key={p.range} className={`${C.card} gap-[10px]`}>
            <div className={C.kicker13}>{p.range}</div>
            <div className="text-[20px] font-semibold tracking-[-0.02em]">{p.name}</div>
            <div className={C.text14}>{p.focus}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function PacesSection({ intro, cards }: { intro: string; cards: PaceCard[] }) {
  if (cards.length === 0) return null;
  return (
    <section className={C.section}>
      <SectionHead title="Your running paces" lead={intro} />
      <div className={C.cards}>
        {cards.map((c) => (
          <div key={c.zone} className={`${C.card} gap-2`}>
            <div className="text-[13px] font-medium text-[var(--bp-run)]">{c.label}</div>
            <div className="text-[34px] font-semibold tracking-[-0.03em]">
              {c.value}
              <span className="text-[15px] font-normal text-[var(--bp-ink3)]">{c.suffix}</span>
            </div>
            <div className={C.text14}>{c.text}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function LiftingSection({ cards, guidance }: { cards: LiftCard[]; guidance: string[] }) {
  if (cards.length === 0) return null;
  return (
    <section className={C.section}>
      <SectionHead title="Lifting well" lead={LIFTING_INTRO} />
      <div className={C.cards}>
        {cards.map((c) => (
          <div key={c.lift} className={`${C.card} gap-[14px]`}>
            <div className="text-[18px] font-semibold">{c.name}</div>
            {c.steps.length > 0 ? (
              <div className="flex flex-col gap-[6px] rounded-[12px] bg-[var(--bp-inner)] p-3 text-[14px]">
                <div className="text-[12px] text-[var(--bp-ink3)]">Warm-up</div>
                {c.steps.map((s) => (
                  <div key={s.w} className="flex justify-between gap-3">
                    <span className="text-[var(--bp-spec)]">{s.w}</span>
                    <span className="font-medium">{s.r}</span>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="flex flex-col gap-2 text-[14px] leading-[1.5] text-[var(--bp-ink2)]">
              {c.cues.map((cue) => (
                <div key={cue}>{cue}</div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {guidance.length > 0 ? (
        <div className={`${C.panelFlat} px-6 py-[6px]`}>
          {guidance.map((g, i) => (
            <div
              key={i}
              className={`py-[18px] text-[14px] leading-[1.55] text-[var(--bp-ink2)] ${
                i < guidance.length - 1 ? "border-b border-[var(--bp-line)]" : ""
              }`}
            >
              {g}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function PlanBSection({ rows }: { rows: RowItem[] }) {
  return (
    <section className={C.section}>
      <SectionHead title="When things don't go to plan" lead="They won't always. Here's what to do." />
      <div className={`${C.panelFlat} px-6 py-[6px]`}>
        {rows.map((r, i) => (
          <div
            key={r.title}
            className={`grid grid-cols-[minmax(140px,220px)_minmax(0,1fr)] gap-x-6 gap-y-[6px] py-[18px] ${
              i < rows.length - 1 ? "border-b border-[var(--bp-line)]" : ""
            }`}
          >
            <div className="text-[15px] font-semibold">{r.title}</div>
            <div className={C.text14}>{r.text}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function RecoverySection({ cards }: { cards: RowItem[] }) {
  return (
    <section className={C.section}>
      <SectionHead title="Recovery basics" lead={RECOVERY_INTRO} />
      <div className={C.cards}>
        {cards.map((c) => (
          <div key={c.title} className={`${C.card} gap-2`}>
            <div className="text-[17px] font-semibold">{c.title}</div>
            <div className={C.text14}>{c.text}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function AfterWeek8Section({ cards }: { cards: OutcomeCard[] }) {
  return (
    <section className={C.section}>
      <SectionHead title="After week 8" lead="Your week 8 tests tell you what to do next." />
      <div className={C.cards}>
        {cards.map((c) => (
          <div key={c.kicker} className={`${C.card} gap-2`}>
            <div className={C.kicker13}>{c.kicker}</div>
            <div className="text-[17px] font-semibold">{c.title}</div>
            <div className={C.text14}>{c.text}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function MadeHowSection() {
  return (
    <section className={`${C.panel} flex flex-wrap items-start gap-x-8 gap-y-5 px-6 py-7`}>
      <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-2">
        <div className="text-[13px] font-medium text-[var(--bp-lime)]">How this Blueprint was made</div>
        <div className="text-[24px] font-semibold leading-[1.2] tracking-[-0.025em]">Fitness and technology, working together.</div>
      </div>
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3 text-[14px] leading-[1.6] text-[var(--bp-ink2)]">
        <div>
          <span className="font-medium text-[var(--bp-ink)]">The numbers come from Strendex.</span> Your Hybrid Score,
          percentiles, every weight, pace, distance and week of progression are calculated by the Strendex scoring engine
          from the results you entered. They&apos;re exact, not guessed.
        </div>
        <div>
          <span className="font-medium text-[var(--bp-ink)]">The coaching comes from frontier AI.</span> A cutting-edge
          frontier AI model reads your results and your answers, then writes the guidance around those numbers so the plan
          fits you, not an average athlete.
        </div>
      </div>
    </section>
  );
}

export function ScenariosDetails({ rows, note }: { rows: ScenarioRow[]; note: string | null }) {
  if (rows.length === 0) return null;
  return (
    <details className={`${C.panelFlat} px-6 py-5`}>
      <summary className={`${C.summaryMarker} text-[16px] font-semibold`}>What would move your score most? ›</summary>
      <div className="mt-3 flex flex-col text-[14px]">
        {rows.map((r) => (
          <div key={r.id} className="flex justify-between gap-3 border-t border-[var(--bp-line)] py-[14px]">
            <span className="text-[var(--bp-ink2)]">{r.label}</span>
            <span className="flex-none font-semibold">
              {r.from} → {r.to}
            </span>
          </div>
        ))}
        {note ? <div className="pt-2 text-[13px] leading-[1.55] text-[var(--bp-ink3)]">{note}</div> : null}
      </div>
    </details>
  );
}

export function Disclaimer() {
  return <p className="m-0 -mt-10 text-center text-[12px] text-[var(--bp-fine)]">{DISCLAIMER}</p>;
}
