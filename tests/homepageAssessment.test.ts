// Group 2 — homepage framed as a hybrid assessment. Source-level checks for the
// decisions that matter; layout and motion are verified in a browser.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { getTier } from "../lib/scoring/core";
import { TIER_SCALE } from "../components/home/AssessmentPreview";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
// JSX text wraps across source lines; compare it as rendered.
const flat = (path: string) => read(path).replace(/\s+/g, " ");

describe("assessment section tier scale", () => {
  it("matches the engine's tier boundaries exactly", () => {
    let expectedMin = 0;
    for (const t of TIER_SCALE) {
      assert.equal(t.min, expectedMin, `${t.tier} starts where the last tier ended`);
      assert.equal(getTier(t.min), t.tier);
      assert.equal(getTier(t.max), t.tier);
      expectedMin = t.max + 1;
    }
    assert.equal(TIER_SCALE.at(-1)!.max, 100);
  });
});

describe("homepage structure", () => {
  const page = read("../app/page.tsx");

  it("puts the assessment section directly under the hero", () => {
    const order = ["<Hero />", "<AssessmentPreview />", "<BalanceStory />", "<HowItWorks />", "<AthleteReviewPreview />", "<FinalCTA />"]
      .map((tag) => page.indexOf(tag));
    assert.ok(order.every((i) => i >= 0), "every section is rendered");
    assert.deepEqual([...order].sort((a, b) => a - b), order);
  });

  it("keeps the worked example and rankings off the page", () => {
    assert.doesNotMatch(page, /ExampleResult|<LeaderboardPreview \/>/);
  });

  it("uses the assessment metadata", () => {
    assert.match(page, /title: "STRENDEX \| Hybrid Athlete Assessment"/);
  });
});

describe("assessment section shows no pretend result", () => {
  const section = read("../components/home/AssessmentPreview.tsx");

  it("does not draw on the demo athlete", () => {
    assert.doesNotMatch(section, /from ["']\.\/demo-data["']/);
    assert.doesNotMatch(section, /\bDEMO(_[A-Z]+)?\b|\bAlex\b/);
  });

  it("explains where you stand, what kind of athlete you are and what holds you back", () => {
    for (const title of ["Where you stand", "How your two sides compare", "What’s holding you back"]) {
      assert.ok(section.includes(`title="${title}"`), title);
    }
  });
});

describe("homepage copy", () => {
  // The hero has one h1 and one paragraph, each in a phone version (under
  // md, 768px) and a version from md up. The one not shown is display:none
  // (Tailwind `hidden` / `md:hidden`), so assistive tech never reads both.
  const hero = read("../components/home/Hero.tsx");
  const h1 = hero.slice(hero.indexOf("<h1"), hero.indexOf("</h1>"));
  const lead = hero.slice(hero.indexOf('<p className="hero-lead'), hero.indexOf("</p>", hero.indexOf('<p className="hero-lead')));
  const short = h1.slice(h1.indexOf('<span className="hero-head-short'), h1.indexOf('<span className="hero-head-long'));
  const long = h1.slice(h1.indexOf('<span className="hero-head-long'));
  // As rendered: tags dropped, JSX spaces kept.
  const asText = (src: string) => src.slice(src.indexOf(">") + 1).replace(/\{" "\}/g, " ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

  it("has exactly one hero headline", () => {
    assert.equal(hero.match(/<h1[\s>]/g)?.length, 1);
  });

  it("shows the short headline on phones and the long one from 768px", () => {
    assert.match(h1, /<span className="hero-head-short block md:hidden">/);
    assert.match(h1, /<span className="hero-head-long hidden md:block">/);
    assert.equal(asText(short), "Built for both. Know where you stand.");
    assert.equal(asText(long), "Performance intelligence for the modern athlete.");
  });

  it("never leaves a word alone on a hero headline line", () => {
    // Each nowrap span is a line and also the mask its words rise from on
    // load (.hero-line), with the words in a plain span.
    // Phones: "Built for both." never breaks; the second sentence can only
    // break as "Know where / you stand.".
    assert.match(short, /<span className="hero-line block whitespace-nowrap"><span>Built for both\.<\/span><\/span>/);
    assert.match(short, /<span className="hero-line whitespace-nowrap"><span>Know where<\/span><\/span>\{" "\}\s*<span className="hero-line whitespace-nowrap"><span>you stand\.<\/span><\/span>/);
    // From 768px: four fixed lines.
    const lines = [...long.matchAll(/<span className="hero-line block whitespace-nowrap"><span>([^<]+)<\/span><\/span>/g)].map((m) => m[1]);
    assert.deepEqual(lines, ["Performance", "intelligence", "for the", "modern athlete."]);
  });

  it("shows the short body on phones and the long one from 768px", () => {
    const phone = lead.slice(lead.indexOf('<span className="md:hidden">'), lead.indexOf('<span className="hidden md:inline">'));
    const wide = lead.slice(lead.indexOf('<span className="hidden md:inline">'));
    assert.ok(phone.length > 0 && wide.length > 0, "both versions are present");
    assert.equal(asText(phone), "Enter your lifts and a recent run. Get one score for both sides, and see what’s holding you back.");
    assert.equal(asText(wide), "Understand where you stand as a hybrid athlete through a data-driven assessment of your strength and endurance, revealing how you compare, where you excel and what’s holding you back.");
  });

  it("says 'Test yourself' on every primary product CTA", () => {
    for (const file of ["../components/HeaderTestButton.tsx", "../components/home/Hero.tsx", "../components/home/FinalCTA.tsx", "../components/home/MobileStickyCta.tsx"]) {
      const source = flat(file);
      assert.match(source, /Test yourself/, file);
      assert.doesNotMatch(source, /Get your Hybrid Score/, file);
    }
  });

  it("keeps the dataset disclosure off the homepage", () => {
    const balance = flat("../components/home/BalanceStory.tsx");
    assert.match(balance, /Illustrative example\./);
    assert.doesNotMatch(balance, /simulated reference dataset/);
  });

  it("shows no example athlete in the Athlete Review preview", () => {
    const review = flat("../components/home/AthleteReviewPreview.tsx");
    assert.doesNotMatch(review, /DEMO\.name|Hybrid Score \{DEMO/);
    assert.doesNotMatch(review, /Excerpt from an example review/);
  });

  it("closes on the new final line", () => {
    const close = flat("../components/home/FinalCTA.tsx");
    assert.match(close, /See what your training says about you\./);
    assert.doesNotMatch(close, /Your lifts and your run, in one score\./);
  });
});
