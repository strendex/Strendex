// "Where your score sits": the five tiers with the athlete's own marked. On
// phones a closed dropdown whose closed line already says the tier and range.

import type { ReactNode } from "react";
import type { Tier } from "@/lib/scoring/core";
import { TIER_ROWS, tierRow } from "@/lib/tool/athleteType";
import { Chevron } from "./controls";

export default function TiersCard({ tier, open, children }: { tier: Tier; open: boolean; children?: ReactNode }) {
  const own = tierRow(tier);
  const table = (
    <table className="tiers">
      <thead className="sr-only">
        <tr>
          <th scope="col">Tier</th>
          <th scope="col">Score</th>
        </tr>
      </thead>
      <tbody>
        {TIER_ROWS.map((row) => (
          <tr key={row.tier} aria-current={row.tier === tier ? "true" : undefined}>
            <th scope="row">
              {row.name}
              {row.tier === tier ? <small>Your tier</small> : null}
            </th>
            <td>{row.range}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  if (open) {
    return (
      <section aria-labelledby="tiers" className="rcard">
        <h3 id="tiers" className="tool-title">
          Where your score sits
        </h3>
        {table}
        {children}
      </section>
    );
  }
  return (
    <details className="rcard drop">
      <summary>
        <span className="min-w-0 flex-1">
          <b>Where your score sits</b>
          <small>
            {own.name}, {own.range}
          </small>
        </span>
        <Chevron />
      </summary>
      {table}
      {children}
    </details>
  );
}
