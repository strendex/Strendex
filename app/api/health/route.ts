// GET /api/health, public. 200 when the database answers, 503 when it does not,
// so a plain uptime check also detects a dead database.
// See lib/server/health.ts for what it reads and returns.

import { SCORE_VERSION } from "@/lib/scoring/core";
import { createHealthHandler } from "@/lib/server/health";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handleHealth = createHealthHandler({
  async readActiveDataset(signal) {
    const { data, error } = await getSupabaseAdmin()
      .from("scoring_dataset_versions")
      .select("id")
      .eq("score_version", SCORE_VERSION)
      .eq("lifecycle", "active")
      .eq("frozen", true)
      .limit(1)
      .abortSignal(signal)
      .maybeSingle();
    if (error) throw error;
    return data !== null;
  },
});

export async function GET() {
  return handleHealth();
}
