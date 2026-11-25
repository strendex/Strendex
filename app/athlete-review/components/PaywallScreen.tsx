"use client";

// The paywall: the only screen that shows the Blueprint's price, reached after
// a completed questionnaire (lib/athleteReview/flow.ts allowedView).
//
// Checkout is not connected. The payment action is a disabled button with no
// handler, and the screen says so; nothing here calls an API.

import { useEffect, useRef } from "react";
import { BLUEPRINT_DELIVERABLES } from "@/lib/athleteReview/entryCopy";
import { BLUEPRINT_PRICE, BLUEPRINT_PRICE_TERMS } from "@/lib/athleteReview/pricing";
import { GOAL_OPTIONS } from "@/lib/athleteReview/questions";
import type { AssessmentAnswers, ResultSnapshotV1 } from "@/lib/athleteReview/types";
import { KICKER_CLASS, Kicker, SECONDARY_BUTTON } from "./primitives";

export default function PaywallScreen({
  snapshot,
  answers,
  onBack,
}: {
  snapshot: ResultSnapshotV1;
  answers: Partial<AssessmentAnswers>;
  onBack: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const goal = GOAL_OPTIONS.find((o) => o.value === answers.primaryGoal)?.label;
  const days = answers.daysAvailable;
  const builtFrom = [
    { label: "Hybrid Score", value: String(snapshot.display.hybridScore) },
    ...(goal ? [{ label: "Goal", value: goal }] : []),
    ...(days ? [{ label: "Training", value: `${days} day${days === 1 ? "" : "s"} a week` }] : []),
  ];

  return (
    <div>
      <Kicker>Performance Blueprint</Kicker>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="mt-3 text-balance font-display text-[clamp(34px,9vw,52px)] uppercase leading-[0.95] tracking-[0.005em] text-white outline-none"
      >
        Unlock your Performance Blueprint.
      </h1>
      <p className="mt-4 text-[15px] leading-relaxed text-white/70 sm:text-[16px]">
        A personalized eight-week training plan, built from your results,
        training background and goals.
      </p>

      <section aria-labelledby="paywall-contents" className="mt-6">
        <h2 id="paywall-contents" className={KICKER_CLASS}>
          What’s included
        </h2>
        <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {BLUEPRINT_DELIVERABLES.map((row) => (
            <li key={row.title} className="flex items-center gap-2.5 text-[14px] text-white/85">
              <svg
                aria-hidden="true"
                viewBox="0 0 12 12"
                className="h-3 w-3 shrink-0 text-white/55"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <path d="M2.5 6.2 5 8.6l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {row.title}
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-label="Price"
        className="mt-8 rounded-2xl border border-white/15 bg-[#16191F] p-5 sm:p-6"
      >
        <p className="text-[32px] font-semibold leading-none tracking-tight tabular-nums text-white">
          {BLUEPRINT_PRICE}
        </p>
        <p className="mt-2 text-balance text-[14px] text-white/65">{BLUEPRINT_PRICE_TERMS}</p>

        <button
          type="button"
          disabled
          aria-describedby="checkout-status"
          className="mt-5 inline-flex h-12 w-full cursor-not-allowed items-center justify-center rounded-xl border border-dashed border-white/20 px-6 text-[15px] font-semibold text-white/50"
        >
          Payment not available yet
        </button>
        <p id="checkout-status" className="mt-3 text-[13px] leading-relaxed text-white/65">
          Checkout isn’t open, so you can’t buy a Blueprint today and nothing has
          been charged. Your answers stay saved in this browser tab.
        </p>

        <h2 className={`mt-5 border-t border-white/[0.08] pt-4 ${KICKER_CLASS}`}>Built from</h2>
        <dl className="mt-3 space-y-2 text-[13px]">
          {builtFrom.map((r) => (
            <div key={r.label} className="flex justify-between gap-4">
              <dt className="text-white/50">{r.label}</dt>
              <dd className="min-w-0 text-right text-white/85">{r.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <button type="button" onClick={onBack} className={`${SECONDARY_BUTTON} mt-4 w-full`}>
        Back to my answers
      </button>

      <p className="mt-5 text-xs leading-relaxed text-white/45">
        Scores are calculated by Strendex. The plan is written by AI from your
        results and answers. Training guidance, not medical advice.
      </p>
    </div>
  );
}
