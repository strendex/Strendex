"use client";

// Section G — context, the server-owned disclaimer and actions. Printing uses
// the browser's own print / save-as-PDF; the print stylesheet lives in
// app/globals.css under body:has(.blueprint-report).

import Link from "next/link";
import type { AthleteReviewReport } from "@/lib/athleteReview/types";
import { ORDER_COOKIE_DAYS } from "@/lib/site";
import { FOCUS_RING, PRIMARY_BUTTON, SECONDARY_BUTTON } from "../primitives";
import SavedLinkBox from "../SavedLinkBox";

/** Where a paid Blueprint opens, with or without a saved link. */
export function accessNote(hasSavedLink: boolean): string {
  return hasSavedLink
    ? `This Blueprint opens in this browser, and from your saved Blueprint link in any browser. Without the link, clearing your browser data, or ${ORDER_COOKIE_DAYS} days without opening it, removes access here. Print it or save it as a PDF to keep a copy.`
    : `This Blueprint opens only in this browser. Clearing your browser data, or ${ORDER_COOKIE_DAYS} days without opening it, removes access. Print it or save it as a PDF to keep a copy.`;
}

export default function ReportActions({
  report,
  onRetake,
  savedLink,
}: {
  report: AthleteReviewReport;
  /** Omitted for a paid report: retaking would mean buying another one. */
  onRetake?: () => void;
  /** The order's saved link, when the server gave one. */
  savedLink?: string;
}) {
  return (
    <footer className="border-t border-white/10 pb-4 pt-8">
      <p className="text-[13px] leading-relaxed text-white/55">{report.confidenceNote}</p>
      <p className="mt-3 text-xs leading-relaxed text-white/40">
        {report.disclaimer}{" "}
        <Link
          href="/methodology"
          className={`rounded text-white/60 underline underline-offset-4 hover:text-white ${FOCUS_RING}`}
        >
          Read the methodology
        </Link>
      </p>

      <div data-print-hide>
        {savedLink ? <SavedLinkBox link={savedLink} className="mt-6" /> : null}
        <p className="mt-6 text-[13px] leading-relaxed text-white/55">{accessNote(Boolean(savedLink))}</p>
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-2">
          <button type="button" onClick={() => window.print()} className={`${PRIMARY_BUTTON} sm:flex-1`}>
            Print or save as PDF
          </button>
          <Link href="/tool" className={`${SECONDARY_BUTTON} sm:flex-1`}>
            Back to my Hybrid Score
          </Link>
        </div>
        {onRetake ? (
          <div className="mt-2 text-center sm:text-left">
            <button
              type="button"
              onClick={onRetake}
              className={`h-11 rounded-lg px-2 text-[13px] font-medium text-white/55 underline-offset-4 transition hover:text-white hover:underline ${FOCUS_RING}`}
            >
              Retake assessment
            </button>
          </div>
        ) : null}
      </div>
    </footer>
  );
}
