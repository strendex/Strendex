// Group 3 — the Athlete Review report leads with a deterministic diagnosis.
// Diagnosis logic is tested directly; the report is rendered to markup and the
// diagnosis block is checked to depend on deterministic data only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import ReportView from "../app/athlete-review/components/ReportView";
import { diagnose, nextTierFor } from "../lib/athleteReview/diagnosis";
import { buildAthleteReviewInput } from "../lib/athleteReview/prompt";
import { CANONICAL_DISCLAIMER, REPORT_JSON_SCHEMA, REPORT_PROMPT_VERSION } from "../lib/athleteReview/reportSchema";
import { computeScenarios } from "../lib/athleteReview/scenarios";
import { scenarioTargets, type AthleteBenchmark } from "../lib/athleteReview/targets";
import type {
  AssessmentAnswers,
  AthleteReviewReport,
  AthleteReviewResponse,
  GoalOption,
  Scenario,
} from "../lib/athleteReview/types";
import { computeScore, getArchetype, type ScoringInput } from "../lib/scoring";
import { FIXTURE_ANSWERS, FIXTURE_REPORT } from "./fixtures/blueprint";
import { planLimits } from "../lib/athleteReview/planLimits";

// A reference population of 0..99, so a percentile reads close to the index.
const DATASET = {
  strengthScores: Array.from({ length: 100 }, (_, i) => i),
  enduranceScores: Array.from({ length: 100 }, (_, i) => i),
};

const STRENGTH_HEAVY: ScoringInput = { bodyweightKg: 82, benchKg: 140, squatKg: 200, deadliftKg: 240, enduranceSeconds: 9000 };
const ENDURANCE_HEAVY: ScoringInput = { bodyweightKg: 70, benchKg: 60, squatKg: 80, deadliftKg: 100, enduranceSeconds: 5000 };

/** The athlete's own benchmark; by default the run was entered as a half, so canonical = entered. */
function athleteFor(input: ScoringInput, unitSystem: "kg" | "lb" = "kg"): AthleteBenchmark {
  return {
    unitSystem,
    benchKg: input.benchKg,
    squatKg: input.squatKg,
    deadliftKg: input.deadliftKg,
    run: input.enduranceSeconds === null ? null : { distance: "half", seconds: input.enduranceSeconds },
  };
}

const NO_BENCHMARK: AthleteBenchmark = { unitSystem: "kg", benchKg: null, squatKg: null, deadliftKg: null, run: null };

function review(input: ScoringInput, primaryGoal: GoalOption = "raise_score", athlete = athleteFor(input)) {
  const computed = computeScore(input, DATASET);
  const scenarios = computeScenarios({ input, dataset: DATASET, current: computed, primaryGoal });
  return { computed, scenarios, diagnosis: diagnose(computed, scenarios, athlete) };
}

/** A scored athlete with chosen percentiles, for cases the dataset can't reach exactly. */
function stated(sp: number, ep: number, hq: number, archetype: string) {
  return { hq, archetype, strengthPercentile: sp, endurancePercentile: ep };
}

// Hand-written example content in the current report shape (tests/fixtures/blueprint.ts).
const REPORT: AthleteReviewReport = FIXTURE_REPORT;

function response(r: ReturnType<typeof review>, report: AthleteReviewReport = REPORT): AthleteReviewResponse {
  return {
    report,
    scenarios: r.scenarios,
    computed: {
      hq: r.computed.hq,
      tier: r.computed.tier,
      archetype: r.computed.archetype,
      strengthIndex: r.computed.strengthIndex,
      enduranceIndex: r.computed.enduranceIndex,
      strengthPercentile: r.computed.strengthPercentile,
      endurancePercentile: r.computed.endurancePercentile,
    },
    diagnosis: r.diagnosis,
    meta: { model: "test", promptVersion: REPORT_PROMPT_VERSION, datasetVersionId: "x", scoreVersion: "y" },
  };
}

const render = (res: AthleteReviewResponse) =>
  renderToStaticMarkup(createElement(ReportView, { result: res, onRetake: () => {} }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** The deterministic block at the top of the report, up to the model's interpretation. */
function diagnosisBlock(html: string): string {
  const start = html.indexOf('data-section="diagnosis"');
  const end = html.indexOf('data-ai="interpretation"');
  assert.ok(start >= 0 && end > start, "diagnosis block present before the written analysis");
  return html.slice(start, end);
}

describe("diagnosis: which side is lower", () => {
  it("A. strength-leading athlete", () => {
    const { computed, diagnosis } = review(STRENGTH_HEAVY);
    assert.ok(computed.strengthPercentile > computed.endurancePercentile, "fixture leans to strength");
    assert.equal(diagnosis.leadingSide, "strength");
    assert.equal(diagnosis.trailingSide, "endurance");
    assert.equal(
      diagnosis.percentileGap,
      Number(Math.abs(computed.strengthPercentile - computed.endurancePercentile).toFixed(1)),
    );
  });

  it("B. endurance-leading athlete", () => {
    const { computed, diagnosis } = review(ENDURANCE_HEAVY);
    assert.ok(computed.endurancePercentile > computed.strengthPercentile, "fixture leans to endurance");
    assert.equal(diagnosis.leadingSide, "endurance");
    assert.equal(diagnosis.trailingSide, "strength");
    assert.equal(
      diagnosis.percentileGap,
      Number(Math.abs(computed.strengthPercentile - computed.endurancePercentile).toFixed(1)),
    );
  });

  it("C. balanced athlete follows the engine's athlete type", () => {
    const d = diagnose(stated(61.2, 57.0, 59, "BALANCED HYBRID"), [], NO_BENCHMARK);
    assert.equal(d.leadingSide, "balanced");
    assert.equal(d.trailingSide, null);
    assert.equal(d.percentileGap, 4.2);

    // A leaning athlete is never called balanced beside their athlete type.
    const leaning = diagnose(stated(70, 58, 64, "STRENGTH-LEANING HYBRID"), [], NO_BENCHMARK);
    assert.equal(leaning.leadingSide, "strength");
    assert.equal(leaning.percentileGap, 12);

    // POWER HYBRID is a level type: two close sides are still closely matched.
    const power = diagnose(stated(90, 88, 89, "POWER HYBRID"), [], NO_BENCHMARK);
    assert.equal(power.leadingSide, "balanced");
    assert.equal(power.trailingSide, null);
    // …but a real gap at that level is still named.
    assert.equal(diagnose(stated(95, 76, 86, "POWER HYBRID"), [], NO_BENCHMARK).trailingSide, "endurance");
  });

  it("C. 'balanced' agrees with the engine's lean rule everywhere it applies", () => {
    for (let sp = 10; sp <= 74; sp += 0.5) {
      for (let ep = 10; ep <= 74; ep += 0.5) {
        const archetype = getArchetype(sp, ep);
        const d = diagnose(stated(sp, ep, 50, archetype), [], NO_BENCHMARK);
        assert.equal(d.leadingSide === "balanced", archetype === "BALANCED HYBRID", `${sp}/${ep}`);
      }
    }
  });
});

describe("diagnosis: best-fit scenario", () => {
  it("D. is the scenario computeScenarios marked primary, numbers unchanged", () => {
    for (const [input, goal] of [
      [STRENGTH_HEAVY, "raise_score"],
      [ENDURANCE_HEAVY, "raise_score"],
      [STRENGTH_HEAVY, "strength"],
      [ENDURANCE_HEAVY, "endurance"],
    ] as const) {
      const { computed, scenarios, diagnosis } = review(input, goal);
      const primary = scenarios.find((s) => s.isPrimary)!;
      assert.ok(primary.projected, "fixture has a projectable primary");
      assert.deepEqual(diagnosis.bestFit, {
        id: primary.id,
        title: primary.title,
        description: primary.description,
        horizonWeeks: primary.horizonWeeks,
        currentHybridScore: computed.hq,
        projectedHybridScore: primary.projected.hq,
        projectedGain: primary.projected.hqDelta,
        projectedTier: primary.projected.tier,
        reachesHigherTier: diagnosis.bestFit!.reachesHigherTier,
        targets: scenarioTargets(primary, athleteFor(input)),
        selectedFor: primary.selectedFor,
      });
    }
  });

  it("G. makes no projected claim when no primary scenario can be projected", () => {
    const unavailable: Scenario = {
      id: "endurance_push", title: "8-week endurance push", description: "Add an endurance time to unlock this scenario.",
      horizonWeeks: 8, available: false, projected: null, isPrimary: true,
      changes: { enduranceSecondsDelta: null, benchPct: 0, squatPct: 0, deadliftPct: 0 },
    };
    assert.equal(diagnose(stated(60, 50, 55, "STRENGTH-LEANING HYBRID"), [unavailable], NO_BENCHMARK).bestFit, null);
    assert.equal(diagnose(stated(60, 50, 55, "STRENGTH-LEANING HYBRID"), [], NO_BENCHMARK).bestFit, null);

    const r = review(STRENGTH_HEAVY);
    const html = render(response({ ...r, diagnosis: { ...r.diagnosis, bestFit: null } }));
    const top = text(diagnosisBlock(html));
    assert.match(top, /couldn’t model a score change from your numbers/);
    assert.doesNotMatch(top, /→|pts\b|Modelled Hybrid Score/);
    assert.doesNotMatch(text(html), /Matches your goal|Based on your profile/);
  });
});

describe("diagnosis: next tier", () => {
  it("E. each tier points at the next one", () => {
    assert.deepEqual(nextTierFor(20), { tier: "INTERMEDIATE", threshold: 40, pointsAway: 20 });
    assert.deepEqual(nextTierFor(50), { tier: "ADVANCED", threshold: 60, pointsAway: 10 });
    assert.deepEqual(nextTierFor(70), { tier: "ELITE", threshold: 75, pointsAway: 5 });
    assert.deepEqual(nextTierFor(86), { tier: "WORLD CLASS", threshold: 90, pointsAway: 4 });
    assert.equal(nextTierFor(95), null);
  });

  it("F. boundary scores", () => {
    assert.deepEqual(nextTierFor(0), { tier: "INTERMEDIATE", threshold: 40, pointsAway: 40 });
    assert.deepEqual(nextTierFor(39), { tier: "INTERMEDIATE", threshold: 40, pointsAway: 1 });
    assert.deepEqual(nextTierFor(40), { tier: "ADVANCED", threshold: 60, pointsAway: 20 });
    assert.deepEqual(nextTierFor(59), { tier: "ADVANCED", threshold: 60, pointsAway: 1 });
    assert.deepEqual(nextTierFor(60), { tier: "ELITE", threshold: 75, pointsAway: 15 });
    assert.deepEqual(nextTierFor(74), { tier: "ELITE", threshold: 75, pointsAway: 1 });
    assert.deepEqual(nextTierFor(75), { tier: "WORLD CLASS", threshold: 90, pointsAway: 15 });
    assert.deepEqual(nextTierFor(89), { tier: "WORLD CLASS", threshold: 90, pointsAway: 1 });
    assert.equal(nextTierFor(90), null);
    assert.equal(nextTierFor(100), null);
  });

  it("WORLD CLASS shows 'Top tier reached' and no target above it", () => {
    const d = diagnose(stated(95, 92, 94, "POWER HYBRID"), [], NO_BENCHMARK);
    assert.equal(d.tier, "WORLD CLASS");
    assert.equal(d.topTierReached, true);
    assert.equal(d.nextTier, null);

    const r = review(STRENGTH_HEAVY);
    const html = render(response({ ...r, diagnosis: { ...d, bestFit: null } }));
    const top = text(diagnosisBlock(html));
    assert.match(top, /Top tier reached/);
    assert.match(top, /WORLD CLASS is the highest Strendex tier/);
    assert.doesNotMatch(top, /starts at|points? away/);
  });

  it("flags a best-fit scenario that crosses into a higher tier", () => {
    const crossing: Scenario = {
      id: "endurance_push", title: "8-week endurance push", description: "Bring it down.",
      horizonWeeks: 8, available: true, isPrimary: true,
      changes: { enduranceSecondsDelta: -120, benchPct: 0, squatPct: 0, deadliftPct: 0 },
      projected: {
        hq: 76, tier: "ELITE", strengthPercentile: 80, endurancePercentile: 72, hqDelta: 3,
        inputs: { benchKg: null, squatKg: null, deadliftKg: null, enduranceSeconds: null },
      },
    };
    const d = diagnose(stated(80, 66, 73, "STRENGTH-LEANING HYBRID"), [crossing], NO_BENCHMARK);
    assert.equal(d.bestFit?.reachesHigherTier, true);
    assert.deepEqual(d.nextTier, { tier: "ELITE", threshold: 75, pointsAway: 2 });
  });
});

describe("report renderer", () => {
  it("H. leads with Strendex's numbers, then the model's interpretation, then the plan", () => {
    const html = render(response(review(STRENGTH_HEAVY)));
    const page = text(html);
    // Nothing the model wrote appears before the deterministic block ends.
    const beforeAnalysis = text(html.slice(0, html.indexOf('data-ai="interpretation"')));
    assert.ok(!beforeAnalysis.includes(REPORT.headline), "AI headline is below the diagnosis");
    assert.match(html, /<h1[^>]*>Your Performance Blueprint<\/h1>/);
    const order = [
      "Your Performance Blueprint",
      "01 · Your performance",
      "Hybrid Score",
      "Focus for this block",
      REPORT.headline,
      "What’s limiting your score",
      "Three ways your score could move",
      REPORT.trainingDirection.emphasis,
      "Your training week",
      "How the 8 weeks progress",
      "Recovery guardrails",
      "How you’ll know it worked",
      "Print or save as PDF",
    ].map((m) => page.indexOf(m));
    assert.ok(order.every((i) => i >= 0), `every section present: ${JSON.stringify(order)}`);
    assert.deepEqual([...order].sort((a, b) => a - b), order);
  });

  it("H. shows the diagnosis numbers exactly as the server computed them", () => {
    const r = review(STRENGTH_HEAVY);
    const d = r.diagnosis;
    const top = text(diagnosisBlock(render(response(r))));
    assert.ok(top.includes(`${d.strengthPercentile.toFixed(1)}%`));
    assert.ok(top.includes(`${d.endurancePercentile.toFixed(1)}%`));
    assert.ok(top.includes(`Your endurance trails your strength by ${d.percentileGap} percentile points.`));
    assert.ok(top.includes(`${d.bestFit!.currentHybridScore} → to ${d.bestFit!.projectedHybridScore} +${d.bestFit!.projectedGain} pts`));
    assert.match(top, /What-if Hybrid Score/);
    if (d.nextTier) assert.ok(top.includes(`Next tier: ${d.nextTier.tier} from ${d.nextTier.threshold}`));
  });

  it("H. the diagnosis block does not change with the AI text, only with the diagnosis", () => {
    const r = review(STRENGTH_HEAVY);
    const decoy: AthleteReviewReport = {
      ...REPORT,
      headline: "You will reach 99 and gain +40 pts in 2 weeks.",
      insight: "Your score will be 97.",
      trainingDirection: { ...REPORT.trainingDirection, emphasis: "+25 pts guaranteed" },
    };
    const a = diagnosisBlock(render(response(r)));
    const b = diagnosisBlock(render(response(r, decoy)));
    assert.equal(a, b);
    assert.doesNotMatch(text(b), /\b99\b|\b97\b|\+40|\+25/);

    const moved = { ...r.diagnosis, bestFit: { ...r.diagnosis.bestFit!, projectedHybridScore: 77, projectedGain: 13 } };
    assert.match(text(diagnosisBlock(render(response({ ...r, diagnosis: moved })))), /77 \+13 pts/);
  });

  it("explains why the recommended scenario was chosen", () => {
    const top = (goal: GoalOption, input = STRENGTH_HEAVY) => text(diagnosisBlock(render(response(review(input, goal)))));
    assert.match(top("strength"), /Matches your goal: your main goal is strength-focused\./);
    assert.match(top("endurance"), /Matches your goal: your main goal is endurance-focused\./);
    // A scoring rule, not a training-safety assessment: never "recommended for you".
    assert.doesNotMatch(text(render(response(review(STRENGTH_HEAVY, "strength")))), /Recommended for you|Recommended because/);
    const r = review(STRENGTH_HEAVY);
    if (r.diagnosis.bestFit!.selectedFor === "lower_side") {
      assert.match(top("raise_score"), /trails your strength by 15 or more percentile points/);
    }
  });

  it("uses athlete-facing section names and never shows raw indices", () => {
    const page = text(render(response(review(STRENGTH_HEAVY))));
    for (const label of ["What’s limiting your score", "What’s already working", "Prioritise", "Maintain", "Reduce", "Your training week", "Arranging your week.", "Compare fairly", "Then decide your next block:"]) {
      assert.ok(page.includes(label), label);
    }
    assert.doesNotMatch(page, /\bindex\b|LIMITERS|HIGHEST-LEVERAGE|Locked/i);
    assert.doesNotMatch(page, /one change most likely to raise|biggest opportunity/i);
  });

  it("links the disclaimer to the methodology and offers print, score and retake", () => {
    const html = render(response(review(STRENGTH_HEAVY)));
    assert.match(html, /href="\/methodology"[^>]*>Read the methodology/);
    assert.match(text(html), /Print or save as PDF/);
    assert.match(text(html), /Back to my Hybrid Score/);
    assert.match(text(html), /Retake assessment/);
    assert.match(text(html), /opens only in this browser\. Clearing your browser data, or 400 days without opening it, removes access\./);
  });

  it("is print-ready: the report is marked, actions are hidden, bars keep their fill", () => {
    const html = render(response(review(STRENGTH_HEAVY)));
    assert.match(html, /class="blueprint-report/);
    assert.match(html, /data-print-hide/);
    assert.ok((html.match(/data-print-bar/g) ?? []).length >= 4, "bars and tracks are marked for print");
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
    const print = css.slice(css.indexOf("@media print"));
    assert.match(print, /body:has\(\.blueprint-report\)/);
    // The layout's fixed dark backdrop must not print under the report.
    assert.match(print, /body:has\(\.blueprint-report\) > \.fixed,/);
    assert.match(print, /\[data-print-hide\][\s\S]*display: none !important/);
    assert.match(print, /\[data-print-bar\][\s\S]*print-color-adjust: exact/);
  });
});

describe("prompt", () => {
  const r = review(STRENGTH_HEAVY);
  const answers: AssessmentAnswers = {
    ...FIXTURE_ANSWERS,
    primaryGoal: "raise_score", strengthSessions: 6, enduranceSessions: 3, daysAvailable: 6, mainConstraint: "time",
  };
  const { system, user } = buildAthleteReviewInput({
    computed: r.computed,
    benchmark: STRENGTH_HEAVY,
    scenarios: r.scenarios,
    diagnosis: r.diagnosis,
    answers,
    unitSystem: "kg",
  });
  const data = JSON.parse(user.replace(/^DATA:\n/, ""));

  it("I. separates performance facts the model may never invent from coaching recommendations", () => {
    assert.match(system, /PERFORMANCE FACTS — never invent or recompute:/);
    assert.match(system, /Hybrid Score, score gains, percentiles, tiers, distances to a tier, run or lift performance targets, scenario horizons, and performance ratios presented as facts\. These come only from DATA\./);
    assert.match(system, /COACHING RECOMMENDATIONS — allowed, with judgement:/);
    assert.match(system, /These are recommendations, not predicted outcomes\./);
  });

  it("I. makes the deterministic best-fit scenario authoritative", () => {
    assert.match(system, /DATA\.diagnosis\.bestFit is the scenario Strendex chose for this athlete's goal and profile\. Do not choose or recommend a different one\./);
    assert.match(system, /"Hold" in a scenario means hold PERFORMANCE/);
    assert.match(system, /never say a point on the lower side is worth more/);
    assert.match(system, /If topTierReached is true, set no tier target above it/);
    assert.equal(data.diagnosis.bestFit.projectedHybridScore, r.diagnosis.bestFit!.projectedHybridScore);
    assert.deepEqual(data.diagnosis.nextTier, r.diagnosis.nextTier);
  });

  it("requires synthesis, not restatement", () => {
    assert.match(system, /links at least two pieces of athlete context .* and explains the decision they imply, once\./);
    assert.match(system, /Do not restate a number merely to prove you saw it/);
    assert.match(system, /reduce: what to deliberately stop chasing this block/);
    assert.match(system, /EACH SECTION HAS ONE JOB — say each thing once, where it belongs:/);
    assert.match(system, /Fewer, better items\./);
  });

  it("favours reallocation over added workload when time or recovery is the constraint", () => {
    assert.match(system, /If the main constraint is time or recovery, or the athlete already does as many sessions as days available .* do not add total workload: change what the sessions they already do contain\./);
    assert.deepEqual(data.trainingLoad, {
      strengthSessionsPerWeek: 6,
      enduranceSessionsPerWeek: 3,
      totalSessionsPerWeek: 9,
      daysAvailable: 6,
      sessionsAtOrAboveDays: true,
    });
  });

  it("asks for one session per training day within the athlete's limits, never a rest day", () => {
    assert.match(system, /one entry per TRAINING day of a typical week, at most DATA\.planLimits\.maxSessions, in a sensible order but not tied to particular days\. Never include a rest day/);
    assert.deepEqual(data.planLimits, planLimits(answers));
    assert.equal(data.blockWeeks, 8);
  });

  it("forbids invented loads, paces and heart-rate numbers, and sudden running increases", () => {
    assert.match(system, /never prescribe a load in kg or lb or as a percentage of a max/);
    assert.match(system, /Never give a pace per km or mile, or a heart-rate number or range/);
    assert.match(system, /never name an equipment weight either/);
    assert.match(system, /if you say "zone 2", describe it as easy, conversational effort, never as a heart-rate figure/);
    assert.match(system, /may not be one-repetition maximums/);
    assert.match(system, /A faster modelled run time is never a reason to add sudden mileage/);
    assert.match(system, /gets simpler sessions and no intervals/);
  });

  it("never treats the scenarios as equal effort or the largest gain as best", () => {
    assert.match(system, /The scenarios assume DIFFERENT changes/);
    assert.match(system, /never call the largest modelled gain the easiest or the best option/);
    assert.ok(Array.isArray(data.scoreScenarios[0].assumes));
    assert.equal("largestModelledScenario" in data.diagnosis, true);
    assert.equal(data.diagnosis.bestFit.selectedFor, r.diagnosis.bestFit!.selectedFor);
  });

  it("retests what Strendex measures, never a score: the model does not name the measures", () => {
    assert.equal("metrics" in REPORT_JSON_SCHEMA.properties.retest.properties, false);
    assert.match(system, /Strendex shows DATA\.retestPlan\.measures by name above your protocol — you do not name the measures/);
    assert.match(system, /Retest results show whether training is working; they never change the Hybrid Score/);
  });

  it("carries no internal endurance or index values", () => {
    assert.doesNotMatch(user, /HalfMarathonEquivalent|canonical|enduranceIndex|strengthIndex|enduranceSeconds/i);
    assert.match(system, /Never mention a "half-marathon equivalent", a canonical time, or an endurance index/);
    assert.equal("description" in data.diagnosis.bestFit, false);
    for (const s of data.scoreScenarios) assert.equal("change" in s, false);
  });

  it("describes the reference baseline accurately", () => {
    assert.doesNotMatch(system, /simulated early-access/);
    assert.match(system, /current Strendex reference baseline/);
  });

  it("bumps the prompt version", () => {
    assert.equal(REPORT_PROMPT_VERSION, "ar-v11");
  });
});

describe("disclaimer and baseline wording", () => {
  it("J. no stale dataset wording, medical boundary kept", () => {
    assert.match(CANONICAL_DISCLAIMER, /is not medical advice/);
    assert.match(CANONICAL_DISCLAIMER, /current Strendex reference baseline/);
    for (const stale of [/simulated early-access/i, /as it grows/i, /as the dataset grows/i, /change as/i]) {
      assert.doesNotMatch(CANONICAL_DISCLAIMER, stale);
    }
    const view = readFileSync(new URL("../app/athlete-review/components/ReportView.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(view, /as the dataset grows|simulated/i);
  });
});
