import Link from "next/link";

export const metadata = {
    title: "How Scoring Works | STRENDEX",
    description:
      "Understand how STRENDEX Hybrid Score is calculated using strength and endurance percentiles.",
  };
  
  export default function HowScoringWorksPage() {
    return (
      <main className="text-zinc-200">
        <section className="mx-auto max-w-3xl py-10 sm:py-14">
          <div className="type-label text-zinc-500">
            STRENDEX Scoring
          </div>
  
          <h1 className="type-h1 mt-3 text-white">
            How scoring works
          </h1>
  
          <p className="mt-4 text-base text-zinc-400 leading-relaxed">
            This page explains how the <span className="text-zinc-100 font-semibold">Hybrid Score</span>{" "}
            is calculated and what it means. It’s designed to be simple, fair, and comparable across athletes.
          </p>
  
          <div className="mt-10 space-y-10">

  {/* 1 — Formula */}
  <div className="rounded-2xl border border-hairline bg-surface p-5 sm:p-6">
    <div className="text-base font-semibold text-white">1) The Hybrid Score (0–100)</div>

    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
      Your Hybrid Score is calculated using one simple formula:
    </p>

    <div className="mt-4 rounded-xl border border-hairline bg-white/[0.03] px-4 py-3 text-sm tabular-nums text-white">
      Hybrid Score = 0.5 × Strength Percentile + 0.5 × Endurance Percentile
    </div>

    <p className="mt-4 text-sm text-zinc-400 leading-relaxed">
      The result is rounded to a whole number from 0 to 100.
      It is the average of two percentiles, not a percentile itself: a Hybrid Score of 75
      does not mean you outperform 75% of athletes.
    </p>
  </div>

  {/* 2 — Percentiles explained */}
  <div className="rounded-2xl border border-hairline bg-surface p-5 sm:p-6">
    <div className="text-base font-semibold text-white">2) What is a percentile?</div>

    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
      Your Strength and Endurance Percentiles are true percentiles.
      Each shows where that side of your performance sits within the Strendex reference dataset,
      rather than raw weight lifted or raw time alone.
    </p>

    <div className="mt-4 space-y-3 text-sm text-zinc-400">
      <div>
        If your Strength Percentile is <span className="text-zinc-100 font-semibold">80</span>,
        your strength sits above roughly 80% of the reference dataset.
      </div>
      <div>
        If your Endurance Percentile is <span className="text-zinc-100 font-semibold">40</span>,
        your endurance sits above roughly 40% of it.
      </div>
    </div>

    <div className="mt-4 rounded-xl border border-hairline bg-white/[0.03] px-4 py-3 text-sm tabular-nums text-white">
      Example: (80 + 40) ÷ 2 = 60 → Hybrid Score = 60
    </div>

    <p className="mt-4 text-sm text-zinc-400 leading-relaxed">
      That 60 doesn’t place you above 60% of athletes overall.
      It is the midpoint of a strong strength side and a lighter endurance side.
    </p>
  </div>

  {/* 3 — Early volatility */}
  <div className="rounded-2xl border border-hairline bg-surface p-5 sm:p-6">
    <div className="text-base font-semibold text-white">3) Why scores may change over time</div>

    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
      Your score moves when your lifts, bodyweight or run change.
      It doesn’t drift as other people submit: percentiles are measured against a frozen
      reference dataset, and new submissions don’t shift it.
    </p>

    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
      That dataset is a model built from public powerlifting results, published strength studies
      and 5K race results (see our{" "}
      <Link className="text-white underline" href="/methodology">Methodology</Link>). If Strendex
      moves to a newer version, the same inputs may produce different percentiles.
    </p>
  </div>

  {/* 4 — Why percentiles instead of raw numbers */}
  <div className="rounded-2xl border border-hairline bg-surface p-5 sm:p-6">
    <div className="text-base font-semibold text-white">4) Why percentiles instead of raw numbers?</div>

    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
      Raw weight and raw times don’t scale fairly across body types,
      experience levels, or different athletic strengths.
    </p>

    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
      Percentiles put strength and endurance on the same 0–100 footing.
      This makes your score:
    </p>

    <ul className="mt-4 space-y-2 text-sm text-zinc-400 list-disc list-inside">
      <li>Scaled to bodyweight on the strength side</li>
      <li>Comparable across supported run distances</li>
      <li>Balanced between strength and endurance</li>
      <li>Resistant to inflated raw totals</li>
    </ul>

    <p className="mt-4 text-sm text-zinc-400 leading-relaxed">
      Neither side can carry the Hybrid Score on its own. Each counts for exactly half.
    </p>
  </div>

</div>
        </section>
      </main>
    );
  }