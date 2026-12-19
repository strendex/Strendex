// Performance Blueprint questionnaire: weekly running-distance units, the
// unchanged answer contract, inline validation, keyboard selection, step
// navigation through browser history, and entry-state handling of the
// carried-over snapshot.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import AssessmentStep from "../app/athlete-review/components/AssessmentStep";
import {
  allowedView,
  backTarget,
  continueTarget,
  goBackTo,
  isCheckoutCancelled,
  pushView,
  pushedFrom,
  settleBack,
  viewFromSearch,
  viewToSearch,
  type FlowView,
  type HistoryLike,
} from "../lib/athleteReview/flow";
import { readableAnswers } from "../lib/athleteReview/prompt";
import {
  QUESTIONS,
  STEPS,
  isQuestionnaireComplete,
  missingRequired,
  optionLabel,
  validateAnswers,
  visibleQuestions,
  type StepNumber,
} from "../lib/athleteReview/questions";
import {
  KM_PER_MILE,
  WEEKLY_RUN_BANDS_KM,
  WEEKLY_RUN_VOLUME_VALUES,
  defaultDistanceUnit,
  weeklyRunVolumeLabel,
  weeklyRunVolumeOptions,
  weeklyRunVolumePromptLabel,
  type WeeklyRunVolume,
} from "../lib/athleteReview/runVolume";
import { buildCheckoutRequest } from "../lib/athleteReview/checkoutClient";
import {
  clearAnswers,
  loadAnswers,
  readSnapshot,
  saveAnswers,
  saveSnapshot,
} from "../lib/athleteReview/snapshot";
import type { AssessmentAnswers, ResultSnapshotV1 } from "../lib/athleteReview/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const weekly = QUESTIONS.find((q) => q.id === "weeklyRunVolume")!;

const COMPLETE: AssessmentAnswers = {
  ageRange: "25_34",
  trainingYears: "3_5",
  background: "hybrid",
  strengthSessions: 3,
  enduranceSessions: 3,
  weeklyRunVolume: "21_35",
  sessionDuration: "46_60",
  programming: "structured",
  consistency: "mostly",
  primaryGoal: "raise_score",
  daysAvailable: 5,
  sleepHours: "7_8",
  sleepQuality: "good",
  stress: "moderate",
  recovery: "good",
  mainConstraint: "time",
};

const SNAPSHOT: Omit<ResultSnapshotV1, "v" | "savedAt"> = {
  inputs: {
    bodyweightKg: 82,
    benchKg: 100,
    squatKg: 140,
    deadliftKg: 180,
    enduranceSeconds: 3000,
    runDistance: "5k",
    runTimeText: "22:30",
    runSeconds: 1350,
    unitSystem: "lb",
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
  },
};

/** Numeric endpoints of a label: "6.2–12.4 mi" → [6.2, 12.4]; "Under 10 km" → [10]. */
const endpoints = (label: string) => (label.match(/\d+(\.\d+)?/g) ?? []).map(Number);

describe("weekly running distance: canonical buckets", () => {
  it("keeps the stored codes and their order exactly", () => {
    assert.deepEqual([...WEEKLY_RUN_VOLUME_VALUES], ["none", "u10", "10_20", "21_35", "36_50", "50p"]);
    assert.deepEqual(weekly.options!.map((o) => o.value), [...WEEKLY_RUN_VOLUME_VALUES]);
  });

  it("keeps exactly the existing kilometre labels", () => {
    assert.deepEqual(
      weeklyRunVolumeOptions("km").slice(1).map((o) => o.label),
      ["Under 10 km", "10–20 km", "21–35 km", "36–50 km", "Over 50 km"],
    );
  });

  it("converts only the endpoints the kilometre labels state — no invented boundaries", () => {
    assert.deepEqual(
      weeklyRunVolumeOptions("mi").slice(1).map((o) => o.label),
      ["Under 6 mi", "About 6–12.5 mi", "About 13–21.5 mi", "About 22.5–31 mi", "Over 31 mi"],
    );
    for (const v of WEEKLY_RUN_VOLUME_VALUES.slice(1)) {
      const km = endpoints(weeklyRunVolumeLabel(v, "km"));
      const mi = endpoints(weeklyRunVolumeLabel(v, "mi"));
      assert.equal(mi.length, km.length, v);
      // Nearest half mile: never more than a quarter mile from the exact value.
      mi.forEach((m, i) => assert.ok(Math.abs(m - km[i] / KM_PER_MILE) <= 0.25, `${v}: ${m} vs ${km[i]} km`));
      mi.forEach((m) => assert.equal(m * 2, Math.round(m * 2), `${v}: ${m} is a whole or half mile`));
    }
    const bands = Object.values(WEEKLY_RUN_BANDS_KM).flatMap((b) => Object.values(b));
    assert.deepEqual(bands, [10, 10, 20, 21, 35, 36, 50, 50], "the original endpoints, nothing else");
  });

  it("never overlaps: each mile band ends before the next begins, like the km bands", () => {
    for (const unit of ["km", "mi"] as const) {
      const ranges = WEEKLY_RUN_VOLUME_VALUES.slice(2, 5).map((v) => endpoints(weeklyRunVolumeLabel(v, unit)));
      for (let i = 1; i < ranges.length; i++) assert.ok(ranges[i][0] > ranges[i - 1][1], `${unit} ${i}`);
    }
  });

  it("switching units relabels the same value and never changes it", () => {
    assert.deepEqual(weeklyRunVolumeOptions("km").map((o) => o.value), weeklyRunVolumeOptions("mi").map((o) => o.value));
    for (const v of WEEKLY_RUN_VOLUME_VALUES) {
      assert.equal(weeklyRunVolumeLabel(v, "km"), optionLabel(weekly, v, "km"));
      assert.equal(weeklyRunVolumeLabel(v, "mi"), optionLabel(weekly, v, "mi"));
    }
  });

  it("defaults to the calculator's unit system", () => {
    assert.equal(defaultDistanceUnit("lb"), "mi");
    assert.equal(defaultDistanceUnit("kg"), "km");
  });

  it("says mile ranges are approximate wherever they are shown", () => {
    const html = renderToStaticMarkup(
      createElement(AssessmentStep, {
        step: 2,
        answers: { weeklyRunVolume: "10_20" },
        unitSystem: "lb",
        runUnit: "mi",
        missing: [],
        onChange: () => {},
        onRunUnitChange: () => {},
        onContinue: () => {},
      }),
    );
    assert.match(html, /Miles are approximate/);
    assert.match(html, /About 6–12\.5 mi/);
    assert.match(html, /10–20 km/);
    // Middle bands say "About"; the open-ended ones are already approximate edges.
    for (const v of ["10_20", "21_35", "36_50"] as const) assert.match(weeklyRunVolumeLabel(v, "mi"), /^About /);
    assert.match(read("../app/athlete-review/components/ReviewScreen.tsx"), /`\$\{weeklyRunVolumeLabel\(band, "mi"\)\} \(\$\{weeklyRunVolumeLabel\(band, "km"\)\}\)`/);
  });
});

describe("weekly running distance: what the server and the model receive", () => {
  it("the answer contract is unchanged: every code validates, a unit field does not", () => {
    for (const v of WEEKLY_RUN_VOLUME_VALUES) {
      const r = validateAnswers({ ...COMPLETE, weeklyRunVolume: v });
      assert.ok(r.ok, v);
      if (r.ok) assert.equal(r.answers.weeklyRunVolume, v);
    }
    assert.equal(validateAnswers({ ...COMPLETE, weeklyRunUnit: "mi" }).ok, false);
    assert.equal(validateAnswers({ ...COMPLETE, weeklyRunVolume: "6_12mi" }).ok, false);
  });

  it("the model reads the canonical km band, in the athlete's unit first", () => {
    assert.equal(weeklyRunVolumePromptLabel("21_35", "kg"), "21–35 km per week (about 13–21.5 mi)");
    assert.equal(weeklyRunVolumePromptLabel("21_35", "lb"), "About 13–21.5 mi per week (canonical band: 21–35 km)");
    assert.equal(weeklyRunVolumePromptLabel("u10", "kg"), "Under 10 km per week (under about 6 mi)");
    assert.equal(weeklyRunVolumePromptLabel("50p", "lb"), "Over about 31 mi per week (canonical band: over 50 km)");
    assert.equal(weeklyRunVolumePromptLabel("none", "lb"), "No current running");
    for (const v of WEEKLY_RUN_VOLUME_VALUES.slice(1) as WeeklyRunVolume[]) {
      const answers = { ...COMPLETE, weeklyRunVolume: v };
      for (const unit of ["lb", "kg"] as const) {
        const label = String(readableAnswers(answers, unit).weeklyRunVolume);
        assert.equal(label, weeklyRunVolumePromptLabel(v, unit));
        assert.ok(label.toLowerCase().includes(weeklyRunVolumeLabel(v, "km").toLowerCase()), `${v}/${unit} keeps the km band`);
      }
    }
  });

  it("other option labels still follow the calculator unit", () => {
    const answers = readableAnswers(COMPLETE, "lb");
    assert.equal(answers.primaryGoal, "Raise my Hybrid Score");
    assert.equal(answers.strengthSessions, 3);
  });
});

describe("inline validation", () => {
  it("lists the unanswered required questions on a step, in order", () => {
    assert.deepEqual(missingRequired(1, {}), ["ageRange", "trainingYears", "background"]);
    assert.deepEqual(missingRequired(1, { ageRange: "25_34" }), ["trainingYears", "background"]);
    assert.deepEqual(missingRequired(1, { ageRange: "25_34", trainingYears: "1_2", background: "running" }), []);
  });

  it("follows conditional questions and ignores optional ones", () => {
    assert.deepEqual(missingRequired(3, { primaryGoal: "strength" }), ["priorityLift"]);
    assert.deepEqual(missingRequired(3, { primaryGoal: "raise_score" }), []);
    assert.deepEqual(missingRequired(4, { ...COMPLETE }), []);
  });

  it("counts zero sessions as an answer", () => {
    assert.deepEqual(missingRequired(2, { ...COMPLETE, strengthSessions: 0 }), []);
  });
});

describe("the retired target timeline question", () => {
  it("is not asked, required or offered", () => {
    assert.ok(!QUESTIONS.some((q) => (q.id as string) === "timeline"));
    assert.ok(validateAnswers(COMPLETE).ok);
    const html = renderToStaticMarkup(
      createElement(AssessmentStep, {
        step: 3,
        answers: {},
        unitSystem: "kg",
        runUnit: "km",
        missing: [],
        onChange: () => {},
        onRunUnitChange: () => {},
        onContinue: () => {},
      }),
    );
    assert.match(html, /What&#x27;s your main goal\?/);
    assert.doesNotMatch(html, /timeline|No fixed deadline|\d months|\d weeks/i);
    assert.deepEqual(missingRequired(3, {}), ["primaryGoal"]);
  });

  it("ignores an old answer, whatever its value, and still refuses other unknown fields", () => {
    for (const timeline of ["4_6w", "8_12w", "3_6m", "6_12m", "none", "junk", 7, null]) {
      const r = validateAnswers({ ...COMPLETE, timeline });
      assert.ok(r.ok, String(timeline));
      if (r.ok) assert.deepEqual(r.answers, COMPLETE);
    }
    assert.equal(validateAnswers({ ...COMPLETE, timeline: "none", other: "x" }).ok, false);
  });

  it("answers saved in the browser with a timeline are complete, and it is not sent on", () => {
    const saved = { ...COMPLETE, timeline: "3_6m" } as Partial<AssessmentAnswers>;
    for (const step of STEPS) assert.deepEqual(missingRequired(step, saved), []);
    assert.deepEqual(buildCheckoutRequest({ v: 1, savedAt: 0, ...SNAPSHOT }, saved).answers, COMPLETE);
  });
});

describe("selection behaviour", () => {
  const primitives = read("../app/athlete-review/components/primitives.tsx");

  it("clicking or pressing Space/Enter on the chosen option never clears it", () => {
    // Every choice control selects its own value; none toggles back to empty.
    assert.doesNotMatch(primitives, /selected \? undefined/);
    assert.match(primitives, /onClick=\{\(e\) => \{\s+onChange\(opt\.value\);/);
    assert.match(primitives, /onClick=\{\(e\) => \{\s+onChange\(n\);/);
  });

  it("arrow keys move and select within one tab stop per group", () => {
    assert.match(primitives, /ArrowDown: 1/);
    assert.match(primitives, /function tabStop/);
  });

  function step3(answers: Partial<AssessmentAnswers>) {
    return renderToStaticMarkup(
      createElement(AssessmentStep, {
        step: 3,
        answers,
        unitSystem: "kg",
        runUnit: "km",
        missing: [],
        onChange: () => {},
        onRunUnitChange: () => {},
        onContinue: () => {},
      }),
    );
  }

  it("an answered optional choice gets an explicit Clear control; required ones do not", () => {
    const html = step3({ primaryGoal: "raise_score", secondaryGoal: "balance" });
    assert.match(html, /aria-label="Clear answer: What&#x27;s your second goal\?"/);
    assert.doesNotMatch(html, /aria-label="Clear answer: What&#x27;s your main goal\?"/);
    assert.doesNotMatch(step3({ primaryGoal: "raise_score" }), /aria-label="Clear answer: What&#x27;s your second goal\?"/);
  });

  it("the km / mi switch is a full-size touch target with an unmistakable selected state", () => {
    assert.match(primitives, /h-11 min-w-\[52px\]/);
    assert.match(primitives, /selected \? "bg-white text-\[#0E1014\]"/);
  });

  it("short-option questions use two columns on phones; long ones stay single-column", () => {
    const compact = QUESTIONS.filter((q) => q.compact).map((q) => q.id);
    assert.deepEqual(compact, [
      "ageRange", "trainingYears", "sessionDuration", "consistency",
      "priorityLift", "sleepHours", "sleepQuality", "stress", "recovery",
    ]);
    for (const q of QUESTIONS.filter((x) => x.compact)) {
      assert.equal(q.kind, "options", q.id);
      for (const o of q.options!) assert.ok(o.label.length <= 28, `${q.id}: "${o.label}" is short`);
    }
    // Long-label questions keep one column.
    for (const id of ["background", "programming", "primaryGoal", "mainConstraint", "weeklyRunVolume"]) {
      assert.ok(!QUESTIONS.find((q) => q.id === id)!.compact, id);
    }
    assert.match(primitives, /\$\{compact \? "grid-cols-2" : "grid-cols-1"\}/);
    assert.match(primitives, /min-h-\[52px\]/);
  });
});

describe("step targets", () => {
  it("continues forward, and to the check screen after the last step", () => {
    assert.deepEqual(continueTarget(1, false), { phase: "assessment", step: 2, editing: false });
    assert.deepEqual(continueTarget(4, false), { phase: "review" });
  });

  it("goes back a step, and from step 1 to the intro", () => {
    assert.deepEqual(backTarget(3, false), { phase: "assessment", step: 2, editing: false });
    assert.deepEqual(backTarget(1, false), { phase: "intro" });
  });

  it("returns to the check screen from an edit, either way", () => {
    assert.deepEqual(continueTarget(2, true), { phase: "review" });
    assert.deepEqual(backTarget(2, true), { phase: "review" });
  });

  it("round-trips every view through the URL, and treats anything else as the intro", () => {
    const views: FlowView[] = [
      { phase: "intro" },
      { phase: "assessment", step: 3, editing: false },
      { phase: "assessment", step: 4, editing: true },
      { phase: "review" },
    ];
    for (const v of views) assert.deepEqual(viewFromSearch(viewToSearch(v)), v);
    for (const junk of ["?step=9", "?step=0", "?step=", "?step=review", "?foo=1", "?step=2.5"]) {
      assert.deepEqual(viewFromSearch(junk), { phase: "intro" }, junk);
    }
  });
});

// A browser history stand-in: a stack of entries with a cursor. pushState drops
// forward entries; state survives a "refresh" because the browser keeps it.
// Like the Next.js app router's patch, a write WITHOUT `__NA` gets the router's
// keys copied over and counts as synced to useSearchParams; a write that
// already carries `__NA` is treated as router-internal and is not synced.
class FakeHistory implements HistoryLike {
  entries: { url: string; state: unknown }[];
  index = 0;
  unsyncedWrites = 0;
  constructor(url: string, state: unknown = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["tree"] }) {
    this.entries = [{ url, state }];
  }
  private patch(data: unknown): unknown {
    const d = { ...(data as Record<string, unknown>) };
    if (d.__NA) {
      this.unsyncedWrites++;
      return d;
    }
    const cur = (this.state ?? {}) as Record<string, unknown>;
    if (cur.__NA) d.__NA = cur.__NA;
    if (cur.__PRIVATE_NEXTJS_INTERNALS_TREE) d.__PRIVATE_NEXTJS_INTERNALS_TREE = cur.__PRIVATE_NEXTJS_INTERNALS_TREE;
    return d;
  }
  get state() {
    return this.entries[this.index].state;
  }
  get url() {
    return this.entries[this.index].url;
  }
  pushState(data: unknown, _unused: string, url?: string | null) {
    const state = structuredClone(this.patch(data));
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ url: url ?? this.url, state });
    this.index++;
  }
  replaceState(data: unknown, _unused: string, url?: string | null) {
    this.entries[this.index] = { url: url ?? this.url, state: structuredClone(this.patch(data)) };
  }
  back() {
    if (this.index > 0) this.index--;
  }
  forward() {
    if (this.index < this.entries.length - 1) this.index++;
  }
  /** Next.js navigation from a link: a new entry carrying only the router's state. */
  linkTo(url: string) {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ url, state: { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["tree"] } });
    this.index++;
  }
  /** What the page shows: derived from the URL alone, as on a fresh load. */
  view(): FlowView | "elsewhere" {
    const u = new URL(this.url, "http://x");
    return u.pathname === "/athlete-review" ? viewFromSearch(u.search) : "elsewhere";
  }
}

const P = "/athlete-review";
const INTRO: FlowView = { phase: "intro" };
const step = (n: StepNumber, editing = false): FlowView => ({ phase: "assessment", step: n, editing });

describe("browser history: regression sequences", () => {
  it("step 2 → refresh → on-page Back → on-page Back → browser Back leaves the questionnaire", () => {
    const h = new FakeHistory("/tool");
    h.linkTo(P); // the results card
    pushView(h, P, INTRO, step(1)); // Start my Blueprint
    pushView(h, P, step(1), step(2)); // Continue
    assert.deepEqual(h.view(), step(2));

    // Refresh: the page keeps nothing in memory; the URL and history.state remain.
    const lengthBefore = h.entries.length;

    assert.equal(goBackTo(h, P, backTarget(2, false)), "back");
    assert.deepEqual(h.view(), step(1));
    assert.equal(goBackTo(h, P, backTarget(1, false)), "back");
    assert.deepEqual(h.view(), INTRO);

    h.back(); // browser Back
    assert.equal(h.view(), "elsewhere");
    assert.equal(h.url, "/tool");
    assert.equal(h.entries.length, lengthBefore, "no entries were added or duplicated");

    // And forward again retraces the same screens, without loops.
    h.forward();
    assert.deepEqual(h.view(), INTRO);
    h.forward();
    assert.deepEqual(h.view(), step(1));
    h.forward();
    assert.deepEqual(h.view(), step(2));
  });

  it("the header link opens the intro; browser Back returns to the step; Back still works", () => {
    const h = new FakeHistory("/");
    h.linkTo(P);
    pushView(h, P, INTRO, step(1));
    pushView(h, P, step(1), step(2));
    pushView(h, P, step(2), step(3));

    h.linkTo(P); // "Performance Blueprint" in the header
    assert.deepEqual(h.view(), INTRO);
    assert.equal(pushedFrom(h.state), null, "a link entry is not one of ours");

    h.back(); // browser Back
    assert.deepEqual(h.view(), step(3));
    assert.equal(goBackTo(h, P, backTarget(3, false)), "back");
    assert.deepEqual(h.view(), step(2));

    // Leaving through the header and coming back keeps the step.
    h.linkTo("/about");
    assert.equal(h.view(), "elsewhere");
    h.back();
    assert.deepEqual(h.view(), step(2));
  });

  it("never steps back into an entry it cannot vouch for", () => {
    // A direct visit or bookmark straight to step 3: whatever is behind it is
    // not this questionnaire, so Back replaces instead of leaving the site.
    const h = new FakeHistory("https://elsewhere.example/");
    h.linkTo(`${P}?step=3`);
    assert.equal(goBackTo(h, P, backTarget(3, false)), "replace");
    assert.deepEqual(h.view(), step(2));
    assert.equal(goBackTo(h, P, backTarget(2, false)), "replace");
    assert.equal(goBackTo(h, P, backTarget(1, false)), "replace");
    assert.deepEqual(h.view(), INTRO);
    assert.equal(h.entries.length, 2, "Back never added entries");
  });

  it("resuming at a later step walks Back through earlier steps, then to the intro", () => {
    const h = new FakeHistory("/");
    h.linkTo(P);
    pushView(h, P, INTRO, step(3)); // Continue my Blueprint
    assert.equal(goBackTo(h, P, backTarget(3, false)), "replace");
    assert.deepEqual(h.view(), step(2));
    assert.equal(goBackTo(h, P, backTarget(2, false)), "replace");
    assert.equal(goBackTo(h, P, backTarget(1, false)), "back");
    assert.deepEqual(h.view(), INTRO);
  });

  it("browser Back → on-page Back → browser Forward → on-page Back lands on the step Back meant", () => {
    // Reproduced in Chrome: resume at step 3, continue to 4, then this
    // sequence used to show step 2. The page settles every on-page Back that
    // steps through history (settleBack), which corrects the stale entry.
    const h = new FakeHistory("/");
    h.linkTo(P);
    pushView(h, P, INTRO, step(3)); // Continue my Blueprint (resumed at 3)
    pushView(h, P, step(3), step(4)); // Continue
    const onPageBack = (from: 3 | 4) => {
      const target = backTarget(from, false);
      if (goBackTo(h, P, target) === "back") settleBack(h, P, target, h.view() as FlowView);
    };

    h.back(); // browser Back → 3
    assert.deepEqual(h.view(), step(3));
    onPageBack(3); // → 2, by replacing the step-3 entry (nothing behind vouches for 2)
    assert.deepEqual(h.view(), step(2));
    h.forward(); // browser Forward → 4
    assert.deepEqual(h.view(), step(4));
    onPageBack(4);
    assert.deepEqual(h.view(), step(3), "Back from 4 shows 3, not 2");
    assert.equal(h.view() !== "elsewhere", true);
  });

  it("settleBack leaves a correct landing alone", () => {
    const h = new FakeHistory(`${P}?step=2`);
    assert.equal(settleBack(h, P, step(2), step(2)), false);
    assert.equal(h.url, `${P}?step=2`);
  });

  it("editing from the check screen returns to it on Save or Back", () => {
    const h = new FakeHistory("/");
    h.linkTo(`${P}?step=check`);
    pushView(h, P, { phase: "review" }, step(2, true));
    assert.deepEqual(h.view(), step(2, true));
    assert.equal(goBackTo(h, P, continueTarget(2, true)), "back");
    assert.deepEqual(h.view(), { phase: "review" });
  });

  it("lets the Next.js router sync every write and keep its own keys", () => {
    const h = new FakeHistory(P);
    pushView(h, P, INTRO, step(1));
    pushView(h, P, step(1), step(2));
    goBackTo(h, P, step(4)); // a replace
    // A write carrying __NA would be skipped by the router: useSearchParams
    // would not update and the screen would not change.
    assert.equal(h.unsyncedWrites, 0);
    assert.equal((h.state as Record<string, unknown>).__NA, true);
    assert.deepEqual((h.state as Record<string, unknown>).__PRIVATE_NEXTJS_INTERNALS_TREE, ["tree"]);
    assert.equal(pushedFrom(h.state), "?step=1", "a replace keeps the entry's own record");
  });
});

describe("the paywall needs a complete questionnaire", () => {
  const CHECK: FlowView = { phase: "review" };
  const PAYWALL: FlowView = { phase: "paywall" };

  it("round-trips through the URL", () => {
    assert.equal(viewToSearch(PAYWALL), "?step=get");
    assert.deepEqual(viewFromSearch("?step=get"), PAYWALL);
  });

  it("is complete only when every visible required question is answered", () => {
    assert.equal(isQuestionnaireComplete(COMPLETE), true);
    assert.equal(isQuestionnaireComplete({}), false);
    for (const step of STEPS) {
      for (const q of visibleQuestions(step, COMPLETE)) {
        if (!q.required) continue;
        const missing = { ...COMPLETE, [q.id]: undefined };
        assert.equal(isQuestionnaireComplete(missing), false, q.id);
      }
    }
  });

  it("sends a direct visit with incomplete answers to the intro, for the check screen and the paywall", () => {
    for (const view of [CHECK, PAYWALL]) {
      assert.deepEqual(allowedView(view, false), INTRO);
      assert.equal(allowedView(view, true), view);
    }
    for (const view of [INTRO, step(3), step(2, true)]) assert.equal(allowedView(view, false), view);

    const h = new FakeHistory("https://elsewhere.example/");
    h.linkTo(`${P}?step=get`);
    assert.equal(goBackTo(h, P, INTRO), "replace");
    assert.deepEqual(h.view(), INTRO);
    assert.equal(h.entries.length, 2, "the gated URL is replaced, not kept behind");
  });

  it("a cancelled checkout returns to the paywall, behind the same gate", () => {
    assert.deepEqual(viewFromSearch("?checkout=cancelled"), PAYWALL);
    assert.equal(isCheckoutCancelled("?checkout=cancelled"), true);
    assert.deepEqual(allowedView(viewFromSearch("?checkout=cancelled"), false), INTRO);
    for (const other of ["", "?step=get", "?step=get&checkout=cancelled", "?checkout=success"]) {
      assert.equal(isCheckoutCancelled(other), false, other);
    }
    // Back from Stripe is a fresh page load: nothing behind it is ours to walk
    // back into, so Back replaces it with the check screen.
    const h = new FakeHistory("https://checkout.stripe.com/c/pay/x");
    h.linkTo(`${P}?checkout=cancelled`);
    assert.equal(goBackTo(h, P, CHECK), "replace");
    assert.deepEqual(h.view(), CHECK);
  });

  it("the success URL names an order, and older and typed URLs open this browser's newest one", () => {
    const id = "14d4d381-0000-4000-8000-000000000001";
    assert.deepEqual(viewFromSearch(`?order=${id}`), { phase: "delivery", orderId: id });
    assert.equal(viewToSearch({ phase: "delivery", orderId: id }), `?order=${id}`);
    for (const search of ["?checkout=success", "?view=blueprint"]) {
      assert.deepEqual(viewFromSearch(search), { phase: "delivery", orderId: null }, search);
    }
    assert.deepEqual(viewFromSearch(viewToSearch({ phase: "delivery", orderId: null })), { phase: "delivery", orderId: null });
    for (const other of ["?checkout=paid", "?order=", "?order=nope", `?order=${id}x`, `?order=${id}<`, "?view=report"]) {
      assert.deepEqual(viewFromSearch(other), INTRO, other);
    }
    assert.deepEqual(viewFromSearch(`?step=2&order=${id}`), step(2));
    // Delivery needs no questionnaire in this tab.
    assert.deepEqual(allowedView({ phase: "delivery", orderId: id }, false), { phase: "delivery", orderId: id });
  });

  it("Back returns to the check screen, and browser back and forward retrace it", () => {
    const h = new FakeHistory("/");
    h.linkTo(P);
    pushView(h, P, INTRO, step(4));
    pushView(h, P, step(4), CHECK);
    pushView(h, P, CHECK, PAYWALL);
    assert.deepEqual(h.view(), PAYWALL);
    assert.equal(goBackTo(h, P, CHECK), "back");
    assert.deepEqual(h.view(), CHECK);
    h.forward();
    assert.deepEqual(h.view(), PAYWALL);
    h.back();
    h.back();
    assert.deepEqual(h.view(), step(4));
  });

  it("the page renders the gated view, and saves answers on every step through the paywall", () => {
    const page = read("../app/athlete-review/page.tsx").replace(/\s+/g, " ");
    assert.match(page, /const shown = allowedView\(view, isQuestionnaireComplete\(answers\), tooYoung \? 1 : goalError \? GOAL_STEP : null\);/);
    assert.match(page, /shown\.phase === "paywall"/);
    assert.doesNotMatch(page, /[^n]view\.phase === "(paywall|review)"/);
    assert.match(page, /if \(entry !== "ready" \|\| gated \|\| view\.phase === "intro" \|\| view\.phase === "delivery"\) return; saveAnswers\(/);
    // Answers are cleared only when the athlete starts over.
    assert.equal(page.match(/clearAnswers\(\)/g)?.length, 1);
  });
});

describe("entry state: the carried-over snapshot and saved answers", () => {
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  const g = globalThis as { window?: unknown };

  before(() => {
    g.window = { sessionStorage };
  });
  after(() => {
    delete g.window;
  });
  beforeEach(() => store.clear());

  it("reports a direct visit as missing", () => {
    assert.deepEqual(readSnapshot(), { status: "missing" });
  });

  it("carries a fresh result over intact", () => {
    saveSnapshot(SNAPSHOT);
    const state = readSnapshot();
    assert.equal(state.status, "ok");
    if (state.status === "ok") {
      assert.deepEqual(state.snapshot.inputs, SNAPSHOT.inputs);
      assert.deepEqual(state.snapshot.benchmark, SNAPSHOT.benchmark);
    }
  });

  it("reports an old result as expired, and removes it", () => {
    store.set("strendex_ar_snapshot_v1", JSON.stringify({ v: 1, savedAt: Date.now() - 25 * 60 * 60 * 1000, ...SNAPSHOT }));
    assert.deepEqual(readSnapshot(), { status: "expired" });
    assert.deepEqual(readSnapshot(), { status: "missing" });
  });

  it("treats a corrupt snapshot as missing", () => {
    store.set("strendex_ar_snapshot_v1", "{not json");
    assert.deepEqual(readSnapshot(), { status: "missing" });
  });

  it("keeps the distance unit beside the answers, never inside them", () => {
    saveAnswers({ weeklyRunVolume: "10_20" }, 2, "mi");
    const raw = JSON.parse(store.get("strendex_ar_answers_v1")!);
    assert.equal(raw.runUnit, "mi");
    assert.deepEqual(raw.answers, { weeklyRunVolume: "10_20" });
    assert.deepEqual(loadAnswers(), { step: 2, answers: { weeklyRunVolume: "10_20" }, runUnit: "mi" });
  });

  it("reads answers saved before the unit existed, and ignores an unknown unit", () => {
    store.set("strendex_ar_answers_v1", JSON.stringify({ v: 1, step: 3, answers: { ageRange: "18_24" } }));
    assert.deepEqual(loadAnswers(), { step: 3, answers: { ageRange: "18_24" }, runUnit: null });
    store.set("strendex_ar_answers_v1", JSON.stringify({ v: 1, step: 2, answers: {}, runUnit: "furlong" }));
    assert.equal(loadAnswers()?.runUnit, null);
    clearAnswers();
    assert.equal(loadAnswers(), null);
  });
});

describe("analytics semantics", () => {
  it("'resume' still means answers were already saved when the page loaded", () => {
    const page = read("../app/athlete-review/page.tsx").replace(/\s+/g, " ");
    assert.match(page, /mode: resumedOnLoad\.current \? "resume" : "fresh"/);
    // Set only from storage on load, cleared when the athlete starts over.
    assert.equal(page.match(/resumedOnLoad\.current = true/g)?.length, 1);
  });
});
