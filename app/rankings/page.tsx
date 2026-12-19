// /rankings — the public leaderboard, rendered on the server.
//
// Group 3: the leaderboard is read with the service role through
// lib/server/rankings.ts instead of a browser query with the public key. It
// lists ONLY approved, public results scored against the active frozen dataset
// with the current score version — the same rule calculator placement uses
// (lib/leaderboard.ts). Legacy rows and the reference dataset are never listed.

import { redirect } from "next/navigation";
import { RANKINGS_OPEN } from "@/lib/leaderboard";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { loadRankings, type RankingsData } from "@/lib/server/rankings";
import RankingsView from "./RankingsView";

// Read at request time: never at build, and never a stale cached board.
export const dynamic = "force-dynamic";

export default async function RankingsPage() {
  // Closed: no empty "Global leaderboard". A temporary redirect, so old links
  // and bookmarks land on the calculator and work again once rankings open.
  if (!RANKINGS_OPEN) redirect("/tool");

  let data: RankingsData;
  try {
    data = await loadRankings(getSupabaseAdmin());
  } catch {
    // Missing server configuration — same honest state as a failed read.
    data = { status: "unavailable" };
  }
  return <RankingsView data={data} />;
}
