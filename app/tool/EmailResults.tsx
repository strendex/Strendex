"use client";

// "Email me my results", under a saved result. Optional: nothing on the page
// depends on it. The training-insights box below it is separate and never
// pre-ticked. `ph-no-capture` keeps PostHog's autocapture out of the whole
// card, so nothing typed or clicked here is recorded.

import Link from "next/link";
import { useState } from "react";

import Spinner from "@/components/Spinner";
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
    <div className="ph-no-capture rcard rcard-wide email-card" data-testid="email-results">
      <h3 className="tool-title email-title">Email me my results</h3>

      {sent ? (
        <p role="status" className="email-entry rounded-xl bg-elevated px-4 py-3 text-[15px]">
          Sent. Check your inbox in a minute (and your spam folder, just in case).
        </p>
      ) : (
        <form onSubmit={submit} noValidate className="contents">
          <div className="email-entry">
          <div className="flex flex-col gap-2.5 sm:flex-row">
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
              className="email-input"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "result-email-error" : undefined}
            />
            <button type="submit" disabled={sending} className="tool-btn tool-btn-quiet shrink-0">
              {sending ? <Spinner /> : null}
              {sending ? "Saving…" : "Save my results"}
            </button>
          </div>
          <p className="mt-2.5 text-sm text-subtle lg:text-[15px]">
            We’ll email you a link to your score card so you can come back to it anytime.
          </p>
          </div>

          <label className="tool-check email-tips">
            <input
              type="checkbox"
              name="marketing"
              checked={marketing}
              onChange={(e) => setMarketing(e.target.checked)}
              data-testid="marketing-consent"
            />
            <span>
              {MARKETING_CONSENT_LABEL}
              <small>{MARKETING_CONSENT_NOTE}</small>
            </span>
          </label>

          {error ? (
            <p id="result-email-error" role="alert" className="email-error text-[15px]">
              {error}
            </p>
          ) : null}
        </form>
      )}

      <p className="email-find text-sm text-subtle lg:text-[15px]">
        Saved results before?{" "}
        <Link href="/find-my-results" className="tool-tap underline underline-offset-4 hover:text-ink">
          Find my results
        </Link>
      </p>
    </div>
  );
}
