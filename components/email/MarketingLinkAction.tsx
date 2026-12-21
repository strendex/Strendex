"use client";

// The page an email's "Manage email preferences" or "Yes, send me training
// insights" link opens. It reads the key from the fragment, removes it from the
// address bar, and records the choice: no login. Unsubscribing happens on
// opening, so it is one click from the email.

import Link from "next/link";
import { useEffect, useState } from "react";

import { postEmailForm, readContactFragment } from "@/lib/email/client";
import { CONTACT_EMAIL } from "@/lib/site";

type Action = "unsubscribe" | "confirm";
type View = "working" | "done" | "invalid" | "rate_limited" | "unavailable";

const ENDPOINT: Record<Action, string> = { unsubscribe: "/api/email/unsubscribe", confirm: "/api/email/confirm" };

export default function MarketingLinkAction({ action }: { action: Action }) {
  const [view, setView] = useState<View>("working");
  const [marketing, setMarketing] = useState<string | null>(null);

  useEffect(() => {
    const link = readContactFragment(window.location.hash);
    window.history.replaceState(window.history.state, "", window.location.pathname);
    let cancelled = false;
    void (async () => {
      if (!link) {
        await Promise.resolve();
        if (!cancelled) setView("invalid");
        return;
      }
      const { state, payload } = await postEmailForm(ENDPOINT[action], link);
      if (cancelled) return;
      if (state === "ok") {
        setMarketing(typeof payload.marketing === "string" ? payload.marketing : null);
        setView("done");
      } else if (state === "rate_limited" || state === "unavailable") {
        setView(state);
      } else {
        setView("invalid");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [action]);

  let title: string;
  let message: string;
  if (view === "working") {
    title = action === "unsubscribe" ? "Updating your preferences…" : "Confirming…";
    message = "";
  } else if (view === "done" && action === "unsubscribe") {
    title = "You’re unsubscribed";
    message =
      "We won’t send you tips or Strendex updates. You’ll still get emails you ask for, like a link to your results or your Blueprint.";
  } else if (view === "done") {
    title = marketing === "subscribed" ? "You’re in" : "Nothing to confirm";
    message =
      marketing === "subscribed"
        ? "Thanks for confirming. We’ll send you tips to improve your Hybrid Score and occasional Strendex updates. Every email has a one-click unsubscribe link."
        : "This link no longer applies: you may have unsubscribed since. Nothing has changed.";
  } else if (view === "rate_limited") {
    title = "Please wait a moment";
    message = "Too many tries. Wait a minute, then open the link from your email again.";
  } else if (view === "unavailable") {
    title = "Something went wrong";
    message = "Check your connection, then open the link from your email again.";
  } else {
    title = "This link isn’t valid";
    message = `Open the link straight from your email. If it still doesn’t work, write to ${CONTACT_EMAIL} and we’ll update your preferences for you.`;
  }

  return (
    <div className="mx-auto w-full max-w-md text-center" role={view === "working" ? "status" : undefined}>
      <div className="type-label text-white/65">Email preferences</div>
      <h1 className="type-h1 mt-3 text-white">{title}</h1>
      {message ? <p className="mt-3 text-base text-white/60">{message}</p> : null}
      {view !== "working" ? (
        <p className="mt-8 text-sm text-white/50">
          <Link href="/" className="underline underline-offset-2 hover:text-white/80">
            Back to Strendex
          </Link>
          {" · "}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-white/80">
            Privacy Policy
          </Link>
        </p>
      ) : null}
    </div>
  );
}
