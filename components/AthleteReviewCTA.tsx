"use client";

// Performance Blueprint invitation, shown directly under the key result tiles
// and above the full breakdown — the free result always comes first.
// Builds the sessionStorage snapshot and routes into /athlete-review.
//
// The only invitation on the results page: no modal, no bottom sheet, nothing
// that covers or delays the free result.

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { saveSnapshot } from "@/lib/athleteReview/snapshot";
import { scoreBand, trackAthleteReview } from "@/lib/athleteReview/analytics";
import { ctaTension } from "@/lib/athleteReview/entryCopy";
import { BLUEPRINT_PRICE_LINE } from "@/lib/athleteReview/pricing";
import type { ResultSnapshotV1 } from "@/lib/athleteReview/types";

export type AthleteReviewCTAProps = {
  hybridScore: number;
  strengthPercentile: number | null;
  endurancePercentile: number | null;
  strengthIndex: number | null;
  enduranceIndex: number | null;
  tier: string;
  archetype: string;
  rank: number | null;
  totalAthletes: number | null;
  betterThanPercent: number | null;
  inputs: ResultSnapshotV1["inputs"];
  /** From the SAVED result: the benchmark it was scored against. */
  benchmark: ResultSnapshotV1["benchmark"];
  emphasized?: boolean;
};

export default function AthleteReviewCTA(props: AthleteReviewCTAProps) {
  const router = useRouter();
  const cardRef = useRef<HTMLElement | null>(null);
  const viewedRef = useRef(false);
  const { variant, headline, copy } = ctaTension(props);

  useEffect(() => {
    if (viewedRef.current) return;
    viewedRef.current = true;
    trackAthleteReview("athlete_review_cta_viewed", {
      variant,
      score_band: scoreBand(props.hybridScore),
      archetype: props.archetype,
      emphasized: Boolean(props.emphasized),
    });
    // fire once per results render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!props.emphasized) return;
    // Let the tool page's own results scroll settle first.
    const t = setTimeout(() => {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      cardRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    }, 1100);
    return () => clearTimeout(t);
  }, [props.emphasized]);

  function handleClick() {
    saveSnapshot({
      inputs: props.inputs,
      benchmark: props.benchmark,
      display: {
        hybridScore: props.hybridScore,
        strengthPercentile: props.strengthPercentile,
        endurancePercentile: props.endurancePercentile,
        strengthIndex: props.strengthIndex,
        enduranceIndex: props.enduranceIndex,
        tier: props.tier,
        archetype: props.archetype,
        rank: props.rank,
        totalAthletes: props.totalAthletes,
        betterThanPercent: props.betterThanPercent,
      },
    });
    trackAthleteReview("athlete_review_cta_clicked", {
      variant,
      score_band: scoreBand(props.hybridScore),
      archetype: props.archetype,
    });
    router.push("/athlete-review");
  }

  return (
    <section
      ref={cardRef}
      aria-labelledby="athlete-review-cta-heading"
      className={`mt-6 rounded-2xl border p-5 sm:p-6 ${
        props.emphasized ? "border-white/25 bg-white/[0.04]" : "border-white/10 bg-white/[0.02]"
      }`}
    >
      <div className="text-[11px] font-medium uppercase tracking-[0.2em] text-white/45">
        Performance Blueprint
      </div>

      <h3
        id="athlete-review-cta-heading"
        className="mt-3 text-[19px] font-semibold leading-snug tracking-[-0.01em] text-white"
      >
        {headline}
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-white/60">{copy}</p>

      <button
        type="button"
        onClick={handleClick}
        className="mt-5 inline-flex h-12 w-full items-center justify-center rounded-xl bg-[#DFFF00] px-5 text-[15px] font-semibold text-[#0E1014] transition hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E1014]"
      >
        Build my Blueprint
      </button>
      <p className="mt-2.5 text-center text-[12px] leading-relaxed text-white/50">
        {BLUEPRINT_PRICE_LINE}
        <br />
        Your score, lifts and run carry over.
      </p>
    </section>
  );
}
