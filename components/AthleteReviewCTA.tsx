"use client";

// Performance Blueprint invitation, shown directly under the score and the two
// percentiles — the score always comes first. Styled by app/tool/tool.css.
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
  const { variant, summary } = ctaTension(props);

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
      className={`rcard ${props.emphasized ? "ring-1 ring-white/35" : ""}`}
    >
      <h3 id="athlete-review-cta-heading" className="tool-title mb-2">
        Your score is the starting point.
      </h3>
      <p className="rcard-text mb-4">
        <span className="font-semibold text-ink">{summary}</span>{" "}
        Get an 8-week plan built around your score, your goals and your schedule.
      </p>
      <button type="button" onClick={handleClick} className="tool-btn tool-btn-main w-full">
        Build my Blueprint
      </button>
      <p className="mt-2.5 text-center text-sm text-subtle">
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
      className="rcard rcard-wide lg:flex lg:items-center lg:justify-between lg:gap-8"
      data-testid="athlete-review-end-cta"
    >
      <div className="mb-4 lg:mb-0">
        <h3 id="athlete-review-end-heading" className="tool-title rcard-close mb-2 lg:mb-1.5">
          Ready for what’s next?
        </h3>
        <p className="rcard-text">
          Your 8-week Blueprint starts from this score.
        </p>
      </div>
      <button
        type="button"
        onClick={() => startBlueprint(router, props, "end")}
        className="tool-btn tool-btn-main w-full lg:w-auto lg:flex-none"
      >
        Build my Blueprint
      </button>
    </section>
  );
}
