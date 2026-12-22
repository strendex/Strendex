// Group 5 — homepage and calculator polish. Source-level checks for the few
// behaviour changes that matter; layout and motion were verified in a browser.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { buildScoreRequestDraft } from "../lib/tool/scoreSubmission";
import { toolSource } from "./helpers/toolSource";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const tool = toolSource();

describe("homepage copy", () => {
  const home = ["Hero", "AssessmentPreview", "BalanceStory", "HowItWorks", "LeaderboardPreview", "FinalCTA"]
    .map((c) => read(`../components/home/${c}.tsx`))
    .join("\n")
    // JSX text wraps across source lines; compare it as rendered.
    .replace(/\s+/g, " ");

  it("no longer implies a 5K is the only run accepted", () => {
    assert.doesNotMatch(home, /lifts and (your )?5K|and 5K time|a recent 5K|your 5K/i);
    assert.match(home, /3 miles, 5K, 10K, half or full marathon/);
  });

  it("says nothing about publishing while rankings are closed", () => {
    assert.doesNotMatch(home, /Publishing your result/);
  });

  it("makes only the approved time estimate, and none in the calculator intro", () => {
    // Group 2 reinstated one estimate on the homepage, by explicit decision.
    assert.match(home, /Takes 2 minutes\./);
    assert.doesNotMatch(home, /about a minute/i);
    assert.doesNotMatch(tool, /about a minute/i);
  });

  it("does not claim a high score means a balanced profile", () => {
    assert.doesNotMatch(home, /well-rounded/i);
    assert.match(home, /a high score can still lean heavily to one side/i);
  });
});

describe("calculator", () => {
  it("has no artificial delay or staged loading theatre", () => {
    assert.doesNotMatch(tool, /new Promise\(\(r\) => setTimeout/);
    assert.doesNotMatch(tool, /CALIBRATING|COMPILING|scanStage/);
  });

  it("shows no tier or athlete type before a saved result exists", () => {
    // The steps never mention a tier or athlete type, even as an example.
    const steps = ["StepScreen", "BasicsStep", "LiftsStep", "RunStep"].map((c) => read(`../app/tool/components/${c}.tsx`)).join("\n");
    for (const tier of ["WORLD CLASS", "ELITE", "ADVANCED", "INTERMEDIATE", "NOVICE"]) {
      assert.doesNotMatch(steps, new RegExp(`\\b${tier}\\b`, "i"), tier);
    }
    // The tier table marks only the saved result's tier.
    assert.match(read("../app/tool/components/TiersCard.tsx"), /aria-current=\{row\.tier === tier/);
    assert.match(read("../app/tool/components/ResultsView.tsx"), /<TiersCard tier=\{result\.tier\}/);
    // A shared link pre-fills the form but is not a result.
    assert.doesNotMatch(tool, /setHasResults/);
  });

  it("drops the claim that a higher score is more well-rounded", () => {
    assert.doesNotMatch(tool, /well-rounded/i);
    assert.doesNotMatch(tool, /on the left/);
  });

  it("respects reduced motion", () => {
    assert.match(tool, /<MotionConfig reducedMotion="user">/);
  });

  it("maps every field the validator can name to the step that owns it", () => {
    const map = tool.slice(tool.indexOf("const FIELD_STEP"), tool.indexOf("};", tool.indexOf("const FIELD_STEP")));
    for (const field of ["bodyweight", "bench", "squat", "deadlift", "run_distance", "run_seconds"]) {
      assert.match(map, new RegExp(`\\b${field}: [1-3],`), field);
    }
    // The optional display name lives on the first step (redesign, Dec 2026).
    assert.match(map, /\bdisplay_name: 1,/);
  });
});

describe("required-field message", () => {
  it("no longer says a private result is 'ranked'", () => {
    const built = buildScoreRequestDraft({
      displayName: "",
      unitSystem: "kg",
      sex: "male",
      bodyweight: "",
      bench: "100",
      squat: "140",
      deadlift: "180",
      runDistance: "5k",
      runSeconds: 1400,
      visibility: "private",
    });
    assert.equal(built.ok, false);
    if (!built.ok) {
      assert.equal(built.error.message, "Bodyweight is required.");
      assert.equal(built.error.code, "MISSING_EVENT");
    }
  });
});
