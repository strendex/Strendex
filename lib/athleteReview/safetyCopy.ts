// What the plan assumes about the athlete, and the symptoms warning everyone
// sees. Fixed text, approved by the owner: the same words on the check screen,
// the paywall, the intro and the report, and never written or changed by AI.
// Pure constants. Nothing here may hint at a price: most of it shows before the
// paywall.

export const BARBELL_LINE = "For barbell training and running.";

export const ASSUMPTIONS = {
  title: "What this plan assumes",
  items: [
    "You have a barbell, plates, a squat rack and a bench. There are no dumbbell, machine or bodyweight versions.",
    "You can safely bench press, squat, deadlift and run. The lifting is not adapted to injuries or movement limitations.",
  ],
  close: "If either isn’t true for you, this plan isn’t right for you yet.",
} as const;

export const PAYWALL_ASSUMPTIONS =
  "Needs a barbell, plates, a squat rack and a bench. Not adapted to injuries.";

/** For everyone, whatever they answered. Matches section 7 of the Terms. */
export const SYMPTOMS = {
  lead: "Stop and get medical help right away",
  rest: "if you have chest pain, faintness or unusual shortness of breath while training. If you’ve ever had any of these during exercise, see a doctor before you start.",
} as const;

/** On the report, only for an athlete who chose "Injury or movement limitation". */
export const INJURY_NOTE = {
  lead: "Your lifting has not been adapted to your injury.",
  rest: "Your runs start gently, but the lifts are the same as in any other plan. Check with a doctor or physiotherapist before you start, and leave out anything they’ve told you to avoid.",
} as const;

/** Under the limiter question, when that answer is chosen. */
export const LIMITER_NOTICES = {
  injury:
    "We can’t adapt your plan to an injury yet. Choosing this makes your running gentler. Your lifting stays the same.",
  equipment:
    "We can’t adapt your plan to limited equipment yet. It needs a barbell, plates, a squat rack and a bench.",
} as const;

/** Shown instead of the questionnaire to someone who says they are under 16. */
export const UNDER_16 = {
  title: "You’ll need to be 16 first",
  body: "Thanks for being honest. Strendex is for people aged 16 and over, so we can’t build you a plan yet. We’d love to see you back when you’re 16.",
} as const;
