// Sending through Resend's HTTP API. No SDK: one request, easy to replace in tests.
//
// Errors are reduced to a short code. Provider error bodies can echo the
// recipient, so they are never logged or stored.

export type OutgoingEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  /** Resend ignores a repeat with the same key for 24 hours. */
  idempotencyKey?: string;
};

export type SendResult = { ok: true; id: string } | { ok: false; code: string };

export type Mailer = (email: OutgoingEmail) => Promise<SendResult>;

const ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

export function createResendMailer(
  config: { apiKey: string; from: string; replyTo: string },
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Mailer {
  return async (email) => {
    let response: Response;
    try {
      response = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          ...(email.idempotencyKey ? { "Idempotency-Key": email.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: config.from,
          to: [email.to],
          reply_to: config.replyTo,
          subject: email.subject,
          html: email.html,
          text: email.text,
          ...(email.headers ? { headers: email.headers } : {}),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { ok: false, code: "provider_unreachable" };
    }
    if (!response.ok) return { ok: false, code: `provider_${response.status}` };
    try {
      const body = (await response.json()) as { id?: unknown };
      return typeof body.id === "string" ? { ok: true, id: body.id } : { ok: false, code: "provider_no_id" };
    } catch {
      return { ok: false, code: "provider_bad_body" };
    }
  };
}
