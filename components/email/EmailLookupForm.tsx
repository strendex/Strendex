"use client";

// "Find my results" and "Lost your plan?". After any well-formed request the
// page shows the same message, whether or not we know the address, so it can't
// be used to find out who uses Strendex. `ph-no-capture` keeps PostHog's
// autocapture out of the form.

import { useState } from "react";

import Spinner from "@/components/Spinner";
import { emailFormError, postEmailForm } from "@/lib/email/client";
import { EMAIL_MAX_LENGTH, normalizeEmail } from "@/lib/email/consent";

import { BUTTON_PRIMARY, EMAIL_INPUT } from "./styles";

type Props = {
  endpoint: "/api/email/find-results" | "/api/email/lost-plan";
  submitLabel: string;
  /** Shown after every accepted request. */
  doneMessage: string;
};

export default function EmailLookupForm({ endpoint, submitLabel, doneMessage }: Props) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    if (!normalizeEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    setSending(true);
    setError(null);
    const { state } = await postEmailForm(endpoint, { email });
    setSending(false);
    if (state === "accepted") {
      setDone(true);
      setEmail("");
    } else {
      setError(emailFormError(state));
    }
  }

  if (done) {
    return (
      <div className="ph-no-capture mt-6" role="status">
        <p className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-base text-white">{doneMessage}</p>
        <p className="mt-3 text-sm text-white/55">
          It can take a minute to arrive. Check your spam folder too. Nothing there? Make sure you used the same email
          address as before.
        </p>
        <button
          type="button"
          onClick={() => setDone(false)}
          className="mt-4 text-sm text-white/60 underline underline-offset-2 hover:text-white"
        >
          Try another email
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="ph-no-capture mt-6">
      <label htmlFor="lookup-email" className="block text-sm font-medium text-white/70">
        Email address
      </label>
      <input
        id="lookup-email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={EMAIL_MAX_LENGTH}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className={`${EMAIL_INPUT} mt-2`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "lookup-email-error" : undefined}
      />
      {error ? (
        <p id="lookup-email-error" role="alert" className="mt-3 text-sm text-white/80">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={sending} className={`${BUTTON_PRIMARY} mt-4`}>
        {sending ? <Spinner /> : null}
        {sending ? "Sending…" : submitLabel}
      </button>
    </form>
  );
}
