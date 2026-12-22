"use client";

import { usePathname } from "next/navigation";

const EDGE_TO_EDGE = new Set(["/", "/tool"]);

/**
 * The layout's content column: max-w-6xl, side padding, vertical rhythm.
 *
 * The homepage opts out. Its hero runs edge to edge from the very top of the
 * screen, under the transparent header, and app/page.tsx puts the sections
 * below the hero in this same column itself. The calculator opts out too: its
 * steps and results open with a photo from the top of the screen. Every other
 * page is framed exactly as before.
 */
export default function PageFrame({ children }: { children: React.ReactNode }) {
  if (EDGE_TO_EDGE.has(usePathname())) return children;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
      {/* consistent vertical rhythm */}
      <div className="py-8 sm:py-10 lg:py-12">{children}</div>
    </div>
  );
}
