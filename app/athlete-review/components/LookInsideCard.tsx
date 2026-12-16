// The paywall's "A look inside" card: the first rows of the athlete's own first
// session, from the preview endpoint (lib/athleteReview/previewClient.ts). The
// last row is faded; nothing beyond what is drawn here is in the browser.

import type { LookInside } from "@/lib/athleteReview/previewClient";
import { REPORT_TOKENS } from "./blueprint-v2/styles";

/** The report's lifting blue and running orange (approved for this label). */
const KIND = {
  lift: { label: "Lifting", color: "text-[var(--bp-lift)]" },
  run: { label: "Running", color: "text-[var(--bp-run)]" },
} as const;

export default function LookInsideCard({ session }: { session: LookInside }) {
  const kind = KIND[session.kind];
  return (
    <section
      aria-labelledby="paywall-look-inside"
      style={REPORT_TOKENS}
      className="mt-4 rounded-2xl border border-white/[0.09] bg-[#16191F] p-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="paywall-look-inside" className="text-[15px] font-semibold text-white">
          A look inside: Week 1, {session.day}
        </h2>
        <span className={`shrink-0 text-[12px] font-medium ${kind.color}`}>{kind.label}</span>
      </div>
      <ul className="mt-3 divide-y divide-white/[0.06] text-[14px]">
        {session.items.map((item, i) => (
          <li
            key={`${item.name}-${i}`}
            className={`flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5 ${i === 2 ? "opacity-45" : ""}`}
          >
            <span className="font-medium text-white">{item.name}</span>
            <span className="tabular-nums text-white/75">{item.spec}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[13px] leading-relaxed text-white/60">
        + {session.totalSessions - 1} more sessions with exact weights, runs and paces
      </p>
    </section>
  );
}
