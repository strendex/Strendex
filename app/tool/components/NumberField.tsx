// One big number: label on the left, the number and its unit on the right.

import type { ReactNode } from "react";
import type { UnitSystem } from "@/lib/scoring/core";
import { FieldError } from "./controls";
import { UNIT_NAME, fieldId } from "./fields";

/** Coming back to a filled number replaces it. */
export const selectAll = (e: { currentTarget: HTMLInputElement }) => e.currentTarget.select();

export default function NumberField({
  field,
  label,
  note,
  unit,
  value,
  onChange,
  onLeave,
  error,
  invalid = Boolean(error),
  errorId = `${fieldId(field)}-error`,
  noteId,
  enterKeyHint,
  last = false,
  reps,
}: {
  field: string;
  label: string;
  /** Small text under the label. */
  note?: ReactNode;
  unit: UnitSystem;
  value: string;
  onChange: (v: string) => void;
  /** The field lost focus. */
  onLeave: () => void;
  error: string | null;
  /** Whether the problem is this number (not the reps beside it). */
  invalid?: boolean;
  errorId?: string;
  noteId?: string;
  enterKeyHint: "next" | "go";
  last?: boolean;
  /** The "× reps" box of a set. */
  reps?: ReactNode;
}) {
  const id = fieldId(field);
  return (
    <div data-field data-last={last || undefined} data-invalid={error ? true : undefined} className="field">
      <div className="field-row">
        <label htmlFor={id}>
          {label}
          <span className="sr-only"> in {UNIT_NAME[unit]}</span>
          {note ? <small id={noteId}>{note}</small> : null}
        </label>
        <span className="field-value" data-reps={reps ? true : undefined}>
          <input
            id={id}
            type="number"
            inputMode="decimal"
            enterKeyHint={enterKeyHint}
            autoComplete="off"
            placeholder="0"
            value={value}
            onFocus={selectAll}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onLeave}
            aria-invalid={invalid || undefined}
            aria-describedby={error ? errorId : undefined}
          />
          <span aria-hidden="true">{unit}</span>
          {reps}
        </span>
      </div>
      {error ? <FieldError id={errorId} message={error} /> : null}
    </div>
  );
}
