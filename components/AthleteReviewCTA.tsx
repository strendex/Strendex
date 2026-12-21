"use client";

// Performance Blueprint invitation, shown directly under the Hybrid Score row
// and above the tiles and the breakdown — the score always comes first.
// Saves the result for the Blueprint as soon as it shows, so it carries over
// however the athlete gets to /athlete-review (this card, the header, a later
// visit in the same tab).
//
// No modal, no bottom sheet, nothing that covers or delays the free result.
// The results end with a quieter card (AthleteReviewEndCTA) that does the same
// thing.

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { saveSnapshot } from "@/lib/athleteReview/snapshot";
import { scoreBand, trackAthleteReview } from "@/lib/athleteReview/analytics";
import { ctaTension } from "@/lib/athleteReview/entryCopy";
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

/** Opens the Blueprint straight at question 1 (the intro is skipped). */
export const BLUEPRINT_FROM_SCORE_HREF = "/athlete-review?from=score";

/** The card's element id. */
export const ATHLETE_REVIEW_CTA_ID = "athlete-review-cta";

function snapshotFor(props: AthleteReviewCTAProps): Parameters<typeof saveSnapshot>[0] {
  return {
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
  };
}

/**
 * "Build my Blueprint": save this result for the Blueprint, track the click,
 * open question 1. Shared by this card (placement "inline") and the closing
 * card at the end of the results (placement "end"), so both do the same thing.
 */
export function startBlueprint(
  router: ReturnType<typeof useRouter>,
  props: AthleteReviewCTAProps,
  placement: "inline" | "end",
): void {
  saveSnapshot(snapshotFor(props));
  trackAthleteReview("athlete_review_cta_clicked", {
    variant: ctaTension(props).variant,
    score_band: scoreBand(props.hybridScore),
    archetype: props.archetype,
    placement,
  });
  router.push(BLUEPRINT_FROM_SCORE_HREF);
}

export default function AthleteReviewCTA(props: AthleteReviewCTAProps) {
  const router = useRouter();
  const viewedRef = useRef(false);
  const { variant, summary, copy } = ctaTension(props);

  const snapshot = snapshotFor(props);
  // Re-save only when the result itself changes, never on an ordinary render.
  const snapshotKey = JSON.stringify(snapshot);
  useEffect(() => {
    saveSnapshot(JSON.parse(snapshotKey));
  }, [snapshotKey]);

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

  function handleClick() {
    startBlueprint(router, props, "inline");
  }

  return (
    <section
      id={ATHLETE_REVIEW_CTA_ID}
      aria-labelledby="athlete-review-cta-heading"
      className={`mt-8 rounded-2xl border bg-[#21252D] p-5 sm:p-6 ${
        props.emphasized ? "border-white/35" : "border-white/20"
      }`}
    >
      <div className="type-label text-white/55">
        Performance Blueprint
      </div>

      <h3
        id="athlete-review-cta-heading"
        className="type-h3 mt-3 text-white"
      >
        Your score is the starting point.
      </h3>
      <p className="mt-2 text-base leading-relaxed text-white/80">
        Get an 8-week plan built around your score, your goals and your schedule.
      </p>
      <p className="mt-4 border-t border-white/10 pt-4 text-sm leading-relaxed text-white/65">
        <span className="font-semibold text-white">{summary}</span> {copy}
      </p>

      <button
        type="button"
        onClick={handleClick}
        className="mt-5 inline-flex h-[52px] w-full items-center justify-center rounded-[14px] bg-accent px-5 text-[16px] font-semibold text-[#0E1014] press hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#21252D]"
      >
        Build my Blueprint
      </button>
      <p className="mt-3 text-center text-xs leading-relaxed text-white/60">
        Your numbers carry over.
      </p>
    </section>
  );
}

/**
 * The closing Blueprint offer, at the very end of the results. Same action and
 * destination as the card under the score; quieter, so the page ends calmly.
 */
export function AthleteReviewEndCTA(props: AthleteReviewCTAProps) {
  const router = useRouter();
  return (
    <section
      aria-labelledby="athlete-review-end-heading"
      className="mt-8 rounded-2xl border border-white/10 bg-black/30 p-5 sm:p-6"
      data-testid="athlete-review-end-cta"
    >
      <h3 id="athlete-review-end-heading" className="type-h3 text-white">
        Ready for what’s next?
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-white/60">
        Your 8-week Blueprint starts from this score.
      </p>
      <button
        type="button"
        onClick={() => startBlueprint(router, props, "end")}
        className="mt-5 inline-flex h-[52px] w-full items-center justify-center rounded-[14px] bg-accent px-5 text-[16px] font-semibold text-[#0E1014] press hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E1014]"
      >
        Build my Blueprint
      </button>
    </section>
  );
}
