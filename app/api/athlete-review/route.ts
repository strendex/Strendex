// POST /api/athlete-review — RETIRED (HTTP 410).
//
// It generated a report from whatever the browser sent, with no payment.
// Reports are generated only for a paid order, from that order's own snapshot,
// by POST /api/blueprint/report. The generation code itself lives on in
// lib/server/blueprint/generateReport.ts. This route reads nothing, writes
// nothing and calls nothing.

import { RETIRED_REVIEW_MESSAGE, retiredRoute } from "@/lib/server/retiredRoute";

export const runtime = "nodejs";

export async function POST() {
  return retiredRoute(RETIRED_REVIEW_MESSAGE);
}

export async function GET() {
  return retiredRoute(RETIRED_REVIEW_MESSAGE);
}
