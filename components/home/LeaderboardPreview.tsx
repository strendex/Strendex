"use client";

/**
 * Section 6 — ranking, deliberately the smallest section on the page.
 *
 * Strendex is not primarily a leaderboard product, so this gets four rows and
 * two sentences. Standings are illustrative placeholders from ./demo-data; the
 * real leaderboard lives at /rankings and is served from approved rows only.
 * Nothing here reads or writes that data, claims verification, or implies a
 * user count.
 */

import Band from "./Band";
import CtaButton from "./CtaButton";
import { DEMO_LEADERBOARD } from "./demo-data";
import { Reveal } from "./motion";

export default function LeaderboardPreview() {
  return (
    <Band tone="band" className="section-y">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:items-center lg:gap-24">
        <Reveal>
          <div className="max-w-[34rem]">
            <h2 className="type-h2 text-ink">
              See how your result compares.
            </h2>
            <p className="mt-4 max-w-[46ch] text-base leading-[1.65] text-lead">
              Your result is private by default. If you choose to publish it,
              it joins a public leaderboard of results other people have
              published. Entries are self-reported, and top scores are reviewed
              before they appear.
            </p>
            <div className="mt-7">
              <CtaButton href="/rankings" tone="secondary">
                View rankings
              </CtaButton>
            </div>
          </div>
        </Reveal>

        <Reveal delay={0.08}>
          <ul>
            {DEMO_LEADERBOARD.map((row) => {
              const isYou = "isYou" in row && row.isYou;
              return (
                <li
                  key={row.rank}
                  className="flex items-center gap-4 border-t border-white/[0.07] py-3"
                >
                  <span className="w-5 shrink-0 text-xs tabular-nums text-subtle">
                    {row.rank}
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate text-sm ${
                      isYou ? "font-semibold text-ink" : "text-lead"
                    }`}
                  >
                    {row.handle}
                  </span>
                  <span className="shrink-0 text-sm font-medium tabular-nums text-ink">
                    {row.score}
                  </span>
                </li>
              );
            })}
            <li className="border-t border-white/[0.07] pt-4 text-xs text-subtle">
              Illustrative standings — not real athletes.
            </li>
          </ul>
        </Reveal>
      </div>
    </Band>
  );
}
