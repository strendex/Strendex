"use client";

// The paywall's preview: the athlete's real week 1, drawn with the report's own
// week panel and units switch, then a blurred stand-in for weeks 2–8.
//
// The stand-in is static: fake shapes and filler text, never plan data. Weeks
// 2–8 are not in the browser before payment.

import { useState, useSyncExternalStore, type CSSProperties } from "react";

import type { ReportUnits } from "@/lib/blueprint/types";
import {
  browserRunUnit,
  browserStorage,
  parseUnits,
  readSavedUnits,
  saveUnits,
  subscribeToLanguage,
  subscribeToSavedUnits,
} from "@/lib/blueprint/unitPreference";
import { previewKey, type WeekOnePreview } from "@/lib/athleteReview/previewClient";
import { REPORT_TOKENS } from "./blueprint-v2/styles";
import { UnitsMenu } from "./blueprint-v2/UnitsMenu";
import { WeekPanel } from "./blueprint-v2/Week";
import { KICKER_CLASS } from "./primitives";

/**
 * Reserved while the preview loads, so what follows does not move. A typical
 * week 1 at 390px (3–4 training days: about 1,770–1,920px; 1–6 days range from
 * about 1,400 to 2,050). The paywall also keeps the payment button still when
 * the real panel differs (PaywallScreen.tsx).
 */
export const PREVIEW_SKELETON_HEIGHT = 1830;

export function WeekOneHeading() {
  return (
    <h2 id="paywall-week-one" className={KICKER_CLASS}>
      Your week 1
    </h2>
  );
}

export function WeekOneSkeleton() {
  return (
    <div
      aria-hidden="true"
      data-testid="week-one-skeleton"
      style={{ height: PREVIEW_SKELETON_HEIGHT }}
      className="mt-3 overflow-hidden rounded-[24px] border border-white/[0.06] bg-[#16191F] px-6 pt-6"
    >
      <div className="h-4 w-40 animate-pulse rounded bg-white/[0.06] motion-reduce:animate-none" />
      <div className="mt-4 h-7 w-56 animate-pulse rounded bg-white/[0.08] motion-reduce:animate-none" />
      <div className="mt-3 h-4 w-full animate-pulse rounded bg-white/[0.05] motion-reduce:animate-none" />
      <div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-white/[0.05] motion-reduce:animate-none" />
      <div className="mt-6 grid grid-cols-2 gap-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[72px] animate-pulse rounded-[14px] bg-[#121419] motion-reduce:animate-none" />
        ))}
      </div>
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="mt-5 h-[110px] animate-pulse rounded-[12px] bg-white/[0.04] motion-reduce:animate-none" />
      ))}
    </div>
  );
}

export function WeekOne({ preview }: { preview: WeekOnePreview }) {
  const [chosen, setChosen] = useState<ReportUnits | null>(null);
  const saved = useSyncExternalStore(subscribeToSavedUnits, () => readSavedUnits(browserStorage()), () => null);
  const browserRun = useSyncExternalStore(subscribeToLanguage, browserRunUnit, () => null);
  const units = chosen ??
    parseUnits(saved) ?? { weight: preview.defaults.weight, run: browserRun ?? preview.defaults.run };
  const setUnits = (u: ReportUnits) => {
    setChosen(u);
    saveUnits(browserStorage(), u);
  };

  return (
    <div className="mt-3 text-[var(--bp-ink)] [font-feature-settings:'tnum'_1]" style={REPORT_TOKENS}>
      <WeekPanel
        view={preview.views[previewKey(units)]}
        unitsControl={
          <UnitsMenu units={units} onChange={setUnits} showWeight={preview.showWeight} showRun={preview.showRun} />
        }
      />
    </div>
  );
}

/** Only the report's two training colours: no lime before the payment button. */
const LOCKED_TOKENS = {
  "--bp-lift": (REPORT_TOKENS as Record<string, string>)["--bp-lift"],
  "--bp-run": (REPORT_TOKENS as Record<string, string>)["--bp-run"],
} as unknown as CSSProperties;

/** Weeks 2–8, blurred. Static filler only: nothing here comes from the plan. */
export function LockedWeeks() {
  const rows = ["w-3/5", "w-2/5", "w-1/2", "w-2/3"];
  return (
    <div
      data-testid="locked-weeks"
      style={LOCKED_TOKENS}
      className="relative mt-4 overflow-hidden rounded-[24px] border border-white/[0.06] bg-[#16191F]"
    >
      <div aria-hidden="true" className="pointer-events-none select-none px-6 py-6 blur-[6px]">
        {[2, 3].map((w) => (
          <div key={w} className={w === 3 ? "mt-8" : ""}>
            <div className="h-4 w-32 rounded bg-white/[0.08]" />
            <div className="mt-3 h-6 w-48 rounded bg-white/[0.12]" />
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="h-14 rounded-[14px] bg-[color-mix(in_srgb,var(--bp-lift)_15%,transparent)]" />
              <div className="h-14 rounded-[14px] bg-[color-mix(in_srgb,var(--bp-run)_15%,transparent)]" />
            </div>
            {rows.map((r, i) => (
              <div key={i} className="mt-4 flex items-center gap-3">
                <span className={`h-2 w-2 rounded-full ${i % 2 ? "bg-[var(--bp-run)] opacity-60" : "bg-[var(--bp-lift)] opacity-60"}`} />
                <div className={`h-4 rounded bg-white/[0.08] ${r}`} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="absolute inset-0 grid place-items-center bg-[#0E1014]/30 px-6 text-center">
        <p className="rounded-full border border-white/10 bg-[#0E1014]/85 px-4 py-2 text-[13px] font-medium text-white/85">
          Weeks 2–8 open after payment
        </p>
      </div>
    </div>
  );
}
