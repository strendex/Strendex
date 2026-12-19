// The boxes some buyers must tick on the paywall before paying. A tick is saved
// with the order's frozen answers. The browser asks and the server insists
// (saleCheck.ts). Pure module.
//
// validateAnswers allows a tick to be missing: orders sold before these existed
// have none, and must still be readable.

import type { AssessmentAnswers } from "./types";

export type ConfirmationId = "guardianAgrees" | "injuryAccepted" | "equipmentAccepted";

export type Confirmation = {
  id: ConfirmationId;
  when: (answers: Partial<AssessmentAnswers>) => boolean;
  text: string;
  /** Said when payment is pressed without the tick. */
  missing: string;
};

const TICK = "Tick this box to continue.";

export const CONFIRMATIONS: readonly Confirmation[] = [
  {
    id: "guardianAgrees",
    when: (a) => a.ageRange === "u18",
    text: "I’m 16 or 17. My parent or guardian agrees to this purchase and is paying with their own payment method.",
    missing: "A parent or guardian needs to agree first.",
  },
  {
    id: "injuryAccepted",
    when: (a) => a.mainConstraint === "injury",
    text: "I understand my lifting won’t be adapted to my injury.",
    missing: TICK,
  },
  {
    id: "equipmentAccepted",
    when: (a) => a.mainConstraint === "equipment",
    text: "I understand I need a barbell, plates, a squat rack and a bench.",
    missing: TICK,
  },
];

/** The boxes this athlete must tick. */
export function confirmationsFor(answers: Partial<AssessmentAnswers>): Confirmation[] {
  return CONFIRMATIONS.filter((c) => c.when(answers));
}
