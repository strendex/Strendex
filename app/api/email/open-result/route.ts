// POST /api/email/open-result: opens an emailed results link. See lib/server/email/service.ts.

import { NextResponse } from "next/server";

import { logError } from "@/lib/server/logging";
import { linkDeps } from "@/lib/server/email/runtime";
import { handleOpenResult } from "@/lib/server/email/service";
import { ServerConfigError } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/email/open-result";

function unavailable() {
  return NextResponse.json({ state: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  try {
    const deps = linkDeps(process.env);
    if (!deps.ok) {
      logError("email links unavailable", { route: ROUTE, event: "config", reason: deps.reason });
      return unavailable();
    }
    return await handleOpenResult(req, deps.value);
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) return unavailable();
    throw error;
  }
}
