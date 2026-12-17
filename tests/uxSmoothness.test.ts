// The calculator's run-time boxes, the questionnaire's "next question", and
// haptics. The boxes are checked through the real parser and request builder.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { haptic } from "../lib/haptics";
import { nextUnanswered, visibleQuestions } from "../lib/athleteReview/questions";
import type { AssessmentAnswers } from "../lib/athleteReview/types";
import type { RunDistance } from "../lib/scoring/core";
import {
  EMPTY_RUN_TIME,
  boxesFor,
  boxesFromText,
  boxesToText,
  fitBoxes,
  isBoxFull,
} from "../lib/tool/runTimeBoxes";
import { buildScoreRequestDraft, parseRunTime, runTimeTooLong, submissionVisibility } from "../lib/tool/scoreSubmission";

const box = (h: string, m: string, s: string) => ({ h, m, s });

describe("run-time boxes", () => {
  it("3 miles and 5K are mm : ss; 10K, half and marathon have hours", () => {
    for (const d of ["3mi", "5k"] as const) assert.deepEqual(boxesFor(d), ["m", "s"]);
    for (const d of ["10k", "half", "marathon"] as const) assert.deepEqual(boxesFor(d), ["h", "m", "s"]);
  });

  it("combines the boxes into the text the parser has always read", () => {
    assert.equal(boxesToText(EMPTY_RUN_TIME), "");
    assert.equal(boxesToText(box("", "22", "30")), "22:30");
    assert.equal(boxesToText(box("", "22", "")), "22:00");
    assert.equal(boxesToText(box("", "09", "5")), "9:05");
    assert.equal(boxesToText(box("1", "45", "30")), "1:45:30");
    assert.equal(boxesToText(box("01", "5", "")), "1:05:00");
    assert.equal(boxesToText(box("0", "55", "10")), "0:55:10");
    assert.equal(boxesToText(box("2", "", "")), "2:00:00");
  });

  it("never corrects an impossible time", () => {
    for (const b of [box("", "22", "75"), box("1", "75", "00")]) assert.equal(parseRunTime(boxesToText(b)).ok, false);
  });

  it("fills the boxes from a pasted or shared time", () => {
    assert.deepEqual(boxesFromText("22:30", "5k"), box("", "22", "30"));
    assert.deepEqual(boxesFromText(" 1:45:30 ", "half"), box("1", "45", "30"));
    assert.deepEqual(boxesFromText("48:10", "10k"), box("", "48", "10"));
    assert.deepEqual(boxesFromText("2230", "5k"), box("", "22", "30"));
    assert.deepEqual(boxesFromText("14530", "marathon"), box("1", "45", "30"));
    assert.deepEqual(boxesFromText("1:05:00", "5k"), box("", "65", "00"));
    assert.deepEqual(boxesFromText("65:00", "10k"), box("1", "05", "00"));
    for (const text of ["", "fast", "22:3a", "1:2:3:4", "-5:00"]) assert.equal(boxesFromText(text, "5k"), null, text);
  });

  it("keeps the same time when the distance changes", () => {
    assert.deepEqual(fitBoxes(box("1", "10", "05"), "5k"), box("", "70", "05"));
    assert.deepEqual(fitBoxes(box("", "70", "05"), "10k"), box("1", "10", "05"));
    assert.deepEqual(fitBoxes(box("", "22", "30"), "half"), box("", "22", "30"));
    assert.deepEqual(fitBoxes(EMPTY_RUN_TIME, "marathon"), EMPTY_RUN_TIME);
  });

  it("a time too long for mm : ss is kept and explained", () => {
    const pasted = boxesFromText("1:45:30", "5k");
    assert.deepEqual(pasted, box("", "105", "30"));
    const parsed = parseRunTime(boxesToText(pasted!));
    assert.ok(parsed.ok);
    assert.equal(runTimeTooLong(parsed.seconds, "5k"), "Enter a time under 100 minutes.");
    assert.equal(runTimeTooLong(5999, "5k"), null);
    assert.equal(runTimeTooLong(parsed.seconds, "10k"), null);
  });

  it("moves on after two digits, or one hour digit nothing could follow", () => {
    for (const b of ["h", "m", "s"] as const) assert.equal(isBoxFull(b, "22", "half"), true);
    assert.equal(isBoxFull("m", "9", "5k"), false);
    assert.equal(isBoxFull("h", "1", "half"), true);
    assert.equal(isBoxFull("h", "0", "half"), false);
    assert.equal(isBoxFull("h", "1", "marathon"), false);
    assert.equal(isBoxFull("h", "3", "marathon"), true);
  });

  it("sends scoring the same seconds as before", () => {
    const cases: Array<[RunDistance, ReturnType<typeof box>, number]> = [
      ["5k", box("", "22", "30"), 1350],
      ["5k", box("", "99", "59"), 5999],
      ["10k", box("1", "05", "09"), 3909],
      ["half", box("1", "45", "30"), 6330],
      ["marathon", box("12", "00", "00"), 43200],
    ];
    for (const [runDistance, boxes, seconds] of cases) {
      const runTimeText = boxesToText(boxes);
      const parsed = parseRunTime(runTimeText);
      assert.ok(parsed.ok);
      const built = buildScoreRequestDraft({
        displayName: "",
        unitSystem: "lb",
        sex: "male",
        bodyweight: "195",
        bench: "275",
        squat: "365",
        deadlift: "425",
        runDistance,
        runSeconds: parsed.seconds,
        runTimeText,
        visibility: submissionVisibility(false),
      });
      assert.ok(built.ok, runTimeText);
      assert.equal(built.draft.run_seconds, seconds);
    }
  });
});

describe("next unanswered question", () => {
  const ids = visibleQuestions(1, {}).map((q) => q.id);

  it("is the next one down, skips answered ones, and is none after the last", () => {
    assert.equal(nextUnanswered(1, {}, ids[0])?.id, ids[1]);
    const second = visibleQuestions(1, {})[1];
    const value = second.kind === "count" ? 3 : second.options?.[0].value;
    const answers = { [ids[1]]: value } as Partial<AssessmentAnswers>;
    const expected = visibleQuestions(1, answers).filter((q) => q.id !== ids[0] && q.id !== ids[1])[0];
    assert.equal(nextUnanswered(1, answers, ids[0])?.id, expected?.id);
    assert.equal(nextUnanswered(1, {}, ids[ids.length - 1]), null);
  });

  it("includes a question the answer has just revealed", () => {
    const shown = visibleQuestions(3, { primaryGoal: "raise_score" }).map((q) => q.id);
    assert.ok(shown.includes("targetHybridScore"));
    const before = shown[shown.indexOf("targetHybridScore") - 1];
    assert.equal(nextUnanswered(3, { primaryGoal: "raise_score" }, before)?.id, "targetHybridScore");
  });
});

describe("haptics", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const setNavigator = (value: unknown) => Object.defineProperty(globalThis, "navigator", { value, configurable: true });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
  });

  it("uses the agreed patterns", () => {
    const calls: unknown[] = [];
    setNavigator({ vibrate: (p: unknown) => calls.push(p) });
    haptic("continue");
    haptic("score");
    haptic("report");
    assert.deepEqual(calls, [10, [12, 40, 12], 15]);
  });

  it("is silent where vibration is missing or blocked", () => {
    setNavigator({});
    haptic("score");
    setNavigator({
      vibrate: () => {
        throw new Error("blocked");
      },
    });
    haptic("score");
  });
});
