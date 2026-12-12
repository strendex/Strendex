"use client";

// The header's "Test yourself" button. Shown only on the home page (from md
// up) and the info pages; hidden on the calculator itself, throughout the Blueprint and
// anywhere else, where it would pull the athlete out of the flow they are in.
// The rest of the header stays server-rendered.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { trackAthleteReview } from "@/lib/athleteReview/analytics";

const SHOWN_ON = new Set([
  "/",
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
  // On the home page phones already have the hero CTA and the sticky bar
  // (components/home/MobileStickyCta.tsx), so the header button starts at md.
  const display = pathname === "/" ? "hidden md:inline-flex" : "inline-flex";

  return (
    <Link
      href="/tool"
      onClick={() => trackAthleteReview("home_cta_clicked", { placement: "header" })}
      className={`${display} h-8 items-center justify-center rounded-lg bg-accent px-3 text-[12px] font-semibold whitespace-nowrap text-[#0E1014] transition-[filter] duration-150 hover:brightness-[1.06] sm:h-9 sm:px-4 sm:text-[13px]`}
    >
      Test yourself
    </Link>
  );
}
