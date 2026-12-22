// Names shared by the calculator's steps.

import type { RunDistance, UnitSystem } from "@/lib/scoring/core";
import type { Lift } from "@/lib/tool/stepCheck";

/** The element id of an input, by the name the validator uses for it. */
export const fieldId = (field: string) => `field-${field}`;

export const LIFT_LABEL: Record<Lift, string> = { bench: "Bench", squat: "Squat", deadlift: "Deadlift" };

export const UNIT_NAME: Record<UnitSystem, string> = { lb: "pounds", kg: "kilograms" };

export const DISTANCE_LABEL: Record<RunDistance, string> = {
  "3mi": "3 miles",
  "5k": "5K",
  "10k": "10K",
  half: "Half marathon",
  marathon: "Marathon",
};
