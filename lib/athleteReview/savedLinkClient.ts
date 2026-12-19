// The browser's side of a saved Blueprint link (/athlete-review/open#order=…&key=…).
// The order id and key travel in the URL fragment, so they never reach a
// server log or a Referer header; this page sends them once, in a POST body.
// See lib/server/blueprint/savedLink.ts.

export const CLAIM_ENDPOINT = "/api/blueprint/claim";
const TIMEOUT_MS = 15_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export type SavedLink = { order: string; key: string };

/** The link's order and key, or null if the fragment is not a saved link. */
export function parseSavedLink(hash: string): SavedLink | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const order = params.get("order");
  const key = params.get("key");
  if (!order || !key || !UUID.test(order) || !KEY_SHAPE.test(key)) return null;
  return { order: order.toLowerCase(), key };
}

export type ClaimOutcome =
  | { kind: "opened"; orderId: string }
  | { kind: "invalid" }
  | { kind: "rate_limited" }
  | { kind: "unavailable" };

type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

export async function claimSavedLink(
  link: SavedLink,
  options: { fetchImpl?: FetchImpl } = {},
): Promise<ClaimOutcome> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(CLAIM_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: link.order, key: link.key }),
      cache: "no-store",
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.state === "opened" && typeof body.orderId === "string" && UUID.test(body.orderId)) {
      return { kind: "opened", orderId: body.orderId };
    }
    if (body?.state === "invalid") return { kind: "invalid" };
    if (body?.state === "rate_limited") return { kind: "rate_limited" };
    return { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
