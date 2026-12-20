"use client";

// Reads the saved link from the URL fragment, removes it from the address bar,
// and asks the server to open that order in this browser. Every bad link gets
// the same "link not valid" page.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { claimSavedLink, parseSavedLink, type SavedLink } from "@/lib/athleteReview/savedLinkClient";
import { Kicker, SECONDARY_BUTTON } from "../components/primitives";

type View = "opening" | "invalid" | "rate_limited" | "unavailable";

export const LINK_NOT_VALID_TITLE = "This link isn’t valid";

export default function OpenSavedLink() {
  const router = useRouter();
  const [view, setView] = useState<View>("opening");
  const link = useRef<SavedLink | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function open() {
      if (tries === 0) {
        link.current = parseSavedLink(window.location.hash);
        // Keep the key out of the address bar and this page's history entry.
        window.history.replaceState(window.history.state, "", window.location.pathname);
      }
      const saved = link.current;
      if (!saved) {
        await Promise.resolve();
        if (!cancelled) setView("invalid");
        return;
      }
      const outcome = await claimSavedLink(saved);
      if (cancelled) return;
      if (outcome.kind === "opened") router.replace(`/athlete-review?order=${outcome.orderId}`);
      else setView(outcome.kind);
    }
    void open();
    return () => {
      cancelled = true;
    };
  }, [router, tries]);

  const retry = useCallback(() => {
    setView("opening");
    setTries((n) => n + 1);
  }, []);

  if (view === "opening") {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center text-center" role="status">
        <Kicker>Performance Blueprint</Kicker>
        <p className="mt-3 text-sm text-white/60">Opening your Blueprint…</p>
      </div>
    );
  }

  const copy = {
    invalid: {
      title: LINK_NOT_VALID_TITLE,
      message: "Check that you copied the whole link. If it still doesn’t open, contact us.",
    },
    rate_limited: { title: "Please wait a moment", message: "Too many tries. Wait a minute, then try again." },
    unavailable: { title: "We couldn’t open your Blueprint", message: "Check your connection and try again." },
  }[view];

  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center text-center">
      <div role="alert">
        <Kicker>Performance Blueprint</Kicker>
        <h1 className="type-h3 mt-3 text-white">{copy.title}</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-white/60">{copy.message}</p>
      </div>
      <div className="mt-6 w-full max-w-xs">
        {view === "invalid" ? (
          <>
            <Link href="/lost-your-plan" className={`${SECONDARY_BUTTON} w-full`}>
              Email me my Blueprint link
            </Link>
            <Link href="/" className="mt-4 inline-block text-sm text-white/60 underline underline-offset-2 hover:text-white">
              Back to Strendex
            </Link>
          </>
        ) : (
          <button type="button" onClick={retry} className={`${SECONDARY_BUTTON} w-full`}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
