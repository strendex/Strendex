// The redesigned results (Dec 2026): what is on the page and in what order, the
// athlete-type emblems, and the share card's words. The page is rendered to
// markup as a phone sees it; layout and motion are checked in a browser.

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AthleteReviewCTAProps } from "../components/AthleteReviewCTA";
import AthleteTypeCard from "../app/tool/components/AthleteTypeCard";
import ResultsView from "../app/tool/components/ResultsView";
import TiersCard from "../app/tool/components/TiersCard";
import { ARCHETYPE_COPY } from "../lib/archetypeCopy";
import { getTier, type Archetype, type Tier } from "../lib/scoring/core";
import { ATHLETE_TYPE, TIER_ROWS } from "../lib/tool/athleteType";
import type { ScoreResultView } from "../lib/tool/scoreSubmission";
import { fitNameLine, nameLine, realFamily, shareCardAlt, shareCardText, waitForFonts } from "../lib/tool/shareCard";

const TYPES = Object.keys(ARCHETYPE_COPY) as Archetype[];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const RESULT = {
  resultId: "11111111-1111-4111-8111-111111111111",
  hybridScore: 65,
  strengthPercentile: 72.4,
  endurancePercentile: 58.2,
  tier: "ADVANCED",
  archetype: "STRENGTH-LEANING HYBRID",
  moderationStatus: "approved",
  visibility: "private",
  leaderboard: null,
} as ScoreResultView;

const BLUEPRINT = {
  hybridScore: 65,
  strengthPercentile: 72.4,
  endurancePercentile: 58.2,
  tier: "ADVANCED",
  archetype: "STRENGTH-LEANING HYBRID",
  inputs: { benchKg: 100, squatKg: 140, deadliftKg: 180, enduranceSeconds: 1500 },
} as AthleteReviewCTAProps;

function results(overrides: Partial<Parameters<typeof ResultsView>[0]> = {}): string {
  const view = createElement(ResultsView, {
    result: RESULT,
    displayName: "Alex",
    signature: { bench: 69, squat: 64, deadlift: 76, endurance: 58 },
    emailKey: "k".repeat(43),
    blueprintProps: BLUEPRINT,
    headingRef: null,
    showRankings: false,
    notice: null,
    onEdit: () => {},
    onStartAgain: () => {},
    ...overrides,
  });
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as AppRouterInstance }, view));
}

describe("results page", () => {
  it("reads in the approved order", () => {
    const page = text(results());
    const order = [
      "Hybrid Score",
      "Advanced",
      "Strength percentile",
      "Endurance percentile",
      "Who am I compared with?",
      "Your score is the starting point.",
      "Athlete type",
      "Performance signature",
      "Your athlete card",
      "Where your score sits",
      "Email me my results",
      "Ready for what’s next?",
      "Start again",
      "Edit my numbers",
    ].map((marker) => page.indexOf(marker));
    assert.ok(order.every((i) => i >= 0), JSON.stringify(order));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.doesNotMatch(page, /How is this calculated/);
  });

  it("explains the comparison on the Methodology page, in a new tab", () => {
    assert.match(results(), /<a href="\/methodology" target="_blank" rel="noopener"[^>]*>Who am I compared with\?/);
    assert.doesNotMatch(text(results()), /Strendex (users|athletes|members)|other users/i);
  });

  it("shows nothing about rankings while they are closed", () => {
    assert.doesNotMatch(results(), /rankings|leaderboard|placement/i);
    assert.match(results({ showRankings: true }), /href="\/rankings"/);
  });

  it("leaves the email box and the Blueprint out when they are not available", () => {
    const page = text(results({ emailKey: null, blueprintProps: null }));
    assert.doesNotMatch(page, /Email me my results|Build my Blueprint/);
  });

  it("never calls the Blueprint free, and never pre-ticks the tips box", () => {
    assert.doesNotMatch(text(results()), /\bfree\b/i);
    const box = /<input[^>]*name="marketing"[^>]*>/.exec(results())?.[0];
    assert.match(box ?? "", /type="checkbox"/);
    assert.doesNotMatch(box ?? "", /checked/);
  });

  it("on a phone, the athlete type and tiers are closed dropdowns", () => {
    const html = results();
    assert.equal(html.match(/<details/g)?.length, 2);
    assert.doesNotMatch(html, /<details[^>]* open/);
  });
});

describe("athlete type and tier", () => {
  it("every type has its own emblem, still and moving in one file", () => {
    assert.equal(TYPES.length, 7);
    assert.deepEqual(Object.keys(ATHLETE_TYPE).sort(), [...TYPES].sort());
    assert.equal(new Set(TYPES.map((t) => ATHLETE_TYPE[t].emblem)).size, 7);
    for (const type of TYPES) {
      assert.ok(existsSync(new URL(`../public/images/emblems/${ATHLETE_TYPE[type].emblem}.webp`, import.meta.url)), type);
      // The same name as the saved result's, only written in sentence case.
      assert.equal(ATHLETE_TYPE[type].name.replace(/\u2011/g, "-").toUpperCase(), type);
    }
  });

  it("the emblem is decorative and the words are the existing ones", () => {
    for (const type of TYPES) {
      for (const open of [true, false]) {
        const html = renderToStaticMarkup(createElement(AthleteTypeCard, { archetype: type, open }));
        assert.match(html, /<span aria-hidden="true"[^>]*class="emblem/);
        const { tagline, description, focus } = ARCHETYPE_COPY[type];
        for (const words of [tagline, description, focus]) assert.ok(text(html).includes(words), `${type}: ${words}`);
      }
    }
  });

  it("only this athlete's emblem is ever fetched", () => {
    const source = readFileSync(new URL("../app/tool/components/Emblem.tsx", import.meta.url), "utf8");
    assert.equal(source.match(/\/images\/emblems\//g)?.length, 1);
    assert.match(source, /\/images\/emblems\/\$\{emblem\}\.webp/);
  });

  it("the tier table's ranges are the scoring engine's own", () => {
    for (let score = 0; score <= 100; score++) {
      const row = TIER_ROWS.find((r) => r.tier === getTier(score))!;
      const [low, high] = row.range.endsWith("+") ? [parseInt(row.range, 10), 100] : row.range.split("–").map(Number);
      assert.ok(score >= low && score <= high, `${score} is ${row.name} ${row.range}`);
    }
  });

  it("marks one tier, the saved one", () => {
    for (const { tier, name } of TIER_ROWS) {
      const html = renderToStaticMarkup(createElement(TiersCard, { tier: tier as Tier, open: true }));
      assert.equal(html.match(/aria-current/g)?.length, 1);
      assert.match(html, new RegExp(`aria-current="true"><th scope="row">${name}<small>Your tier`));
    }
  });
});

describe("share card", () => {
  const data = { name: "Alex", hybridScore: 65, strengthPercentile: 72.4, endurancePercentile: 58.2 };

  it("says the approved words, the same for every score", () => {
    assert.deepEqual(shareCardText(data), { strength: "72%", endurance: "58%", name: "Alex", score: "65" });
    assert.equal(shareCardText({ ...data, strengthPercentile: 3.2 }).strength, "3%");
    assert.equal(nameLine("Alex"), "Alex’s Hybrid Score");
  });

  it("without a name, says just Hybrid Score", () => {
    for (const name of ["", "  ", "Anonymous"]) {
      assert.equal(nameLine(shareCardText({ ...data, name }).name), "Hybrid Score");
    }
  });

  it("is described for people who can't see it", () => {
    assert.equal(shareCardAlt(data), "Your athlete card. Stronger than 72%, faster than 58%. Alex’s Hybrid Score: 65.");
  });

  it("shrinks a long name, then shortens it, and never passes the space it has", () => {
    const measure = (value: string, size: number) => value.length * size * 0.55;
    assert.deepEqual(fitNameLine("Alex", 420, measure), { text: "Alex’s Hybrid Score", size: 38 });
    for (const width of [250, 300, 360, 420]) {
      for (const name of ["Bartholomew Featherstone", "W".repeat(24), "Zoë 🏋️ Müller-Lüdenscheid"]) {
        const fitted = fitNameLine(name, width, measure);
        assert.ok(measure(fitted.text, fitted.size) <= width, `${name} at ${width}`);
        assert.ok(fitted.size >= 28);
        assert.match(fitted.text, /Hybrid Score$/);
      }
    }
  });

  // Next lists a second, local("Arial") font after each real one. Loading a list
  // that holds a missing font rejects, as it does on a phone without Arial.
  const ARCHIVO = '"Archivo", "Archivo Fallback"';
  const withoutArial = (asked: string[]) => ({
    load: async (font: string) => {
      asked.push(font);
      if (font.includes("Fallback")) throw new DOMException("A network error occurred.", "NetworkError");
      return [];
    },
  });

  it("waits for the real fonts only, so a device without Arial is fine", async () => {
    const asked: string[] = [];
    assert.equal(realFamily(ARCHIVO), '"Archivo"');
    assert.equal(realFamily('"Geist","Geist Fallback"'), '"Geist"');
    await waitForFonts(withoutArial(asked), [{ font: `700 67px ${realFamily(ARCHIVO)}`, text: "a" }]);
    assert.deepEqual(asked, ['700 67px "Archivo"']);
    const source = readFileSync(new URL("../lib/tool/shareCard.ts", import.meta.url), "utf8");
    const wait = source.slice(source.indexOf("waitForFonts(document.fonts"), source.indexOf("const canvas ="));
    assert.equal(wait.match(/font: /g)?.length, 3);
    assert.equal(wait.match(/realFamily\((display|body)\)/g)?.length, 3);
  });

  it("a font that cannot load, or never answers, does not stop the card", async () => {
    await waitForFonts(withoutArial([]), [{ font: `700 67px ${ARCHIVO}`, text: "a" }]);
    const broken = { load: () => { throw new SyntaxError("bad font"); } };
    await waitForFonts(broken, [{ font: "?", text: "a" }]);
    await waitForFonts({ load: () => new Promise<FontFace[]>(() => {}) }, [{ font: "x", text: "a" }], 5);
  });

  it("nothing else on the site waits on a font", () => {
    const roots = ["app", "components", "lib"].map((dir) => new URL(`../${dir}/`, import.meta.url));
    const waiting = roots.flatMap((root) =>
      readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && /document\.fonts|new FontFace\(/.test(readFileSync(new URL(file, root), "utf8"))),
    );
    assert.deepEqual(waiting, ["tool/shareCard.ts"]);
  });

  it("is given nothing private: no bodyweight, lifts, time, tier or type", () => {
    const source = readFileSync(new URL("../lib/tool/shareCard.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(source, /bodyweight|bench|squat|deadlift|runSeconds|tier|archetype/i);
  });

  it("shares a finished file straight from the tap, and treats a closed menu as fine", () => {
    const source = readFileSync(new URL("../app/tool/components/AthleteCard.tsx", import.meta.url), "utf8");
    assert.match(source, /navigator\.canShare\?\.\(\{ files: \[file\] \}\)/);
    assert.match(source, /navigator\.share\(\{ files: \[file\] \}\)/);
    assert.match(source, /error\.name === "AbortError"\) return;/);
  });
});
