"use client";

// The results, once a score is saved. Everything here describes the SAVED
// result, never what is in the form.
//
// Phones: photo with the score and tier, then one column. Desktop: the photo
// across the whole width with the score bottom left, the percentiles and the
// Blueprint on the right, and the rest in two columns below.

import Link from "next/link";
import type { ReactNode, Ref } from "react";
import AthleteReviewCTA, { AthleteReviewEndCTA, type AthleteReviewCTAProps } from "@/components/AthleteReviewCTA";
import { useMediaQuery } from "@/components/home/motion";
import { ATHLETE_TYPE, tierRow } from "@/lib/tool/athleteType";
import { placementLine } from "@/lib/tool/resultPresentation";
import type { ScoreResultView } from "@/lib/tool/scoreSubmission";
import EmailResults from "../EmailResults";
import ScoreCountUp from "../ScoreCountUp";
import AthleteCard from "./AthleteCard";
import AthleteTypeCard from "./AthleteTypeCard";
import PercentilesCard from "./PercentilesCard";
import SignatureCard, { type Signature } from "./SignatureCard";
import { DESKTOP, Photo } from "./StepPhotos";
import TiersCard from "./TiersCard";

export default function ResultsView({
  result,
  displayName,
  signature,
  emailKey,
  blueprintProps,
  headingRef,
  showRankings,
  notice,
  onEdit,
  onStartAgain,
}: {
  result: ScoreResultView;
  /** As saved with the result. */
  displayName: string;
  signature: Signature;
  /** Null while email is off. */
  emailKey: string | null;
  blueprintProps: AthleteReviewCTAProps | null;
  headingRef: Ref<HTMLHeadingElement>;
  /** Rankings are open: show placement and the links to them. */
  showRankings: boolean;
  /** A short confirmation after saving. */
  notice: ReactNode;
  onEdit: () => void;
  onStartAgain: () => void;
}) {
  const wide = useMediaQuery(DESKTOP);
  // The shared header is clear over the photo and turns solid when this mark,
  // just above the first words that would pass under it, reaches it.
  const headerMark = <span id="hero" aria-hidden="true" className="result-mark" />;
  return (
    <div id="results">
      <div className="result-hero" data-screen-top>
        <div aria-hidden="true" className="result-photo">
          <Photo name="results" priority="high" />
        </div>

        <div className="result-top">
          {wide ? null : headerMark}
          <h2 ref={headingRef} tabIndex={-1}>
            <span className="result-label block">Hybrid Score</span>
            <span
              className="result-score type-score block"
              style={{ "--digits": Math.max(2, String(result.hybridScore).length) } as React.CSSProperties}
            >
              <ScoreCountUp value={result.hybridScore} />
            </span>
          </h2>
          <div className="result-tier">
            <p className="tool-title">{tierRow(result.tier).name}</p>
            {wide ? <p className="mt-1.5 text-[17px] text-lead">{ATHLETE_TYPE[result.archetype].name}</p> : null}
          </div>
        </div>

        <div className="result-cards">
          {wide ? headerMark : null}
          <PercentilesCard result={result} ticks={wide ? 72 : 60}>
            {showRankings ? (
              <div className="mt-4 text-[15px] text-subtle" data-testid="leaderboard-placement">
                <p>{placementLine(result).text}</p>
                {notice}
                <Link href="/rankings" className="tool-link mt-2 inline-block text-ink">
                  View rankings
                </Link>
              </div>
            ) : null}
          </PercentilesCard>
          {blueprintProps ? <AthleteReviewCTA {...blueprintProps} /> : null}
        </div>
      </div>

      <div className="result-rest result-cards">
        <AthleteTypeCard archetype={result.archetype} open={wide} />
        <SignatureCard signature={signature} wide={wide} />
        <AthleteCard
          data={{
            name: displayName,
            hybridScore: result.hybridScore,
            strengthPercentile: result.strengthPercentile,
            endurancePercentile: result.endurancePercentile,
          }}
          wide={wide}
        />
        <TiersCard tier={result.tier} open={wide}>
          {showRankings ? (
            <Link href="/rankings" className="tool-link mt-3 inline-block">
              Open rankings
            </Link>
          ) : null}
        </TiersCard>
        {emailKey ? <EmailResults key={result.resultId} resultId={result.resultId} emailKey={emailKey} /> : null}
        {/* The page ends with the Blueprint, after everything else. */}
        {blueprintProps ? <AthleteReviewEndCTA {...blueprintProps} /> : null}
        <div className="result-end">
          <button type="button" onClick={onStartAgain} className="tool-btn tool-btn-quiet">
            Start again
          </button>
          <button type="button" onClick={onEdit} className="tool-link tool-tap">
            Edit my numbers
          </button>
        </div>
      </div>
    </div>
  );
}
