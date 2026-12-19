// The request checks every Blueprint POST shares.
//
// A browser on another site can only send a "simple" request, which can't have
// this exact media type, and it always sends its own Origin.

export type JsonBody =
  | { ok: true; value: unknown }
  | { ok: false; code: "INVALID_BODY" | "FORBIDDEN_ORIGIN" | "PAYLOAD_TOO_LARGE"; message: string; status: number };

export async function readSameSiteJson(req: Request, siteOrigin: string, maxBytes: number): Promise<JsonBody> {
  const refuse = (code: Extract<JsonBody, { ok: false }>["code"], message: string, status: number): JsonBody => ({
    ok: false,
    code,
    message,
    status,
  });

  const mediaType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return refuse("INVALID_BODY", "Content-Type must be application/json.", 415);
  }
  const origin = req.headers.get("origin");
  if ((origin !== null && origin !== siteOrigin) || req.headers.get("sec-fetch-site") === "cross-site") {
    return refuse("FORBIDDEN_ORIGIN", "Checkout must start from this site.", 403);
  }

  const declaredLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return refuse("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
  }
  const text = await req.text();
  if (text.length > maxBytes) return refuse("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);

  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return refuse("INVALID_BODY", "Request body must be valid JSON.", 400);
  }
}
