// Performance Blueprint entry flow — the results-page invitation, the intro
// once a result has carried over, the landing for direct visitors, and the
// paywall. The screens are rendered to markup; the results page is checked at source level
// because it needs the app router. Layout and motion are verified in a browser.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import PaywallScreen from "../app/athlete-review/components/PaywallScreen";
import { EXPIRED_MESSAGE, IntroScreen, LandingState } from "../app/athlete-review/components/screens";
import { createResultViewTracker } from "../lib/athleteReview/analytics";
import {
  BLUEPRINT_DELIVERABLES,
  baselineStats,
  ctaTension,
  type TensionInput,
} from "../lib/athleteReview/entryCopy";
import { BLUEPRINT_PRICE, BLUEPRINT_PRICE_SHORT, BLUEPRINT_PRICE_TERMS } from "../lib/athleteReview/pricing";
import type { AssessmentAnswers, ResultSnapshotV1 } from "../lib/athleteReview/types";
import { getArchetype, toCanonicalEnduranceSeconds } from "../lib/scoring/core";
import { toolSource } from "./helpers/toolSource";

/** Wording that would claim the lower side is the best place to gain. */
const OVERCLAIM = /biggest|opportunit|greatest|most room|best (place|lever|chance)|fastest|worth more|pinpoint|guarantee|will (raise|reach|score|hit)/i;

/** Any amount of money, in the ways a page might write one. */
const AMOUNT = /US\$|\$\s?\d|\bUSD\b|\b5\.00\b|BLUEPRINT_PRICE/;

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
// JSX text wraps across source lines; compare it as rendered.
const flat = (path: string) => read(path).replace(/\s+/g, " ");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const FULL_INPUTS: TensionInput["inputs"] = {
  benchKg: 100,
  squatKg: 140,
  deadliftKg: 180,
  enduranceSeconds: 1500,
};

function snapshot(overrides: Partial<ResultSnapshotV1["display"]> = {}, unitSystem: "lb" | "kg" = "kg"): ResultSnapshotV1 {
  return {
    v: 1,
    savedAt: Date.now(),
    inputs: {
      bodyweightKg: 82,
      benchKg: 100,
      squatKg: 140,
      deadliftKg: 180,
      enduranceSeconds: toCanonicalEnduranceSeconds(1350, "5k"),
      runDistance: "5k",
      runTimeText: "22:30",
      runSeconds: 1350,
      unitSystem,
    },
    benchmark: { datasetVersionId: "8bd76e2f-4cfb-47f0-8407-e5b812a6709d", scoreVersion: "2.0.0" },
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
      ...overrides,
    },
  };
}

function intro(resuming: boolean, snap = snapshot()) {
  return renderToStaticMarkup(
    createElement(IntroScreen, {
      snapshot: snap,
      resuming,
      onStart: () => {},
      onStartOver: resuming ? () => {} : null,
    }),
  );
}

describe("results page: Blueprint placement", () => {
  const tool = read("../app/tool/page.tsx");
  const results = read("../app/tool/components/ResultsView.tsx");

  it("sits directly under the score and the two percentiles, above everything else", () => {
    const order = [
      "ref={headingRef}",
      "<ScoreCountUp",
      "tierRow(result.tier).name",
      "<PercentilesCard",
      "<AthleteReviewCTA {",
      "<AthleteTypeCard",
      "<SignatureCard",
      "<AthleteCard",
      "<TiersCard",
      "<EmailResults ",
      "<AthleteReviewEndCTA {",
      "Start again",
    ].map((marker) => results.indexOf(marker));
    assert.ok(order.every((i) => i >= 0), "every marker is present");
    assert.deepEqual([...order].sort((a, b) => a - b), order);
  });

  it("still hands the Blueprint the SAVED result and its benchmark", () => {
    const cta = tool.slice(tool.indexOf("const blueprintProps"), tool.indexOf("const submitLabel"));
    assert.match(cta, /hybridScore: saved\.result\.hybridScore,/);
    assert.match(cta, /datasetVersionId: saved\.result\.datasetVersionId/);
    assert.match(cta, /sex: savedView\.sex,/);
    assert.match(cta, /enduranceSeconds: savedView\.enduranceSeconds,/);
    // The run as the result's own score version stores it, never a fixed one.
    assert.match(tool, /const engine = engineFor\(saved\.result\.scoreVersion\);/);
    assert.match(tool, /enduranceSeconds: engine\.runToStored\(i\.run_seconds, i\.run_distance\),/);
  });

  it("is the only invitation: no modal, bottom sheet or overlay on the results page", () => {
    const cta = flat("../components/AthleteReviewCTA.tsx");
    assert.doesNotMatch(cta, /role="dialog"|aria-modal|fixed inset|fixed bottom|position: ?fixed/);
    assert.equal(toolSource().match(/<AthleteReviewCTA /g)?.length, 1);
    assert.doesNotMatch(results, /role="dialog"|aria-modal|fixed inset|fixed bottom|position: ?fixed/);
  });
});

describe("results page: Blueprint invitation", () => {
  const cta = flat("../components/AthleteReviewCTA.tsx");

  it("leads with the approved copy and the athlete's own line", () => {
    assert.match(cta, /Your score is the starting point\./);
    assert.match(cta, /Get an 8-week plan built around your score, your goals and your schedule\./);
    assert.match(cta, /\{summary\}/);
    assert.doesNotMatch(cta, /Athlete Review</);
  });

  it("shows no price and says the numbers carry over", () => {
    assert.doesNotMatch(cta, AMOUNT);
    assert.match(cta, /Your numbers carry over\./);
    assert.doesNotMatch(cta, /Free ·/);
  });

  it("offers 'Build my Blueprint' with no paywall gimmicks", () => {
    assert.match(cta, />\s*Build my Blueprint\s*</);
    assert.doesNotMatch(cta, /blur-/);
    assert.doesNotMatch(cta, /<rect|M8 11V8a4 4 0 0 1 8 0v3/);
    assert.doesNotMatch(cta, /checkout|stripe|pay now/i);
  });

  it("makes no duration claim", () => {
    assert.doesNotMatch(cta, /minute/i);
  });

  it("is the only lime action between the score and the end of the results", () => {
    const between = ["ResultsView", "PercentilesCard", "AthleteTypeCard", "SignatureCard", "AthleteCard", "TiersCard"]
      .map((c) => read(`../app/tool/components/${c}.tsx`))
      .concat(read("../app/tool/EmailResults.tsx"))
      .join("\n");
    assert.match(between, /download\(card\.url\)/);
    assert.match(between, /onClick=\{copyLink\}/);
    const lime = /tool-btn-main|(?<![\w/])bg-(?:accent|\[#DFFF00\])(?![\w/-])/g;
    assert.equal(between.match(lime), null);
    // One lime button in the inline card, one in the closing card.
    assert.equal(cta.match(lime)?.length, 2);
  });

  it("has no sticky result bar, on any screen size", () => {
    const tool = toolSource();
    assert.doesNotMatch(tool, /sticky-glass|Mobile result bar|barHidden|"sticky"/);
    assert.doesNotMatch(cta, /"sticky"/);
  });

  it("ends the results with one calm Blueprint offer, after everything else", () => {
    const tool = read("../app/tool/components/ResultsView.tsx");
    const end = tool.indexOf("<AthleteReviewEndCTA {...blueprintProps} />");
    assert.ok(end > tool.indexOf("<TiersCard"));
    assert.ok(end > tool.indexOf("<EmailResults "));
    assert.equal(toolSource().split("<AthleteReviewEndCTA").length - 1, 1);
    const closing = cta.slice(cta.indexOf("export function AthleteReviewEndCTA"));
    assert.match(closing, /startBlueprint\(router, props, "end"\)/);
    assert.match(closing, />\s*Build my Blueprint\s*</);
    assert.doesNotMatch(closing, /checkout|stripe|pay now|only|hurry|today|limited|!/i);
  });

  it("saves the result as soon as it shows, not only on click", () => {
    assert.match(cta, /useEffect\(\(\) => \{ saveSnapshot\(JSON\.parse\(snapshotKey\)\); \}, \[snapshotKey\]\);/);
    assert.match(cta, /function handleClick\(\) \{ startBlueprint\(router, props, "inline"\); \}/);
    assert.match(cta, /export function startBlueprint\([^)]*\): void \{ saveSnapshot\(snapshotFor\(props\)\);/);
  });

  it("Reset discards the carried-over result only when there is one on screen", () => {
    assert.match(read("../app/tool/page.tsx"), /if \(saved\) clearSnapshot\(\);/);
  });
});

describe("results page: personal tension line", () => {
  it("states that endurance trails strength, with the real gap", () => {
    const t = ctaTension({
      strengthPercentile: 72.4,
      endurancePercentile: 54.1,
      archetype: "STRENGTH-LEANING HYBRID",
      inputs: FULL_INPUTS,
    });
    assert.equal(t.variant, "gap");
    assert.equal(t.trailing, "endurance");
    assert.equal(t.summary, "Your endurance trails your strength by 18 percentile points.");
    assert.match(t.copy, /fits your goals/);
  });

  it("states that strength trails endurance when it does", () => {
    const t = ctaTension({
      strengthPercentile: 30,
      endurancePercentile: 81.6,
      archetype: "ENDURANCE MACHINE",
      inputs: FULL_INPUTS,
    });
    assert.equal(t.variant, "gap");
    assert.equal(t.trailing, "strength");
    assert.equal(t.summary, "Your strength trails your endurance by 52 percentile points.");
  });

  it("takes the gap from the whole numbers on screen", () => {
    const line = (strengthPercentile: number, endurancePercentile: number) =>
      ctaTension({ strengthPercentile, endurancePercentile, archetype: "STRENGTH-LEANING HYBRID", inputs: FULL_INPUTS }).summary;
    // 72% and 54%: 18, though the exact gap rounds to 19.
    assert.equal(line(72.4, 53.6), "Your endurance trails your strength by 18 percentile points.");
    // 55% and 54%, though the exact gap rounds to 0.
    assert.equal(line(54.6, 54.4), "Your endurance trails your strength by 1 percentile point.");
    // Both 54%: never "trails by 0".
    assert.equal(line(54.4, 53.6), "Your strength and endurance are closely matched.");
    // Shown as 99% and 1%.
    assert.equal(line(100, 0), "Your endurance trails your strength by 98 percentile points.");
  });

  it("uses the balanced branch for a balanced athlete", () => {
    const t = ctaTension({
      strengthPercentile: 60.2,
      endurancePercentile: 55.9,
      archetype: "BALANCED HYBRID",
      inputs: FULL_INPUTS,
    });
    assert.equal(t.variant, "balanced");
    assert.equal(t.trailing, null);
    assert.equal(t.summary, "Your strength and endurance are closely matched.");
  });

  it("does not call a leaning athlete balanced beside their athlete type", () => {
    const t = ctaTension({
      strengthPercentile: 70,
      endurancePercentile: 55,
      archetype: "STRENGTH-LEANING HYBRID",
      inputs: FULL_INPUTS,
    });
    assert.equal(t.variant, "gap");
    assert.match(t.summary, /by 15 percentile points\.$/);
  });

  it("stays truthful when part of the profile is missing", () => {
    const t = ctaTension({
      strengthPercentile: null,
      endurancePercentile: 55,
      archetype: "BALANCED HYBRID",
      inputs: { ...FULL_INPUTS, benchKg: null, squatKg: null },
    });
    assert.equal(t.variant, "incomplete");
    assert.match(t.summary, /still missing/);
  });

  it("never claims the lower side is the biggest opportunity, at any percentile pair", () => {
    // The scenario engine picks its best fit from the athlete's goal first, and
    // only pushes the lower side from a 15-point gap (scenarios.ts). The copy
    // must not promise more than that: it states the gap and defers the choice
    // of focus to the athlete's goals.
    for (let sp = 0; sp <= 100; sp += 3) {
      for (let ep = 0; ep <= 100; ep += 3) {
        const t = ctaTension({ strengthPercentile: sp, endurancePercentile: ep, archetype: getArchetype(sp, ep), inputs: FULL_INPUTS });
        const line = `${t.summary} ${t.copy}`;
        assert.doesNotMatch(line, OVERCLAIM, `${sp}/${ep}: ${line}`);
        if (t.variant !== "incomplete") assert.match(t.copy, /fits your goals/, `${sp}/${ep}`);
      }
    }
  });

  it("never projects a score, a gain or a time", () => {
    for (const [sp, ep, archetype] of [
      [72.4, 54.1, "STRENGTH-LEANING HYBRID"],
      [30, 81.6, "ENDURANCE MACHINE"],
      [60, 58, "BALANCED HYBRID"],
    ] as const) {
      const t = ctaTension({ strengthPercentile: sp, endurancePercentile: ep, archetype, inputs: FULL_INPUTS });
      const line = `${t.summary} ${t.copy}`;
      assert.doesNotMatch(line, /\+\s*\d|\d+\s*(pts|points? (higher|more))|\d+:\d{2}|will (reach|score|hit)/i);
    }
  });
});

describe("intro once a result has carried over", () => {
  it("leads with the Blueprint and the athlete's own baseline", () => {
    const page = text(intro(false));
    assert.match(page, /Performance Blueprint/);
    assert.match(page, /Now let’s build your plan\./);
    assert.match(page, /Four quick steps on your training, goals and recovery\./);
    assert.match(page, /Your endurance trails your strength by 18 percentile points\./);
    for (const value of ["61", "ADVANCED", "STRENGTH-LEANING HYBRID", "72%", "54%", "Carried over"]) {
      assert.ok(page.includes(value), value);
    }
    assert.doesNotMatch(page, /Athlete Review/);
    assert.doesNotMatch(page, OVERCLAIM);
  });

  it("puts the athlete's result, then the start button first on phones", () => {
    const page = text(intro(false));
    const order = ["Now let’s build your plan.", "Four quick steps on your training, goals and recovery.", "Carried over", "Start my Blueprint", "Your result is already here.", "Your numbers", "What’s in your Blueprint"]
      .map((m) => page.indexOf(m));
    assert.ok(order.every((i) => i >= 0), JSON.stringify(order));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
  });

  it("shows the carried-over lifts and run in the athlete's unit", () => {
    const page = text(intro(false));
    for (const value of ["Bodyweight 82 kg", "Bench 100 kg", "Squat 140 kg", "Deadlift 180 kg", "5K 22:30"]) {
      assert.ok(page.includes(value), value);
    }
    const lb = text(intro(false, snapshot({}, "lb")));
    assert.ok(lb.includes("Bodyweight 181 lb"), "bodyweight in lb");
    assert.ok(lb.includes("Bench 220.5 lb"), "bench in lb");
  });

  it("labels the lower side factually", () => {
    const page = text(intro(false));
    assert.match(page, /Endurance Lower side 54%/);
    assert.doesNotMatch(page, /Strength Lower side/);
  });

  it("shows what the finished Blueprint contains", () => {
    const page = text(intro(false));
    for (const row of BLUEPRINT_DELIVERABLES) {
      assert.ok(page.includes(row.title), row.title);
    }
  });

  it("says nothing about payment before the paywall", () => {
    for (const resuming of [false, true]) {
      const page = text(intro(resuming));
      assert.doesNotMatch(page, AMOUNT);
      assert.doesNotMatch(page, /paid|stays free|bought|purchase|price|Blueprint is free/i);
      assert.match(page, /Already have a Blueprint\? Open it/);
    }
    const page = text(intro(false));
    assert.match(page, /Four quick steps/);
    assert.doesNotMatch(page, /Five short steps/);
    assert.doesNotMatch(page, /checkout|pay now|card details/i);
  });

  it("says 'Start my Blueprint' on a fresh visit", () => {
    const page = text(intro(false));
    assert.match(page, /Start my Blueprint/);
    assert.doesNotMatch(page, /Continue my Blueprint|Start over/);
  });

  it("says 'Continue my Blueprint' when answers are saved, without a step count", () => {
    const page = text(intro(true));
    assert.match(page, /Continue my Blueprint/);
    assert.match(page, /Your answers are saved\./);
    assert.match(page, /Start over/);
    assert.doesNotMatch(page, /Resume review|step \d of \d/i);
  });

  it("omits percentiles the snapshot does not have", () => {
    const page = text(intro(false, snapshot({ strengthPercentile: null, endurancePercentile: null, archetype: "BASE BUILDER" })));
    assert.doesNotMatch(page, /Strength \d|Endurance \d|Lower side/);
  });
});

describe("baseline stats", () => {
  it("leaves out lifts and runs the athlete did not enter", () => {
    const s = snapshot();
    const stats = baselineStats({ ...s.inputs, benchKg: null, enduranceSeconds: null, runDistance: null, runSeconds: null });
    assert.deepEqual(
      stats.map((x) => x.label),
      ["Bodyweight", "Squat", "Deadlift"],
    );
  });
});

describe("landing for direct visitors", () => {
  it("asks for a Hybrid Score first, without claiming one is loaded", () => {
    const html = renderToStaticMarkup(createElement(LandingState));
    const page = text(html);
    assert.match(page, /Start with your Hybrid Score\./);
    assert.match(page, /Get my Hybrid Score/);
    assert.match(html, /href="\/tool\?intent=athlete-review"/);
    assert.doesNotMatch(page, /already loaded|Carried over/);
  });

  it("says nothing about payment, and gives no hint of a price", () => {
    const page = text(renderToStaticMarkup(createElement(LandingState)));
    assert.doesNotMatch(page, AMOUNT);
    assert.doesNotMatch(page, /paid|bought|purchase|price|Blueprint is free/i);
    assert.doesNotMatch(`${page} ${EXPIRED_MESSAGE}`, /\bfree\b/i);
    assert.match(page, /No account needed\./);
    assert.match(page, /Already have a Blueprint\? Open it/);
    assert.match(page, /Four quick steps on your training, goals and recovery\./);
  });

  it("uses valid heading markup: no block elements inside headings", () => {
    for (const html of [intro(false), renderToStaticMarkup(createElement(LandingState))]) {
      assert.doesNotMatch(html, /<h[1-6][^>]*>(?:(?!<\/h[1-6]>)[\s\S])*<(div|p|section|ol|ul)[\s>]/);
    }
  });

  it("keeps the recalculation notice, and explains an expired result", () => {
    assert.match(text(renderToStaticMarkup(LandingState({ notice: "Recalculate first." }))), /Recalculate first\./);
    const expired = text(renderToStaticMarkup(LandingState({ notice: EXPIRED_MESSAGE })));
    assert.match(expired, /expired after 24 hours/);
    assert.match(expired, /answers you started are kept/);
  });
});

describe("the paywall", () => {
  const answers: Partial<AssessmentAnswers> = { primaryGoal: "strength", daysAvailable: 4 };
  const html = renderToStaticMarkup(createElement(PaywallScreen, { snapshot: snapshot(), answers, onBack: () => {} }));
  const page = text(html);
  const source = flat("../app/athlete-review/components/PaywallScreen.tsx");

  it("is a short checkout page: headline, price card, contents, back link, in that order", () => {
    assert.equal(BLUEPRINT_PRICE, "US$5.00");
    assert.equal(BLUEPRINT_PRICE_SHORT, "US$5");
    assert.equal(BLUEPRINT_PRICE_TERMS, "one-time · tax included");
    const order = [
      "Performance Blueprint",
      "Your 8-week plan is ready.",
      "Built from your 61 Hybrid Score, your goals and your schedule.",
      "US$5 one-time · tax included",
      "Get my plan — US$5",
      "14-day refund · Secure checkout by Stripe · By continuing you agree to the Terms and Privacy Policy",
      "What’s included",
      "Back to my answers",
    ].map((t) => page.indexOf(t));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), order.join(" "));
    assert.equal(page.match(/US\$5/g)?.length, 2, "the price card and the button");
    assert.doesNotMatch(source, /US\$\d/, "both from the price constant");
  });

  it("links the refund policy, terms and privacy policy under the buy button", () => {
    const line = html.slice(html.indexOf("Get my plan — US$5"));
    assert.match(line, /href="\/refunds"[^>]*>14-day refund<\/a>/);
    assert.match(line, /href="\/terms"[^>]*>Terms<\/a>/);
    assert.match(line, /href="\/privacy"[^>]*>Privacy Policy<\/a>/);
    assert.match(page, /Scores and the plan are calculated by Strendex\. Two short passages may be written by AI/);
  });

  it("starts with payment disabled, until the server says it is available", () => {
    const button = html.match(/<button[^>]*>Get my plan — US\$5<\/button>/)?.[0] ?? "";
    assert.match(button, / disabled=""/);
    assert.match(button, /aria-describedby="checkout-status"/);
    assert.doesNotMatch(html, /DFFF00|bg-accent/);
    assert.match(source, /useState<PaymentState>\(\{ status: "checking" \}\)/);
    assert.match(source, /if \(result === "available"\) setPayment\(\{ status: "ready" \}\);/);
  });

  it("says a cancelled checkout was cancelled, and that answers are saved", () => {
    const render = (cancelled: boolean) =>
      text(renderToStaticMarkup(createElement(PaywallScreen, { snapshot: snapshot(), answers, cancelled, onBack: () => {} })));
    assert.match(render(true), /Checkout was cancelled\. Your answers are saved\./);
    assert.doesNotMatch(render(false), /cancelled/);
  });

  it("requests nothing itself: only the checkout and preview clients do", () => {
    assert.doesNotMatch(source, /[^a-zA-Z]fetch\(|\/api\/|<form|ReportView/);
  });

  it("lists only real report sections", () => {
    for (const row of BLUEPRINT_DELIVERABLES) assert.ok(page.includes(row.title), row.title);
    assert.doesNotMatch(page, OVERCLAIM);
    assert.doesNotMatch(page, /week[- ]by[- ]week/i);
  });
});

describe("one screen can ask for a paid Blueprint, and only the paywall can sell one", () => {
  // Every source file the browser can receive, outside the API routes.
  const files = ["../app", "../components", "../lib"].flatMap((dir) =>
    readdirSync(new URL(dir, import.meta.url), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("api/") && !f.startsWith("server/"))
      .map((f) => `${dir}/${f}`),
  );

  it("nothing calls the retired route; one module asks for a report and one for a checkout, each for one screen", () => {
    assert.ok(files.length > 60);
    for (const f of files) assert.doesNotMatch(read(f), /["'`]\/api\/athlete-review/, f);
    assert.deepEqual(
      files.filter((f) => /["'`]\/api\/blueprint/.test(read(f))),
      [
        "../lib/athleteReview/checkoutClient.ts",
        "../lib/athleteReview/deliveryClient.ts",
        "../lib/athleteReview/previewClient.ts",
        "../lib/athleteReview/savedLinkClient.ts",
      ],
    );
    assert.deepEqual(
      files.filter((f) => /import [^;]*athleteReview\/previewClient/.test(read(f))),
      ["../app/athlete-review/components/LookInsideCard.tsx", "../app/athlete-review/components/PaywallScreen.tsx"],
    );
    assert.deepEqual(
      files.filter((f) => /import [^;]*athleteReview\/savedLinkClient/.test(read(f))),
      ["../app/athlete-review/open/OpenSavedLink.tsx"],
    );
    assert.deepEqual(
      files.filter((f) => /import [^;]*athleteReview\/deliveryClient/.test(read(f))),
      ["../app/athlete-review/components/DeliveryScreen.tsx"],
    );
    assert.deepEqual(
      files.filter((f) => /import [^;]*athleteReview\/checkoutClient/.test(read(f))),
      ["../app/athlete-review/components/PaywallScreen.tsx"],
    );
  });

  it("only the delivery screen shows a report, from the report API's answer alone", () => {
    const page = read("../app/athlete-review/page.tsx");
    assert.doesNotMatch(page, /ReportView|GeneratingScreen|AthleteReviewResponse/);
    assert.deepEqual(
      files.filter((f) => /import ReportView/.test(read(f))),
      ["../app/athlete-review/components/DeliveryScreen.tsx"],
    );
    const screen = read("../app/athlete-review/components/DeliveryScreen.tsx");
    assert.doesNotMatch(screen, /sessionStorage|localStorage|loadAnswers|readSnapshot|searchParams/);
  });

  it("the price is shown by the paywall and the legal pages that state it, and nowhere else", () => {
    const users = files.filter((f) => /athleteReview\/pricing"/.test(read(f)) || (!f.startsWith("../lib/") && /US\$\s?5|\$5\b/.test(read(f))));
    assert.deepEqual(users.sort(), ["../app/athlete-review/components/PaywallScreen.tsx", "../app/refunds/page.tsx", "../app/terms/page.tsx"]);
  });
});

describe("no duration claims on the entry surfaces", () => {
  it("none of the touched surfaces says how many minutes it takes", () => {
    for (const html of [intro(false), intro(true), renderToStaticMarkup(createElement(LandingState))]) {
      assert.doesNotMatch(text(html), /3–5|minute/i);
    }
    assert.doesNotMatch(flat("../components/AthleteReviewCTA.tsx"), /3–5|minute/i);
  });
});

describe("analytics", () => {
  it("keeps every existing Athlete Review event name", () => {
    const sources = [
      flat("../app/athlete-review/page.tsx"),
      flat("../components/AthleteReviewCTA.tsx"),
      flat("../app/athlete-review/components/ReportView.tsx"),
      flat("../app/athlete-review/components/DeliveryScreen.tsx"),
      flat("../app/athlete-review/components/report/ScenarioComparison.tsx"),
    ].join(" ");
    for (const event of [
      "athlete_review_cta_viewed",
      "athlete_review_cta_clicked",
      "athlete_review_landing_viewed",
      "athlete_review_started",
      "athlete_review_step_completed",
      "athlete_review_scenario_viewed",
      "athlete_review_generation_started",
      "athlete_review_generated",
      "athlete_review_generation_failed",
    ]) {
      assert.ok(sources.includes(`"${event}"`), event);
    }
  });

  it("tracks a result view once per saved result, not once per render", () => {
    const calls: [string, unknown][] = [];
    const track = createResultViewTracker((event, props) => calls.push([event, props]));
    const props = { score_band: "60-69", archetype: "BALANCED HYBRID" };

    track("result-a", props);
    track("result-a", props);
    track("result-a", props);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], ["athlete_review_result_viewed", props]);

    track("result-b", props);
    assert.equal(calls.length, 2);
  });

  it("the result view sends only coarse properties", () => {
    const tool = read("../app/tool/page.tsx");
    const call = tool.slice(tool.indexOf("trackResultViewed(result.resultId"), tool.indexOf("}, [result, trackResultViewed]"));
    assert.match(call, /score_band: scoreBand\(result\.hybridScore\)/);
    assert.match(call, /archetype: result\.archetype/);
    assert.doesNotMatch(call, /display_name|bench|squat|deadlift|run_seconds|bodyweight/);
  });
});
