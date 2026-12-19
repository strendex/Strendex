"use client";

// The header's "Test yourself" button. Shown only on the info pages; hidden on
// the home page (its hero, final section and sticky bar already carry the one
// lime button in view), on the calculator itself, throughout the Blueprint and
// anywhere else, where it would pull the athlete out of the flow they are in.
// The rest of the header stays server-rendered.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { trackAthleteReview } from "@/lib/athleteReview/analytics";

const SHOWN_ON = new Set([
  "/about",
  "/methodology",
  "/how-scoring-works",
  "/contact",
  "/privacy",
  "/terms",
  "/refunds",
]);

export default function HeaderTestButton() {
  const pathname = usePathname();
  if (!SHOWN_ON.has(pathname)) return null;
  return (
    <Link
      href="/tool"
      onClick={() => trackAthleteReview("home_cta_clicked", { placement: "header" })}
      className="inline-flex h-10 items-center justify-center rounded-lg bg-accent px-4 text-xs font-semibold whitespace-nowrap text-canvas transition-[filter] duration-150 hover:brightness-[1.06]"
    >
      Test yourself
    </Link>
  );
}
