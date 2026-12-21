// POST /api/email/unsubscribe: from the preferences page, or a mail provider's one-click button (RFC 8058). See lib/server/email/service.ts.

import { NextResponse } from "next/server";

import { logError } from "@/lib/server/logging";
import { linkDeps } from "@/lib/server/email/runtime";
import { handleMarketingAction } from "@/lib/server/email/service";
import { ServerConfigError } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/email/unsubscribe";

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
    return await handleMarketingAction(req, deps.value, "unsubscribed");
  } catch (error: unknown) {
    if (error instanceof ServerConfigError) return unavailable();
    throw error;
  }
}
