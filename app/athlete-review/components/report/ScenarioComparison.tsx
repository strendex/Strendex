"use client";

// Section C — What-if scenarios. Every number is the scenario engine's
// (lib/athleteReview/scenarios.ts); this only lays them out on one shared axis.

import { useEffect } from "react";
import { trackAthleteReview } from "@/lib/athleteReview/analytics";
import {
  SCENARIO_LABEL,
  SCENARIO_ORDER,
  focusTag,
  formatGain,
  scoreScale,
  toPercent,
} from "@/lib/athleteReview/reportFormat";
import { describeTargets, unavailableScenarioCopy } from "@/lib/athleteReview/targets";
import type { AthleteReviewResponse, Scenario } from "@/lib/athleteReview/types";
import { ReportSection, SURFACE, Tag } from "./shared";

/** One analytics event per scenario shown. */
function useScenarioViewed(scenario: Pick<Scenario, "id" | "available" | "isPrimary">) {
  useEffect(() => {
    trackAthleteReview("athlete_review_scenario_viewed", {
      scenario_id: scenario.id,
      available: scenario.available,
      is_primary: scenario.isPrimary,
    });
    // fire once per scenario
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Current and modelled score on the shared axis. Text carries the values; the track is visual only. */
function ScoreTrack({ current, modelled, scale }: { current: number; modelled: number; scale: { min: number; max: number } }) {
  const a = toPercent(Math.min(current, modelled), scale);
  const b = toPercent(Math.max(current, modelled), scale);
  return (
    <div className="relative mt-3 h-6" aria-hidden="true">
      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-white/15" />
      <div
        data-print-bar
        className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-white/70"
        style={{ left: `${a}%`, width: `${Math.max(b - a, 0.8)}%` }}
      />
      <div
        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/60 bg-[#16191F]"
        style={{ left: `${toPercent(current, scale)}%` }}
      />
      <div
        data-print-bar
        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
        style={{ left: `${toPercent(modelled, scale)}%` }}
      />
    </div>
  );
}

function ScenarioRow({
  scenario,
  result,
  scale,
}: {
  scenario: Scenario;
  result: AthleteReviewResponse;
  scale: { min: number; max: number };
}) {
  useScenarioViewed(scenario);
  const { diagnosis } = result;
  const targets = diagnosis.scenarioTargets[scenario.id];
  const recommended = diagnosis.bestFit?.id === scenario.id;
  const largest = diagnosis.largestModelled === scenario.id;

  if (!scenario.available || !scenario.projected || !targets) {
    return (
      <li className="px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[15px] font-semibold text-white/50">{SCENARIO_LABEL[scenario.id]}</h3>
          <Tag>Not available</Tag>
        </div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-white/45">
          {unavailableScenarioCopy(scenario, diagnosis.benchmark.run?.distance ?? null)}
        </p>
      </li>
    );
  }

  const { projected } = scenario;
  return (
    <li className={`px-5 py-5 sm:px-6 ${recommended ? "bg-white/[0.035]" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-semibold text-white">{SCENARIO_LABEL[scenario.id]}</h3>
        {recommended && diagnosis.bestFit ? <Tag strong>{focusTag(diagnosis.bestFit.selectedFor)}</Tag> : null}
        {largest ? <Tag>Largest modelled change</Tag> : null}
      </div>

      <p className="mt-2 text-[12px] uppercase tracking-[0.12em] text-white/40">Assumes</p>
      <ul className="mt-1 space-y-0.5">
        {describeTargets(targets).map((line) => (
          <li key={line} className="text-[14px] tabular-nums leading-snug text-white/80">
            {line}
          </li>
        ))}
      </ul>

      <ScoreTrack current={result.computed.hq} modelled={projected.hq} scale={scale} />
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <span className="text-[13px] text-white/50">Hybrid Score {result.computed.hq}</span>
        <span aria-hidden="true" className="text-white/35">→</span>
        <span className="sr-only">to</span>
        <span className="text-[17px] font-semibold text-white">{projected.hq}</span>
        <span className="text-[13px] font-semibold text-white/75">{formatGain(projected.hqDelta)}</span>
        <span className="text-[12px] text-white/45">· {projected.tier}</span>
      </p>
    </li>
  );
}

export default function ScenarioComparison({ result }: { result: AthleteReviewResponse }) {
  const { scenarios, diagnosis, computed } = result;
  const ordered = SCENARIO_ORDER.map((id) => scenarios.find((s) => s.id === id)).filter(
    (s): s is Scenario => s !== undefined,
  );
  const modelled = ordered.filter((s) => s.available && s.projected).map((s) => s.projected!.hq);
  const scale = scoreScale([computed.hq, ...modelled]);
  const largestDiffers =
    diagnosis.largestModelled !== null && diagnosis.bestFit !== null && diagnosis.largestModelled !== diagnosis.bestFit.id;

  return (
    <ReportSection
      id="scenarios-heading"
      index={3}
      kicker="What-if scenarios"
      title="Three ways your score could move"
      intro={
        <>
          Each scenario changes your own numbers by a set amount and re-scores you with the same Strendex engine.
          These are <strong className="font-semibold text-white/75">hypothetical calculations, not predictions</strong>,
          and they assume different changes — so they don’t take equal training effort.
        </>
      }
    >
      <ul className={`${SURFACE} divide-y divide-white/[0.08] overflow-hidden`}>
        {ordered.map((s) => (
          <ScenarioRow key={s.id} scenario={s} result={result} scale={scale} />
        ))}
      </ul>
      {largestDiffers ? (
        <p className="mt-3 text-[13px] leading-relaxed text-white/60">
          The {SCENARIO_LABEL[diagnosis.largestModelled!].toLowerCase()} shows the largest modelled change, but it
          assumes a different improvement. Your focus follows your goal and profile, not the largest number.
        </p>
      ) : null}
      <p className="mt-3 text-[11px] leading-relaxed text-white/40">
        Calculated by Strendex scoring, not AI. Nothing here is submitted to the leaderboard.
      </p>
    </ReportSection>
  );
}
