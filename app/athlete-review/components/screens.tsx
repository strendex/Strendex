"use client";

// Entry and generating screens for the Performance Blueprint.
//
// IntroScreen: a result has carried over — show it back to the athlete, say
// what the Blueprint gives them, then start. Nothing before the paywall
// (PaywallScreen.tsx) mentions payment.
// LandingState: no usable result — send them to the free calculator first.

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BLUEPRINT_DELIVERABLES,
  baselineStats,
  ctaTension,
  type Tension,
} from "@/lib/athleteReview/entryCopy";
import { MY_BLUEPRINT_HREF } from "@/lib/athleteReview/flow";
import { BARBELL_LINE } from "@/lib/athleteReview/safetyCopy";
import type { ResultSnapshotV1 } from "@/lib/athleteReview/types";
import { wholePercent } from "@/lib/tool/resultPresentation";
import { FOCUS_RING, KICKER_CLASS, Kicker, PRIMARY_BUTTON } from "./primitives";

const DISPLAY_H1 =
  "type-h1 text-white";

/** For someone who already has one. */
function MyBlueprintLink() {
  return (
    <p className="mt-3 text-xs leading-relaxed text-white/60">
      Already have a Blueprint?{" "}
      <Link
        href={MY_BLUEPRINT_HREF}
        className={`rounded text-white/80 underline underline-offset-4 hover:text-white ${FOCUS_RING}`}
      >
        Open it
      </Link>
    </p>
  );
}

function Deliverables({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="blueprint-contents" className={className}>
      <h2 id="blueprint-contents" className={KICKER_CLASS}>
        What’s in your Blueprint
      </h2>
      <ol className="mt-4 border-t border-white/[0.08]">
        {BLUEPRINT_DELIVERABLES.map((row, i) => (
          <li key={row.title} className="flex gap-4 border-b border-white/[0.08] py-4">
            <span aria-hidden="true" className="w-6 shrink-0 pt-0.5 text-xs font-medium tabular-nums text-white/65">
              {String(i + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0">
              <div className="text-base font-semibold text-white">{row.title}</div>
              <div className="mt-0.5 text-xs leading-relaxed text-white/65">{row.detail}</div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ─── Landing: no usable result ───────────────────────────────────────────────

export const EXPIRED_MESSAGE =
  "Your last result expired after 24 hours. Recalculate your score to continue — any answers you started are kept.";

const HOW_IT_WORKS = [
  { title: "Get your Hybrid Score", detail: "Bodyweight, three lifts and one run." },
  { title: "Add your training and goals", detail: "Four quick steps on your training, goals and recovery." },
  { title: "Get your Blueprint", detail: "A personalized 8-week training plan." },
];

export function LandingState({ notice }: { notice?: string } = {}) {
  return (
    <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)] lg:gap-20">
      <div>
        {notice ? (
          <p
            role="status"
            className="mb-8 rounded-xl border border-white/15 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-white/80"
          >
            {notice}
          </p>
        ) : null}
        <Kicker>Performance Blueprint</Kicker>
        <h1 data-screen-heading tabIndex={-1} className={`mt-4 outline-none ${DISPLAY_H1}`}>Start with your Hybrid Score.</h1>
        <p className="mt-5 max-w-[46ch] text-base leading-relaxed text-white/70">
          Your Blueprint is built from your own results. Get your Hybrid Score
          first. Your lifts, run and score carry over.
        </p>
        <p className="mt-2 text-sm text-white/65">{BARBELL_LINE}</p>

        <ol className="mt-8 space-y-4">
          {HOW_IT_WORKS.map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <span
                aria-hidden="true"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/15 text-xs font-semibold tabular-nums text-white/70"
              >
                {i + 1}
              </span>
              <div className="min-w-0 pt-0.5">
                <div className="text-base font-semibold text-white">{s.title}</div>
                <div className="mt-0.5 text-xs text-white/65">{s.detail}</div>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-9 max-w-sm">
          <Link href="/tool?intent=athlete-review" className={`${PRIMARY_BUTTON} w-full`}>
            Get my Hybrid Score
          </Link>
          <p className="mt-4 text-center text-xs leading-relaxed text-white/65">
            No account needed. Already scored? Your result carries over in
            the tab you scored it in.
          </p>
          <div className="text-center">
            <MyBlueprintLink />
          </div>
        </div>
      </div>

      <Deliverables className="lg:pt-2" />
    </div>
  );
}

// ─── Intro: a result has carried over ────────────────────────────────────────

function ScoreBlock({ snapshot, size }: { snapshot: ResultSnapshotV1; size: "compact" | "full" }) {
  const { display } = snapshot;
  return (
    <div className={`flex justify-between gap-3 ${size === "full" ? "items-end" : "items-center"}`}>
      <div className="shrink-0">
        {/* The compact card's heading already says "Your Hybrid Score". */}
        {size === "full" ? <div className="whitespace-nowrap text-xs text-white/65">Hybrid Score</div> : null}
        <div className={`flex items-baseline gap-1.5 whitespace-nowrap ${size === "full" ? "mt-1" : ""}`}>
          <span
            className={`type-score leading-[0.85] text-accent ${
              size === "full" ? "text-[64px]" : "text-[40px]"
            }`}
          >
            {display.hybridScore}
          </span>
          <span className="text-sm font-medium text-white/65">/ 100</span>
        </div>
      </div>
      <div className="min-w-0 text-right">
        <div className="inline-flex rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 type-label text-white/85">
          {display.tier}
        </div>
        <div className="mt-2 text-xs font-medium leading-snug text-white/60">{display.archetype}</div>
      </div>
    </div>
  );
}

function CarriedOver() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-white/65">
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M2.5 6.2 5 8.6l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Carried over
    </span>
  );
}

/** Phones only: the athlete's result in one glance, above the start button. */
function CompactSummary({ snapshot, tension }: { snapshot: ResultSnapshotV1; tension: Tension }) {
  return (
    <section
      aria-labelledby="summary-heading"
      className="rounded-2xl border border-white/10 bg-[#16191F] px-4 py-3.5 sm:px-5 lg:hidden"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="summary-heading" className={KICKER_CLASS}>
          Your Hybrid Score
        </h2>
        <CarriedOver />
      </div>
      <div className="mt-2">
        <ScoreBlock snapshot={snapshot} size="compact" />
      </div>
      <p className="mt-3 border-t border-white/[0.08] pt-2.5 text-xs leading-snug text-white/80">
        {tension.summary}
      </p>
    </section>
  );
}

function BalanceBar({
  side,
  label,
  value,
  lower,
}: {
  side: "strength" | "endurance";
  label: string;
  value: number;
  lower: boolean;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-2 text-xs text-white/70">
          {label}
          {lower ? (
            <span className="rounded border border-white/20 px-1.5 py-px type-label text-white/70">
              Lower side
            </span>
          ) : null}
        </span>
        <span className="text-base font-semibold tabular-nums text-white">{wholePercent(value)}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden="true">
        <div className={`h-full rounded-full ${side === "strength" ? "bg-strength" : "bg-endurance"}`} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
      </div>
    </div>
  );
}

/**
 * The full starting point. On laptops it is the right-hand panel, score
 * included. On phones the score is already in the compact summary above the
 * start button, so this shows the detail underneath it.
 */
function BaselinePanel({
  snapshot,
  tension,
  className = "",
}: {
  snapshot: ResultSnapshotV1;
  tension: Tension;
  className?: string;
}) {
  const { display, inputs } = snapshot;
  const stats = baselineStats(inputs);

  return (
    <section
      aria-labelledby="baseline-heading"
      className={`rounded-2xl border border-white/10 bg-[#16191F] ${className}`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5 sm:px-6">
        <h2 id="baseline-heading" className={KICKER_CLASS}>
          <span className="lg:hidden">Your numbers</span>
          <span className="hidden lg:inline">Your starting point</span>
        </h2>
        <span className="hidden lg:inline-flex">
          <CarriedOver />
        </span>
      </div>

      <div className="px-5 pt-5 sm:px-6">
        <div className="mb-6 hidden lg:block">
          <ScoreBlock snapshot={snapshot} size="full" />
        </div>

        {display.strengthPercentile !== null || display.endurancePercentile !== null ? (
          <div className="space-y-4">
            {display.strengthPercentile !== null ? (
              <BalanceBar
                side="strength"
                label="Strength"
                value={display.strengthPercentile}
                lower={tension.trailing === "strength"}
              />
            ) : null}
            {display.endurancePercentile !== null ? (
              <BalanceBar
                side="endurance"
                label="Endurance"
                value={display.endurancePercentile}
                lower={tension.trailing === "endurance"}
              />
            ) : null}
            <p className="text-xs leading-snug text-white/65">
              Percentiles against the Strendex reference dataset.
            </p>
          </div>
        ) : null}
      </div>

      <dl className="mt-6 grid grid-cols-3 gap-x-3 gap-y-4 border-t border-white/[0.08] px-5 py-5 sm:px-6">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0">
            <dt className="truncate type-label text-white/65">{s.label}</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-white">{s.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function IntroScreen({
  snapshot,
  resuming,
  onStart,
  onStartOver,
}: {
  snapshot: ResultSnapshotV1;
  resuming: boolean;
  onStart: () => void;
  onStartOver: (() => void) | null;
}) {
  const { display, inputs } = snapshot;
  const tension = ctaTension({
    strengthPercentile: display.strengthPercentile,
    endurancePercentile: display.endurancePercentile,
    archetype: display.archetype,
    inputs,
  });

  // Phones read top to bottom: what it is → your result → start →
  // your detailed numbers → what you get. Laptops put the full starting point
  // in a sticky right-hand column.
  return (
    <div className="grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:gap-x-16 lg:gap-y-10">
      <header className="lg:col-start-1 lg:row-start-1">
        <Kicker>Performance Blueprint</Kicker>
        <h1 data-screen-heading tabIndex={-1} className={`mt-2 outline-none sm:mt-4 ${DISPLAY_H1}`}>Now let’s build your plan.</h1>
        <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-white/70 sm:mt-5">
          Four quick steps on your training, goals and recovery.
        </p>
        <p className="mt-2 text-sm text-white/65">{BARBELL_LINE}</p>
      </header>

      <CompactSummary snapshot={snapshot} tension={tension} />

      <div className="lg:col-start-1 lg:row-start-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <button type="button" onClick={onStart} className={`${PRIMARY_BUTTON} w-full sm:w-auto sm:min-w-[240px]`}>
            {resuming ? "Continue my Blueprint" : "Start my Blueprint"}
          </button>
          {resuming && onStartOver ? (
            <button
              type="button"
              onClick={onStartOver}
              className={`h-11 rounded-lg px-3 text-xs font-medium text-white/65 underline-offset-4 transition hover:text-white hover:underline ${FOCUS_RING}`}
            >
              Start over
            </button>
          ) : null}
        </div>
        <p className="mt-3 max-w-[46ch] text-xs leading-relaxed text-white/60 lg:text-sm">
          {resuming ? "Your answers are saved." : "Your result is already here."}
        </p>
        <MyBlueprintLink />
      </div>

      <BaselinePanel
        snapshot={snapshot}
        tension={tension}
        className="lg:sticky lg:top-24 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:self-start"
      />

      <div className="lg:col-start-1 lg:row-start-3">
        <Deliverables />
        <p className="mt-5 text-xs leading-relaxed text-white/65">
          Training guidance, not medical advice. Comparisons use the current
          Strendex reference dataset.
        </p>
      </div>
    </div>
  );
}

// ─── Generating ───────────────────────────────────────────────────

const GENERATION_STAGES = [
  "Analyzing your performance balance",
  "Mapping your goals and constraints",
  "Building your Blueprint",
] as const;

export function GeneratingScreen() {
  const [stage, setStage] = useState(0);

  // Truthful staging: the request is genuinely in flight the whole time; these
  // labels advance on a timer but never claim fake percentages.
  useEffect(() => {
    const t1 = setTimeout(() => setStage(1), 2500);
    const t2 = setTimeout(() => setStage(2), 7000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  return (
    <div role="status" className="flex min-h-[50vh] flex-col items-center justify-center text-center">
      <h1 data-screen-heading tabIndex={-1} className={`${KICKER_CLASS} outline-none`}>
        Performance Blueprint
      </h1>
      <div className="mt-6 space-y-2.5">
        {GENERATION_STAGES.map((label, i) => (
          <div
            key={label}
            className={`flex items-center justify-center gap-2.5 text-base transition-colors ${
              i < stage ? "text-white/40" : i === stage ? "text-white" : "text-white/25"
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                i === stage ? "animate-pulse bg-white" : i < stage ? "bg-white/40" : "bg-white/15"
              }`}
            />
            {label}
          </div>
        ))}
      </div>
      <p className="mt-8 max-w-xs text-xs leading-relaxed text-white/65">
        Strendex works out every session from your results, your goals and
        your schedule.
      </p>
    </div>
  );
}
