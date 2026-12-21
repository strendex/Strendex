"use client";

// "Email me my results", under a saved result. Optional: nothing on the page
// depends on it. The training-insights box below it is separate and never
// pre-ticked. `ph-no-capture` keeps PostHog's autocapture out of the whole
// card, so nothing typed or clicked here is recorded.

import Link from "next/link";
import { useState } from "react";

import Spinner from "@/components/Spinner";
import { BUTTON_SECONDARY, EMAIL_INPUT } from "@/components/email/styles";
import { emailFormError, postEmailForm } from "@/lib/email/client";
import { EMAIL_MAX_LENGTH, MARKETING_CONSENT_LABEL, MARKETING_CONSENT_NOTE, normalizeEmail } from "@/lib/email/consent";

type Props = {
  resultId: string;
  /** From POST /api/score (or an opened link): proves this browser may email this result. */
  emailKey: string;
};

export default function EmailResults({ resultId, emailKey }: Props) {
  const [email, setEmail] = useState("");
  const [marketing, setMarketing] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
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
    const { state } = await postEmailForm("/api/email/results", {
      resultId,
      key: emailKey,
      email,
      marketing,
      source: "/tool",
    });
    setSending(false);
    if (state === "accepted") {
      setSent(true);
      setEmail("");
    } else {
      setError(emailFormError(state));
    }
  }

  return (
    <div className="ph-no-capture rounded-2xl border border-white/10 bg-black/30 p-5" data-testid="email-results">
      <div className="type-h3 text-white">Email me my results</div>

      {sent ? (
        <p role="status" className="mt-4 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white/80">
          Sent. Check your inbox in a minute (and your spam folder, just in case).
        </p>
      ) : (
        <form onSubmit={submit} noValidate className="mt-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="result-email" className="sr-only">
              Email address
            </label>
            <input
              id="result-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={EMAIL_MAX_LENGTH}
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={EMAIL_INPUT}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "result-email-error" : undefined}
            />
            <button type="submit" disabled={sending} className={`${BUTTON_SECONDARY} w-full shrink-0 sm:w-auto`}>
              {sending ? <Spinner /> : null}
              {sending ? "Saving…" : "Save my results"}
            </button>
          </div>
          <p className="mt-2 text-sm text-white/60">
            We’ll email you a link to your score card so you can come back to it anytime.
          </p>

          <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 hover:bg-white/[0.05] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/70">
            <input
              type="checkbox"
              name="marketing"
              checked={marketing}
              onChange={(e) => setMarketing(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-white outline-none"
              data-testid="marketing-consent"
            />
            <span>
              <span className="block text-sm font-semibold text-white">{MARKETING_CONSENT_LABEL}</span>
              <span className="mt-1 block text-xs text-white/55">{MARKETING_CONSENT_NOTE}</span>
            </span>
          </label>

          {error ? (
            <p id="result-email-error" role="alert" className="mt-3 text-sm text-white/80">
              {error}
            </p>
          ) : null}
        </form>
      )}

      <p className="mt-4 text-xs text-white/50">
        Saved results before?{" "}
        <Link href="/find-my-results" className="underline underline-offset-2 hover:text-white/80">
          Find my results
        </Link>
      </p>
    </div>
  );
}
