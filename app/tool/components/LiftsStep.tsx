// Step 2: bench, squat and deadlift, each as a max or as a set of weight × reps.

import { REPS_TOO_HIGH_MESSAGE, parseReps } from "@/lib/scoring/oneRepMax";
import type { UnitSystem } from "@/lib/scoring/core";
import { LIFTS, type Lift } from "@/lib/tool/stepCheck";
import { LIFT_LABEL, fieldId } from "./fields";
import NumberField, { selectAll } from "./NumberField";

export type LiftMode = "max" | "reps";

export type LiftEntry = {
  mode: LiftMode;
  /** The max, or the set's weight. */
  weight: string;
  reps: string;
  /** The max this lift is scored with; "" until there is one. */
  max: string;
  error: string | null;
  repsError: string | null;
};

export default function LiftsStep({
  unit,
  lifts,
  onWeight,
  onReps,
  onLeave,
  pickerOpen,
  onPicker,
  onMode,
  total,
}: {
  unit: UnitSystem;
  lifts: Record<Lift, LiftEntry>;
  onWeight: (lift: Lift, v: string) => void;
  onReps: (lift: Lift, v: string) => void;
  /** Focus left one of this lift's boxes. */
  onLeave: (lift: Lift) => void;
  /** "Don't know your max?" shows which lifts are entered as weight × reps. */
  pickerOpen: boolean;
  onPicker: () => void;
  onMode: (lift: Lift, mode: LiftMode) => void;
  /** Total and total ÷ bodyweight, once every lift has a max. */
  total: { weight: string; ratio: string | null } | null;
}) {
  return (
    <>
      {LIFTS.map((lift) => (
        <LiftField
          key={lift}
          lift={lift}
          unit={unit}
          entry={lifts[lift]}
          onWeight={(v) => onWeight(lift, v)}
          onReps={(v) => onReps(lift, v)}
          onLeave={() => onLeave(lift)}
        />
      ))}

      <div className="lift-extra">
        <button
          type="button"
          className="tool-link tool-tap"
          aria-expanded={pickerOpen}
          aria-controls="reps-picker"
          onClick={onPicker}
        >
          Don’t know your max?
        </button>
        {total ? (
          <span>
            {total.weight} {unit}
            <span className="hidden lg:inline"> total</span>
            {total.ratio ? (
              <>
                , {total.ratio} × <span className="lg:hidden">BW</span>
                <span className="hidden lg:inline">bodyweight</span>
              </>
            ) : null}
          </span>
        ) : null}
      </div>

      {pickerOpen ? (
        <div id="reps-picker" role="group" aria-labelledby="reps-picker-label" className="lift-picker">
          <span id="reps-picker-label">
            <span className="hidden lg:inline">Enter as weight</span>
            <span className="lg:hidden">Weight</span> × reps:
          </span>
          {LIFTS.map((lift) => {
            const picked = lifts[lift].mode === "reps";
            return (
              <button
                key={lift}
                type="button"
                aria-pressed={picked}
                onClick={() => onMode(lift, picked ? "max" : "reps")}
              >
                {LIFT_LABEL[lift]}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

/**
 * One lift. As a set, the weight keeps the lift's own field id, so a range
 * error on the estimated max points at the weight that was typed.
 */
function LiftField({
  lift,
  unit,
  entry,
  onWeight,
  onReps,
  onLeave,
}: {
  lift: Lift;
  unit: UnitSystem;
  entry: LiftEntry;
  onWeight: (v: string) => void;
  onReps: (v: string) => void;
  onLeave: () => void;
}) {
  const { mode, weight, reps, max, error, repsError } = entry;
  const repsId = fieldId(`${lift}_reps`);
  const inReps = mode === "reps";
  // Too many reps is said as soon as it is typed; other problems wait until the field is left.
  const typedReps = inReps && reps.trim() ? parseReps(reps) : null;
  const liveRepsError = typedReps && !typedReps.ok && typedReps.message === REPS_TOO_HIGH_MESSAGE ? typedReps.message : null;
  const repsProblem = repsError ?? liveRepsError;
  const shownError = repsProblem ?? error;
  const errorId = `${repsProblem ? repsId : fieldId(lift)}-error`;
  const lastField = lift === "deadlift";

  return (
    <NumberField
      field={lift}
      label={inReps ? `${LIFT_LABEL[lift]} weight` : LIFT_LABEL[lift]}
      note={
        inReps && max && !shownError ? (
          <>
            <span className="lg:hidden">Est.</span>
            <span className="hidden lg:inline">Estimated</span> max: {max} {unit}
          </>
        ) : null
      }
      unit={unit}
      value={weight}
      onChange={onWeight}
      onLeave={onLeave}
      error={shownError}
      invalid={Boolean(error) && !repsProblem}
      errorId={errorId}
      enterKeyHint={lastField && !inReps ? "go" : "next"}
      reps={
        inReps ? (
          <>
            <span aria-hidden="true">×</span>
            <input
              id={repsId}
              type="number"
              inputMode="numeric"
              className="field-reps"
              enterKeyHint={lastField ? "go" : "next"}
              autoComplete="off"
              min={1}
              max={10}
              step={1}
              placeholder="0"
              aria-label={`${LIFT_LABEL[lift]} reps (1–10)`}
              value={reps}
              onFocus={selectAll}
              onChange={(e) => onReps(e.target.value)}
              onBlur={onLeave}
              aria-invalid={repsProblem ? true : undefined}
              aria-describedby={shownError ? errorId : undefined}
            />
            <span aria-hidden="true">reps</span>
          </>
        ) : null
      }
    />
  );
}
