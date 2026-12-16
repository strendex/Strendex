"use client";

// Small input primitives for the Performance Blueprint questionnaire.
//
// Choice groups follow the ARIA radio-group pattern: one tab stop per group,
// arrow keys move and select, Space/Enter selects. Selecting is never undone
// by a click or a key press on the chosen option; optional questions get an
// explicit "Clear" control instead (see AssessmentStep).

import { useEffect, type KeyboardEvent, type ReactNode } from "react";
import { DOCKED_BAR, dockedStyle, useKeyboardInset } from "@/components/KeyboardDock";
import { keepFieldVisible } from "@/lib/ui/screen";

export const FOCUS_RING =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E1014]";

/** The one lime action on a screen: 52px, full width on phones, 16px semibold. */
export const PRIMARY_BUTTON = `inline-flex h-[52px] w-full items-center justify-center rounded-[14px] bg-accent px-6 text-[16px] font-semibold text-[#0E1014] press hover:brightness-105 ${FOCUS_RING}`;

/** Supporting actions: outline, shorter than the primary. */
export const SECONDARY_BUTTON = `inline-flex h-11 items-center justify-center rounded-xl border border-white/12 bg-white/[0.03] px-5 text-base font-semibold text-white press hover:bg-white/[0.06] ${FOCUS_RING}`;

/** Small uppercase label style. Apply it to a heading where the label is one. */
export const KICKER_CLASS = "type-label text-white/45";

export function Kicker({ children }: { children: ReactNode }) {
  return <p className={KICKER_CLASS}>{children}</p>;
}

export function StepperHeader({
  step,
  kicker,
  title,
  sub,
}: {
  step: number;
  kicker: string;
  title: string;
  sub: string;
}) {
  return (
    <div>
      <div className="flex items-center justify-between text-xs font-medium text-white/50">
        <span className="type-label">{kicker}</span>
        <span className="tabular-nums">Step {step} of 5</span>
      </div>
      <div
        role="progressbar"
        aria-label="Blueprint questionnaire progress"
        aria-valuemin={1}
        aria-valuemax={5}
        aria-valuenow={step}
        aria-valuetext={`Step ${step} of 5: ${kicker}`}
        className="mt-2.5 flex gap-1.5"
      >
        {[1, 2, 3, 4, 5].map((s) => (
          <div
            key={s}
            className={`h-1 flex-1 rounded-full transition-colors duration-300 ${
              s <= step ? "bg-white/75" : "bg-white/10"
            }`}
          />
        ))}
      </div>
      <h1
        data-screen-heading
        tabIndex={-1}
        className="type-h3 mt-6 text-white outline-none"
      >
        {title}
      </h1>
      <p className="mt-1.5 text-sm leading-relaxed text-white/55">{sub}</p>
    </div>
  );
}

/** Ids for a question's label, helper and error, for aria wiring. */
export function questionIds(id: string) {
  return { label: `q-${id}-label`, help: `q-${id}-help`, error: `q-${id}-error` };
}

export type FieldA11y = {
  labelledBy: string;
  describedBy?: string;
  invalid: boolean;
};

export function QuestionShell({
  id,
  label,
  helper,
  error,
  aside,
  children,
}: {
  id: string;
  label: string;
  helper?: string;
  error?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const ids = questionIds(id);
  return (
    <div data-question={id} className="scroll-mt-28">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div id={ids.label} className="text-base font-semibold leading-snug text-white">
            {label}
          </div>
          {helper ? (
            <div id={ids.help} className="mt-1 text-xs leading-snug text-white/50">
              {helper}
            </div>
          ) : null}
        </div>
        {aside ? <div className="shrink-0">{aside}</div> : null}
      </div>
      <div className="mt-3">{children}</div>
      {error ? (
        <p id={ids.error} className="mt-2.5 flex items-center gap-2 text-xs font-medium text-white">
          <span
            aria-hidden="true"
            className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-white/60 text-xs leading-none"
          >
            !
          </span>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Arrow-key handling shared by every radio group: move focus and select. */
function onRadioKeyDown(
  e: KeyboardEvent<HTMLButtonElement>,
  index: number,
  count: number,
  select: (index: number) => void,
) {
  const keys: Record<string, number> = {
    ArrowDown: 1,
    ArrowRight: 1,
    ArrowUp: -1,
    ArrowLeft: -1,
  };
  let next: number | null = null;
  if (e.key in keys) next = (index + keys[e.key] + count) % count;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = count - 1;
  if (next === null) return;
  e.preventDefault();
  const radios = e.currentTarget
    .closest('[role="radiogroup"]')
    ?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  radios?.[next]?.focus();
  select(next);
}

/** Roving tab stop: the selected choice, or the first when none is. */
function tabStop(selectedIndex: number, index: number) {
  return (selectedIndex === -1 ? index === 0 : index === selectedIndex) ? 0 : -1;
}

function describedBy(a11y: FieldA11y) {
  return a11y.describedBy || undefined;
}

function CheckMark({ on, small = false }: { on: boolean; small?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid ${small ? "h-4 w-4" : "h-5 w-5"} shrink-0 place-items-center rounded-full border transition-colors ${
        on ? "border-white bg-white" : "border-white/20"
      }`}
    >
      {on ? (
        <svg viewBox="0 0 12 12" className="h-3 w-3 text-[#0E1014]" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M2.5 6.2 5 8.6l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : null}
    </span>
  );
}

export type ChoiceOption = { value: string; label: string; sublabel?: string };

export function OptionCards({
  a11y,
  options,
  value,
  compact = false,
  onChange,
  onPick,
}: {
  a11y: FieldA11y;
  options: ChoiceOption[];
  value: string | undefined;
  /** Short labels: two columns on phones as well. */
  compact?: boolean;
  onChange: (value: string | undefined) => void;
  /** Chosen with a tap or click, not with the keyboard. */
  onPick?: () => void;
}) {
  const selectedIndex = options.findIndex((o) => o.value === value);
  return (
    <div
      role="radiogroup"
      aria-labelledby={a11y.labelledBy}
      aria-describedby={describedBy(a11y)}
      aria-invalid={a11y.invalid || undefined}
      className={`grid gap-2 sm:grid-cols-2 ${compact ? "grid-cols-2" : "grid-cols-1"}`}
    >
      {options.map((opt, i) => {
        const selected = i === selectedIndex;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={tabStop(selectedIndex, i)}
            onClick={(e) => {
              onChange(opt.value);
              if (e.detail > 0) onPick?.();
            }}
            onKeyDown={(e) => onRadioKeyDown(e, i, options.length, (n) => onChange(options[n].value))}
            className={`flex min-h-[52px] items-center justify-between rounded-xl border py-3 text-left transition-colors ${
              compact ? "gap-2 px-3 sm:gap-3 sm:px-4" : "gap-3 px-4"
            } ${FOCUS_RING} ${
              selected
                ? "border-white/45 bg-white/[0.08]"
                : a11y.invalid
                  ? "border-white/30 bg-white/[0.02] hover:bg-white/[0.05]"
                  : "border-white/10 bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.05]"
            }`}
          >
            <span className="min-w-0">
              <span className={`block text-sm leading-snug ${selected ? "font-semibold text-white" : "text-white/80"}`}>
                {opt.label}
              </span>
              {opt.sublabel ? (
                <span className="mt-0.5 block text-xs leading-snug text-white/45">{opt.sublabel}</span>
              ) : null}
            </span>
            <CheckMark on={selected} small={compact} />
          </button>
        );
      })}
    </div>
  );
}

export function CountPicker({
  a11y,
  min,
  max,
  value,
  onChange,
  onPick,
}: {
  a11y: FieldA11y;
  min: number;
  max: number;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  /** Chosen with a tap or click, not with the keyboard. */
  onPick?: () => void;
}) {
  const counts: number[] = [];
  for (let i = min; i <= max; i++) counts.push(i);
  const selectedIndex = value === undefined ? -1 : counts.indexOf(value);
  return (
    <div
      role="radiogroup"
      aria-labelledby={a11y.labelledBy}
      aria-describedby={describedBy(a11y)}
      aria-invalid={a11y.invalid || undefined}
      className={`grid grid-cols-4 gap-2 ${counts.length > 7 ? "sm:grid-cols-8" : "sm:grid-cols-7"}`}
    >
      {counts.map((n, i) => {
        const selected = i === selectedIndex;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={tabStop(selectedIndex, i)}
            onClick={(e) => {
              onChange(n);
              if (e.detail > 0) onPick?.();
            }}
            onKeyDown={(e) => onRadioKeyDown(e, i, counts.length, (k) => onChange(counts[k]))}
            className={`h-12 rounded-xl border text-base tabular-nums transition-colors ${FOCUS_RING} ${
              selected
                ? "border-white bg-white font-semibold text-[#0E1014]"
                : a11y.invalid
                  ? "border-white/30 bg-white/[0.02] text-white/80 hover:bg-white/[0.05]"
                  : "border-white/10 bg-white/[0.02] text-white/80 hover:border-white/20 hover:bg-white/[0.05]"
            }`}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}

/** Intentional way to empty an optional choice question. */
export function ClearButton({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label={`Clear ${label.toLowerCase()}`}
      className={`-mr-2 h-11 rounded-lg px-2 text-xs font-medium text-white/55 underline-offset-4 transition hover:text-white hover:underline ${FOCUS_RING}`}
    >
      Clear
    </button>
  );
}

/** A two-way segmented switch, e.g. km / mi. Changes presentation only. */
export function SegmentedToggle<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const selectedIndex = options.findIndex((o) => o.value === value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-lg border border-white/20 bg-white/[0.03] p-0.5"
    >
      {options.map((opt, i) => {
        const selected = i === selectedIndex;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={tabStop(selectedIndex, i)}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => onRadioKeyDown(e, i, options.length, (n) => onChange(options[n].value))}
            className={`h-11 min-w-[52px] rounded-md px-3 text-sm font-semibold transition-colors ${FOCUS_RING} ${
              selected ? "bg-white text-[#0E1014]" : "text-white/60 hover:text-white"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

const FIELD = `w-full rounded-xl border bg-white/[0.02] px-4 py-3 text-base text-white placeholder-white/30 transition-colors focus:border-white/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40`;

function fieldBorder(invalid: boolean) {
  return invalid ? "border-white/40" : "border-white/10";
}

export function NumberField({
  a11y,
  value,
  min,
  max,
  placeholder,
  enterKeyHint,
  onChange,
}: {
  a11y: FieldA11y;
  value: number | undefined;
  min?: number;
  max?: number;
  placeholder?: string;
  enterKeyHint?: "next" | "go";
  onChange: (value: number | undefined) => void;
}) {
  return (
    <input
      type="number"
      inputMode="decimal"
      enterKeyHint={enterKeyHint}
      aria-labelledby={a11y.labelledBy}
      aria-describedby={describedBy(a11y)}
      aria-invalid={a11y.invalid || undefined}
      value={value ?? ""}
      min={min}
      max={max}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === "") {
          onChange(undefined);
          return;
        }
        const n = Number(raw);
        onChange(Number.isFinite(n) ? n : undefined);
      }}
      className={`${FIELD} ${fieldBorder(a11y.invalid)} sm:max-w-[240px]`}
    />
  );
}

export function ShortTextField({
  a11y,
  value,
  maxLength,
  placeholder,
  enterKeyHint,
  onChange,
}: {
  a11y: FieldA11y;
  value: string | undefined;
  maxLength: number;
  placeholder?: string;
  enterKeyHint?: "next" | "go";
  onChange: (value: string | undefined) => void;
}) {
  return (
    <input
      type="text"
      enterKeyHint={enterKeyHint}
      aria-labelledby={a11y.labelledBy}
      aria-describedby={describedBy(a11y)}
      aria-invalid={a11y.invalid || undefined}
      value={value ?? ""}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
      className={`${FIELD} ${fieldBorder(a11y.invalid)} sm:max-w-[240px]`}
    />
  );
}

export function LimitedTextArea({
  a11y,
  value,
  maxLength,
  placeholder,
  onChange,
}: {
  a11y: FieldA11y;
  value: string | undefined;
  maxLength: number;
  placeholder?: string;
  onChange: (value: string | undefined) => void;
}) {
  const used = value?.length ?? 0;
  return (
    <div>
      <textarea
        aria-labelledby={a11y.labelledBy}
        aria-describedby={describedBy(a11y)}
        value={value ?? ""}
        maxLength={maxLength}
        placeholder={placeholder}
        rows={4}
        onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
        className={`${FIELD} ${fieldBorder(false)} resize-none leading-relaxed`}
      />
      <div className="mt-1 text-right text-xs tabular-nums text-white/35" aria-hidden="true">
        {used}/{maxLength}
      </div>
    </div>
  );
}

/**
 * Back / Continue. Continue is never silently disabled: pressing it with
 * unanswered questions shows what is missing instead. On phones the bar sticks
 * to the bottom of the screen so the next step is always one tap away, and
 * sits above the on-screen keyboard, without Back, while typing.
 */
export function StepNavButtons({
  continueLabel = "Continue",
  status,
  onBack,
  onContinue,
}: {
  continueLabel?: string;
  /** Shown above the buttons and announced politely, e.g. what is missing. */
  status?: string;
  onBack: (() => void) | null;
  onContinue: () => void;
}) {
  const keyboard = useKeyboardInset();
  const docked = keyboard > 0;
  useEffect(() => {
    if (docked) keepFieldVisible(document.activeElement);
  }, [docked]);

  return (
    <>
    {/* The docked bar leaves the page; keep room to scroll the last field above it. */}
    {docked ? <div aria-hidden="true" className="h-44" /> : null}
    <div
      data-action-bar
      // Keep the field focused while Continue is pressed: its blur would undock
      // the button before the tap lands.
      onMouseDown={docked ? (e) => e.preventDefault() : undefined}
      className={`${
        docked
          ? `${DOCKED_BAR} pb-3`
          : "sticky bottom-0 -mx-4 mt-10 pb-[max(12px,env(safe-area-inset-bottom))] transition-none"
      } z-10 border-t border-white/[0.08] bg-[#0E1014] px-4 pt-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0`}
      style={dockedStyle(keyboard)}
    >
      <p aria-live="polite" className={`text-xs text-white/75 ${status ? "mb-3" : "sr-only"}`}>
        {status ?? ""}
      </p>
      {/* Phones: Continue full width, Back as a text button under it. */}
      <div className="flex flex-col gap-1 sm:flex-row-reverse sm:items-center sm:gap-2">
        <button type="button" onClick={onContinue} className={`${PRIMARY_BUTTON} sm:flex-1`}>
          {continueLabel}
        </button>
        {onBack && !docked ? (
          <button
            type="button"
            onClick={onBack}
            className={`h-11 rounded-xl px-4 text-base font-medium text-white/65 press hover:text-white sm:border sm:border-white/12 sm:bg-white/[0.03] sm:text-white sm:hover:bg-white/[0.06] ${FOCUS_RING}`}
          >
            Back
          </button>
        ) : null}
      </div>
    </div>
    </>
  );
}
