"use client";

// "Save your Blueprint link": shown after payment, only when the server gave a
// link (BLUEPRINT_LINK_SECRET is set). Copy only: the link opens this order in
// any browser, so it is never sent anywhere from here.

import { useRef, useState } from "react";
import { FOCUS_RING } from "./primitives";

export const SAVED_LINK_WARNING = "Anyone with this link can open your Blueprint. Keep it private.";

export default function SavedLinkBox({ link, className = "" }: { link: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<"yes" | "select" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      // No clipboard access: select the link so it can be copied by hand.
      input.current?.select();
      setCopied("select");
    }
  }

  return (
    <section
      aria-labelledby="saved-link-title"
      data-print-hide
      className={`rounded-2xl border border-white/10 bg-white/[0.02] p-5 text-left ${className}`}
    >
      <h2 id="saved-link-title" className="text-[15px] font-semibold text-white">
        Save your Blueprint link
      </h2>
      <p className="mt-1 text-[13px] leading-relaxed text-white/60">
        Open your Blueprint in any browser or on another device.
      </p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="saved-link" className="sr-only">
          Your Blueprint link
        </label>
        <input
          ref={input}
          id="saved-link"
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className={`h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 text-[13px] text-white/80 ${FOCUS_RING}`}
        />
        <button
          type="button"
          onClick={copy}
          className={`inline-flex h-11 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/[0.03] px-5 text-[15px] font-semibold text-white transition hover:bg-white/[0.06] ${FOCUS_RING}`}
        >
          {copied === "yes" ? "Copied" : "Copy link"}
        </button>
      </div>
      <p aria-live="polite" className="mt-2 min-h-4 text-[12px] text-white/55">
        {copied === "yes" ? "Link copied." : copied === "select" ? "Link selected. Copy it to save it." : ""}
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-white/75">{SAVED_LINK_WARNING}</p>
    </section>
  );
}
