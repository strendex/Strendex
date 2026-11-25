// Shared response for retired API routes.
//
// POST /api/rank and POST /api/submit were the pre-Group-1 calculator's two
// calls. They accepted incomplete benchmarks and trusted browser-converted
// values, and /api/submit saved such rows as approved. Every submission now goes
// through POST /api/score. A 410 tells a stale open tab to reload rather than
// retrying.
//
// POST /api/athlete-review generated reports with no payment, from answers sent
// by the browser. Reports are now generated only for a paid order, by
// POST /api/blueprint/report.

import { NextResponse } from "next/server";

export const RETIRED_ROUTE_MESSAGE =
  "This version of the calculator is out of date. Please refresh the page and try again.";

export const RETIRED_REVIEW_MESSAGE =
  "This version of the page is out of date. Please refresh and try again.";

export function retiredRoute(message: string = RETIRED_ROUTE_MESSAGE): NextResponse {
  return NextResponse.json(
    { error: message, code: "ENDPOINT_RETIRED" },
    { status: 410, headers: { "Cache-Control": "no-store" } },
  );
}
