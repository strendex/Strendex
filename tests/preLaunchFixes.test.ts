// Pre-launch fixes (Dec 18 2026): sex on both review summaries, lift and
// bodyweight placeholders in the chosen unit, the analytics privacy sentence,
// and no click autocapture inside the questionnaire or on the paywall's tick boxes.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConfirmationBox } from "../app/athlete-review/components/notices";
import ReviewScreen from "../app/athlete-review/components/ReviewScreen";
import PrivacyPage from "../app/privacy/page";
import { CONFIRMATIONS } from "../lib/athleteReview/confirmations";
import type { ResultSnapshotV1 } from "../lib/athleteReview/types";
import { toCanonicalEnduranceSeconds, type Sex } from "../lib/scoring/core";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const tool = read("../app/tool/page.tsx");

function snapshot(sex?: Sex): ResultSnapshotV1 {
  return {
    v: 1,
    savedAt: Date.now(),
    inputs: {
      ...(sex ? { sex } : {}),
      bodyweightKg: 82,
      benchKg: 100,
      squatKg: 140,
      deadliftKg: 180,
      enduranceSeconds: toCanonicalEnduranceSeconds(1350, "5k"),
      runDistance: "5k",
      runTimeText: "22:30",
      runSeconds: 1350,
      unitSystem: "kg",
    },
    benchmark: { datasetVersionId: "8bd76e2f-4cfb-47f0-8407-e5b812a6709d", scoreVersion: "3.0.0" },
    display: {
      hybridScore: 61,
      strengthPercentile: 72.4,
      endurancePercentile: 54.1,
      strengthIndex: 70,
      enduranceIndex: 55,
      tier: "ADVANCED",
      archetype: "STRENGTH-LEANING HYBRID",
      rank: null,
      totalAthletes: null,
      betterThanPercent: null,
    },
  };
}

const checkScreen = (sex?: Sex) =>
  text(
    renderToStaticMarkup(
      createElement(ReviewScreen, {
        snapshot: snapshot(sex),
        answers: {},
        runUnit: "km",
        onEditStep: () => {},
        onContinue: () => {},
      }),
    ),
  );

describe("sex on the review summaries", () => {
  it("the Blueprint check screen shows the sex the score used", () => {
    assert.match(checkScreen("female"), /Sex Female Bodyweight 82 kg/);
    assert.match(checkScreen("male"), /Sex Male Bodyweight 82 kg/);
  });

  it("a 2.0.0 result, which never asked, shows no sex row", () => {
    assert.doesNotMatch(checkScreen(), /\bSex\b/);
  });

  it("the calculator Review step lists sex first", () => {
    const review = tool.slice(tool.indexOf("{/* STEP 4"), tool.indexOf('label="Run"'));
    assert.match(review, /<Row label="Sex" value=\{sex \? SEX_LABEL\[sex\] : "—"\} \/>\s*<Row label="Bodyweight"/);
  });
});

describe("placeholders follow the unit", () => {
  it("each lift has an lb and a kg example of the same lift", () => {
    const block = tool.slice(tool.indexOf("const LIFT_PLACEHOLDER"), tool.indexOf("const BODYWEIGHT_PLACEHOLDER"));
    assert.match(block, /lb: \{ bench: "e\.g\., 275", squat: "e\.g\., 365", deadlift: "e\.g\., 425" \}/);
    assert.match(block, /kg: \{ bench: "e\.g\., 125", squat: "e\.g\., 165", deadlift: "e\.g\., 195" \}/);
    // Same lift either way: within 2% of 275 / 365 / 425 lb.
    for (const [lb, kg] of [[275, 125], [365, 165], [425, 195]]) {
      assert.ok(Math.abs(kg * 2.20462 - lb) / lb < 0.02, `${kg} kg ≈ ${lb} lb`);
    }
    assert.match(tool, /placeholder=\{LIFT_PLACEHOLDER\[unitSystem\]\[lift\]\}/);
  });

  it("bodyweight too", () => {
    assert.match(tool, /const BODYWEIGHT_PLACEHOLDER: Record<UnitSystem, string> = \{ lb: "e\.g\., 195", kg: "e\.g\., 88" \};/);
    assert.match(tool, /placeholder=\{BODYWEIGHT_PLACEHOLDER\[unitSystem\]\}/);
    assert.doesNotMatch(tool, /placeholder="e\.g\., (195|275|365|425)"/);
  });
});

describe("analytics", () => {
  it("the privacy policy says which broad details go with events", () => {
    const page = text(renderToStaticMarkup(createElement(PrivacyPage)));
    assert.ok(
      page.includes(
        "With some events we also send a few broad details: your Hybrid Score as a range of ten (for example 60-69) and your athlete type when you see your result, and, when your Blueprint is ready, the same range and which side the plan focuses on.",
      ),
    );
  });

  it("clicks inside the questionnaire are not autocaptured; step completion still is", () => {
    const step = read("../app/athlete-review/components/AssessmentStep.tsx");
    assert.match(step, /ref=\{root\}[\s\S]{0,400}className="ph-no-capture"/);
    const page = read("../app/athlete-review/page.tsx");
    assert.match(page, /trackAthleteReview\("athlete_review_step_completed"/);
  });

  it("the paywall tick boxes, whose words reveal injury, equipment or age, are not autocaptured", () => {
    for (const confirmation of CONFIRMATIONS) {
      const html = renderToStaticMarkup(
        createElement(ConfirmationBox, { confirmation, checked: false, error: false, disabled: false, onChange: () => {} }),
      );
      assert.match(html, /^<div class="ph-no-capture">/, confirmation.id);
    }
  });
});
