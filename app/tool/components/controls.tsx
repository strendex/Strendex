// The small controls the calculator and its results share.

import type { ReactNode } from "react";

/** A row of options where one is chosen: units, sex, distance. Nothing chosen is allowed. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  labelledBy,
  label,
  describedBy,
  firstId,
  invalid = false,
  className = "",
}: {
  options: ReadonlyArray<{ value: T; text: ReactNode; label?: string }>;
  value: T | null;
  onChange: (next: T) => void;
  /** The visible label's id, or `label` when there is none. */
  labelledBy?: string;
  label?: string;
  describedBy?: string;
  /** An error about this control focuses its first option. */
  firstId?: string;
  invalid?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-label={label}
      aria-describedby={describedBy}
      data-invalid={invalid || undefined}
      className={`seg ${className}`}
    >
      {options.map((option, i) => (
        <button
          key={option.value}
          id={i === 0 ? firstId : undefined}
          type="button"
          aria-pressed={value === option.value}
          aria-label={option.label}
          onClick={() => onChange(option.value)}
        >
          {option.text}
        </button>
      ))}
    </div>
  );
}

export function Chevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ErrorMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <path d="M12 7.5v5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="16.5" r="1.1" fill="currentColor" />
    </svg>
  );
}

/** The message beside a field. */
export function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} className="field-error">
      <ErrorMark />
      <span>{message}</span>
    </p>
  );
}
