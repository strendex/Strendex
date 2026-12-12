// What the finished Performance Blueprint contains, in plain words. Pure
// constants with no imports, so client pages (the homepage among them) can show
// the list without pulling in anything else. Shown on the Blueprint intro, the
// paywall and the homepage Blueprint section.

export type BlueprintRow = { title: string; detail: string };

export const BLUEPRINT_DELIVERABLES: readonly BlueprintRow[] = [
  {
    title: "Every session for 8 weeks",
    detail: "Exact sets, reps and weights for every session.",
  },
  {
    title: "Run distances and paces",
    detail: "How far and how fast to run in every run session.",
  },
  {
    title: "How-to tips and warm-ups",
    detail: "A warm-up and coaching tips for each session.",
  },
  {
    title: "Recovery, and what to do when things go wrong",
    detail: "How to recover, and what to change if you miss a session or feel run down.",
  },
  {
    title: "A week 8 retest",
    detail: "What to retest in week 8, and how to test it.",
  },
];
