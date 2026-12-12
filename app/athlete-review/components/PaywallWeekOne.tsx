"use client";

// Week 1 in the report's typeface. Loaded by PaywallScreen with a dynamic
// import, together with the preview data, so the font is fetched only when
// there is a week to show (and next/font stays out of server-side tests).

import type { WeekOnePreview } from "@/lib/athleteReview/previewClient";
import { geist } from "./blueprint-v2/font";
import { WeekOne } from "./PaywallPreview";

export default function PaywallWeekOne({ preview }: { preview: WeekOnePreview }) {
  return (
    <div className={geist.className}>
      <WeekOne preview={preview} />
    </div>
  );
}
