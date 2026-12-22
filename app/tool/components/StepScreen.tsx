// The frame every step sits in: photo, progress, title, the step's fields, and
// the buttons. Phones: photo on top, form below. Desktop: photo left, form right.

import type { ReactNode, Ref } from "react";
import KeyboardDock from "@/components/KeyboardDock";
import Spinner from "@/components/Spinner";
import type { StepNumber } from "@/lib/tool/stepCheck";
import type { UnitSystem } from "@/lib/scoring/core";
import { Segmented } from "./controls";
import { UNIT_NAME } from "./fields";
import StepPhotos from "./StepPhotos";

const STEP_COPY: Record<StepNumber, { title: string; sub: string }> = {
  1: { title: "Your basics", sub: "Bodyweight is used to scale your lifts." },
  2: { title: "Your lifts", sub: "Your best recent bench, squat and deadlift." },
  3: { title: "Your run", sub: "Pick the distance you ran and enter your time." },
};

const UNITS = [
  { value: "lb", text: "lb", label: UNIT_NAME.lb },
  { value: "kg", text: "kg", label: UNIT_NAME.kg },
] as const;

export default function StepScreen({
  step,
  typing,
  headingRef,
  headingDescribedBy,
  unit,
  onUnit,
  children,
}: {
  step: StepNumber;
  /** The on-screen keyboard is in use: the photo folds away. */
  typing: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  headingDescribedBy?: string;
  unit: UnitSystem;
  onUnit: (next: UnitSystem) => void;
  children: ReactNode;
}) {
  return (
    <section className="steps" data-typing={typing} data-screen-top aria-labelledby="step-title">
      <StepPhotos step={step} />
      <div className="steps-body">
        <div className="steps-panel">
          <h1 className="sr-only">Get your Hybrid Score</h1>
          <div aria-hidden="true" className="steps-progress">
            {[1, 2, 3].map((n) => (
              <i key={n} data-done={n <= step} />
            ))}
          </div>
          <p className="sr-only">Step {step} of 3</p>
          <div
            key={step}
            className="steps-form"
            // While typing, pressing a button leaves the field focused: its blur
            // would unfold the photo and move the button away before the tap lands.
            onMouseDown={
              typing ? (e) => (e.target as Element).closest("button") && e.preventDefault() : undefined
            }
          >
            <div className="steps-head">
              <h2
                id="step-title"
                ref={headingRef}
                tabIndex={-1}
                // Sent back to fix an entry: say what is wrong with it.
                aria-describedby={headingDescribedBy}
                className="tool-title"
              >
                {STEP_COPY[step].title}
              </h2>
              {step < 3 ? (
                <Segmented options={UNITS} value={unit} onChange={onUnit} label="Weight units" className="seg-unit" />
              ) : null}
            </div>
            <p className="steps-sub">{STEP_COPY[step].sub}</p>
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Back and the main button. The main button looks greyed out until the step is
 * ready, but can still be pressed: that shows what is missing, beside its field.
 */
export function StepButtons({
  label,
  ready,
  working = false,
  onBack,
  backDisabled = false,
}: {
  label: string;
  ready: boolean;
  working?: boolean;
  /** None on the first step. */
  onBack?: () => void;
  backDisabled?: boolean;
}) {
  return (
    <div className="steps-nav-space">
      <KeyboardDock>
        <div className="steps-nav">
          {onBack ? (
            <button
              type="button"
              aria-label="Back"
              disabled={backDisabled}
              onClick={onBack}
              className="tool-btn tool-btn-quiet steps-back"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="size-[22px] lg:hidden"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M15 5l-7 7 7 7" />
              </svg>
              <span className="hidden lg:inline">Back</span>
            </button>
          ) : null}
          <button
            type="submit"
            aria-disabled={!ready || working}
            aria-busy={working || undefined}
            className="tool-btn tool-btn-main"
          >
            {working ? <Spinner /> : null}
            {label}
          </button>
        </div>
      </KeyboardDock>
    </div>
  );
}
