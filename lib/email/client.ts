// Browser side of the email forms. PURE apart from fetch, which is injectable.

export type EmailFormState = "accepted" | "opened" | "ok" | "invalid" | "invalid_email" | "rate_limited" | "unavailable";

const KNOWN: readonly EmailFormState[] = ["accepted", "opened", "ok", "invalid", "invalid_email", "rate_limited", "unavailable"];

/** POSTs JSON to one of our email endpoints and returns its state and body. Never throws. */
export async function postEmailForm(
  path: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<{ state: EmailFormState; payload: Record<string, unknown> }> {
  try {
    const response = await fetchImpl(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const state = KNOWN.includes(payload.state as EmailFormState) ? (payload.state as EmailFormState) : "unavailable";
    return { state, payload };
  } catch {
    return { state: "unavailable", payload: {} };
  }
}

/** What to tell someone after a form, apart from the success message each form owns. */
export function emailFormError(state: EmailFormState): string | null {
  switch (state) {
    case "invalid_email":
      return "Enter a valid email address.";
    case "rate_limited":
      return "Too many tries. Wait a minute, then try again.";
    case "invalid":
    case "unavailable":
      return "Something went wrong. Please try again.";
    default:
      return null;
  }
}

/** "c=<id>&k=<key>" from a fragment, or null. The page then removes it from the address bar. */
export function readContactFragment(hash: string): { c: string; k: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const c = params.get("c");
  const k = params.get("k");
  if (!c || !k || !/^[0-9a-f-]{36}$/i.test(c) || !/^[A-Za-z0-9_-]{43}$/.test(k)) return null;
  return { c, k };
}

/** The "<link id>.<key>" token of an emailed results link (/tool#saved=…), or null. */
export function readSavedResultFragment(hash: string): string | null {
  const match = /^#saved=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/i.exec(hash);
  return match ? match[1] : null;
}
