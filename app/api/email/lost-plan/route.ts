// POST /api/email/lost-plan: "Lost your plan?". Same answer for every address. See lib/server/email/service.ts.

import { NextResponse } from "next/server";

import { logError } from "@/lib/server/logging";
import { sendDeps } from "@/lib/server/email/runtime";
import { handleEmailLookup } from "@/lib/server/email/service";
import { ServerConfigError } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/email/lost-plan";

function unavailable() {
  return NextResponse.json({ state: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  try {
    const deps = sendDeps(process.env);
    if (!deps.ok) {
      logError("email unavailable", { route: ROUTE, event: "config", reason: deps.reason });
      return unavailable();
    }
    return await handleEmailLookup(req, deps.value, "blueprint");
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) return unavailable();
    throw error;
  }
}
