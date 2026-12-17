// Report-scoped design tokens and shared class strings for the Performance
// Blueprint v2 screen (docs/design/blueprint-v2-mockup.html).
//
// Surface and text tokens are CSS variables set on the report's own wrapper
// only. Colours with a meaning (--strength, --endurance, and lime for the score
// ring) and the fonts are the site's, from app/globals.css. Surfaces sit one step above
// the mockup's (approved): the report shares the site's #0E1014 page.

import type { CSSProperties } from "react";

export const REPORT_TOKENS = {
  "--bp-panel": "#16191F",
  "--bp-inner": "#121419",
  "--bp-track": "#23272F",
  "--bp-tab": "#16191F",
  "--bp-head": "#21252D",
  "--bp-ink": "#F5F7FA",
  "--bp-ink2": "#A3A9B3",
  "--bp-ink3": "#858C97",
  "--bp-spec": "#C9CED6",
  "--bp-on-light": "#0A0B0E",
  "--bp-rest": "#3A3F49",
  "--bp-fine": "#6F7682",
  "--bp-line": "rgba(255,255,255,0.06)",
  "--bp-tab-line": "rgba(255,255,255,0.07)",
} as unknown as CSSProperties;

export const C = {
  panel:
    "rounded-2xl border border-[var(--bp-line)] bg-[var(--bp-panel)] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]",
  panelFlat: "rounded-2xl border border-[var(--bp-line)] bg-[var(--bp-panel)]",
  card: "flex min-w-0 flex-[1_1_240px] flex-col rounded-2xl border border-[var(--bp-line)] bg-[var(--bp-panel)] p-5 sm:p-6",
  cards: "flex flex-wrap gap-4",
  section: "flex flex-col gap-6",
  sectionHead: "flex flex-col gap-3",
  h2: "m-0 type-h2",
  lead: "m-0 max-w-[660px] text-base leading-[1.55] text-[var(--bp-ink2)]",
  kicker13: "text-xs text-[var(--bp-ink3)]",
  text14: "text-sm leading-[1.55] text-[var(--bp-ink2)]",
  summaryMarker: "cursor-pointer list-none [&::-webkit-details-marker]:hidden",
};

export function SectionHead({ title, lead }: { title: string; lead?: string | null }) {
  return (
    <div className={C.sectionHead}>
      <h2 className={C.h2}>{title}</h2>
      {lead ? <p className={C.lead}>{lead}</p> : null}
    </div>
  );
}
