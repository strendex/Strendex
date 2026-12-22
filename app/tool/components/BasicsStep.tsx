// Step 1: sex, bodyweight and an optional display name.

import type { Sex, UnitSystem } from "@/lib/scoring/core";
import { FieldError, Segmented } from "./controls";
import { fieldId } from "./fields";
import NumberField from "./NumberField";

const SEXES = [
  { value: "male", text: "Male" },
  { value: "female", text: "Female" },
] as const;

export default function BasicsStep({
  unit,
  sex,
  onSex,
  sexError,
  weight,
  onWeight,
  onWeightLeave,
  weightError,
  name,
  onName,
  nameHint,
  nameError,
}: {
  unit: UnitSystem;
  /** Nothing is chosen to begin with. */
  sex: Sex | null;
  onSex: (v: Sex) => void;
  sexError: string | null;
  weight: string;
  onWeight: (v: string) => void;
  onWeightLeave: () => void;
  weightError: string | null;
  name: string;
  onName: (v: string) => void;
  nameHint: string;
  nameError: string | null;
}) {
  const sexId = fieldId("sex");
  const nameId = fieldId("display_name");
  return (
    <>
      <div data-field data-invalid={sexError ? true : undefined} className="field">
        <div className="field-row">
          <span id={`${sexId}-label`}>Sex</span>
          <Segmented
            options={SEXES}
            value={sex}
            onChange={onSex}
            labelledBy={`${sexId}-label`}
            describedBy={sexError ? `${sexId}-error` : undefined}
            firstId={sexId}
            invalid={Boolean(sexError)}
          />
        </div>
        {sexError ? <FieldError id={`${sexId}-error`} message={sexError} /> : null}
      </div>

      <NumberField
        field="bodyweight"
        label="Bodyweight"
        unit={unit}
        value={weight}
        onChange={onWeight}
        onLeave={onWeightLeave}
        error={weightError}
        enterKeyHint="next"
      />

      <div data-field data-last data-invalid={nameError ? true : undefined} className="field">
        <div className="field-row">
          <label htmlFor={nameId}>
            Display name (optional)
            <small>{nameHint}</small>
          </label>
          <span className="field-value">
            <input
              id={nameId}
              type="text"
              className="field-name"
              enterKeyHint="go"
              autoComplete="off"
              placeholder="Your name"
              maxLength={24}
              value={name}
              onChange={(e) => onName(e.target.value)}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? `${nameId}-error` : undefined}
            />
          </span>
        </div>
        {nameError ? <FieldError id={`${nameId}-error`} message={nameError} /> : null}
      </div>
    </>
  );
}
