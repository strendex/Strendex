// The plain statements an athlete sees before paying: what the plan assumes, the
// symptoms warning, the paywall's tick boxes, and the stop for anyone under 16.
// Every word is in lib/athleteReview/safetyCopy.ts and confirmations.ts.

import type { Confirmation, ConfirmationId } from "@/lib/athleteReview/confirmations";
import { ASSUMPTIONS, SYMPTOMS, UNDER_16 } from "@/lib/athleteReview/safetyCopy";
import { FOCUS_RING } from "./primitives";

/** On the check screen, directly above Continue: everyone passes it before the paywall. */
export function PlanAssumptions({ className = "" }: { className?: string }) {
  return (
    <section
      aria-labelledby="plan-assumptions"
      className={`rounded-2xl border border-white/20 bg-[#16191F] p-5 text-sm leading-relaxed text-white/85 ${className}`}
    >
      <h2 id="plan-assumptions" className="text-base font-semibold text-white">
        {ASSUMPTIONS.title}
      </h2>
      <ul className="mt-2 list-disc space-y-2 pl-5">
        {ASSUMPTIONS.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p className="mt-3">{ASSUMPTIONS.close}</p>
      <p className="mt-4 border-t border-white/10 pt-4">
        <strong className="font-semibold text-white">{SYMPTOMS.lead}</strong> {SYMPTOMS.rest}
      </p>
    </section>
  );
}

export const confirmationDomId = (id: ConfirmationId) => `confirm-${id}`;

/** One tick box the buyer must tick, with its error once payment was pressed without it. */
export function ConfirmationBox({
  confirmation,
  checked,
  error,
  disabled,
  onChange,
}: {
  confirmation: Confirmation;
  checked: boolean;
  error: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = confirmationDomId(confirmation.id);
  // The box's words say whether the buyer reported an injury, an equipment
  // limit or their age, so autocapture must not record clicks on it.
  return (
    <div className="ph-no-capture">
      <label
        htmlFor={id}
        className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 text-sm leading-snug text-white/85 ${
          error ? "border-white/70" : "border-white/15"
        }`}
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-invalid={error || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => onChange(e.target.checked)}
          className={`mt-px h-5 w-5 shrink-0 rounded accent-white ${FOCUS_RING}`}
        />
        <span>{confirmation.text}</span>
      </label>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-xs font-medium text-white">
          {confirmation.missing}
        </p>
      ) : null}
    </div>
  );
}

/** In place of the rest of the questionnaire for someone under 16. */
export function Under16Notice() {
  return (
    <div role="status" className="rounded-2xl border border-white/15 bg-[#16191F] p-5">
      <h2 className="text-base font-semibold text-white">{UNDER_16.title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-white/80">{UNDER_16.body}</p>
    </div>
  );
}
