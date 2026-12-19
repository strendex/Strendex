// Above week 1: the symptoms warning for everyone, and, for an athlete who
// reported an injury, that the lifting is not adapted to it. Fixed text.

import { INJURY_NOTE, SYMPTOMS } from "@/lib/athleteReview/safetyCopy";
import { C } from "./styles";

export function SafetyNotes({ injury }: { injury: boolean }) {
  return (
    <div role="note" aria-label="Before you start" className={`${C.panelFlat} flex flex-col gap-3 p-5 sm:p-6 ${C.text14}`}>
      {injury ? (
        <p className="m-0">
          <strong className="font-semibold text-[var(--bp-ink)]">{INJURY_NOTE.lead}</strong> {INJURY_NOTE.rest}
        </p>
      ) : null}
      <p className="m-0">
        <strong className="font-semibold text-[var(--bp-ink)]">{SYMPTOMS.lead}</strong> {SYMPTOMS.rest}
      </p>
    </div>
  );
}
