// Report-scoped design tokens and shared class strings for the Performance
// Blueprint v2 screen (docs/design/blueprint-v2-mockup.html).
//
// Tokens are CSS variables set on the report's own wrapper only — the site's
// global tokens (app/globals.css) are untouched. Surfaces sit one step above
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
  "--bp-lime": "#DFFF00",
  "--bp-lime2": "#F2FF7A",
  "--bp-on-lime": "#0A0B0E",
  "--bp-lift": "#6E9BFF",
  "--bp-run": "#FF9F4A",
  "--bp-rest": "#3A3F49",
  "--bp-fine": "#6F7682",
  "--bp-line": "rgba(255,255,255,0.06)",
  "--bp-tab-line": "rgba(255,255,255,0.07)",
} as unknown as CSSProperties;

export const C = {
  panel:
    "rounded-[24px] border border-[var(--bp-line)] bg-[var(--bp-panel)] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]",
  panelFlat: "rounded-[24px] border border-[var(--bp-line)] bg-[var(--bp-panel)]",
  card: "flex min-w-0 flex-[1_1_240px] flex-col rounded-[20px] border border-[var(--bp-line)] bg-[var(--bp-panel)] p-[22px]",
  cards: "flex flex-wrap gap-[14px]",
  section: "flex flex-col gap-6",
  sectionHead: "flex flex-col gap-[10px]",
  h2: "m-0 text-[32px] font-semibold tracking-[-0.03em]",
  lead: "m-0 max-w-[660px] text-[16px] leading-[1.55] text-[var(--bp-ink2)]",
  kicker13: "text-[13px] text-[var(--bp-ink3)]",
  text14: "text-[14px] leading-[1.55] text-[var(--bp-ink2)]",
  summaryMarker: "cursor-pointer list-none [&::-webkit-details-marker]:hidden",
};

export function SectionHead({ title, lead, big = false }: { title: string; lead?: string | null; big?: boolean }) {
  return (
    <div className={C.sectionHead}>
      <h2 className={big ? "m-0 text-[34px] font-semibold tracking-[-0.03em]" : C.h2}>{title}</h2>
      {lead ? <p className={C.lead}>{lead}</p> : null}
    </div>
  );
}
