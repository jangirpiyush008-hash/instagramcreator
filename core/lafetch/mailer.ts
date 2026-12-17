// Email delivery. Uses Resend (RESEND_API_KEY is already part of
// DecodeCreator's env contract) over plain HTTPS — no SDK dependency.

export interface OutgoingEmail {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export type SendResult = { ok: true; id: string | null } | { ok: false; error: string; retryable: boolean };

export interface Mailer {
  send(email: OutgoingEmail): Promise<SendResult>;
}

export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey = (process.env.RESEND_API_KEY ?? "").trim(),
    private readonly from = (process.env.LAFETCH_EMAIL_FROM ?? "LaFetch Monitor <onboarding@resend.dev>").trim(),
  ) {}

  async send(email: OutgoingEmail): Promise<SendResult> {
    if (!this.apiKey) return { ok: false, error: "RESEND_API_KEY is not configured", retryable: false };
    if (email.to.length === 0) return { ok: false, error: "No recipients", retryable: false };
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 15_000);
    try {
      // Base URL override is for staging / end-to-end tests only.
      const base = (process.env.LAFETCH_RESEND_BASE_URL ?? "https://api.resend.com").replace(/\/$/, "");
      const res = await fetch(`${base}/emails`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from: this.from, to: email.to, subject: email.subject, text: email.text, html: email.html }),
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (res.ok) return { ok: true, id: body.id ?? null };
      const retryable = res.status === 429 || res.status >= 500;
      return { ok: false, error: `Resend ${res.status}: ${(body.message ?? body.name ?? "error").slice(0, 200)}`, retryable };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? (e.name === "AbortError" ? "Email provider timed out" : e.message) : String(e), retryable: true };
    } finally {
      clearTimeout(t);
    }
  }
}

/** Test double: records every email; can be told to fail. */
export class MemoryMailer implements Mailer {
  sent: OutgoingEmail[] = [];
  failNext = 0;
  async send(email: OutgoingEmail): Promise<SendResult> {
    if (this.failNext > 0) {
      this.failNext--;
      return { ok: false, error: "Simulated delivery failure", retryable: true };
    }
    this.sent.push(email);
    return { ok: true, id: `mem_${this.sent.length}` };
  }
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;

export function parseRecipients(input: string | string[] | null | undefined): { valid: string[]; invalid: string[] } {
  const list = (Array.isArray(input) ? input : (input ?? "").split(/[\s,;]+/)).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const valid = [...new Set(list.filter((e) => EMAIL_RE.test(e)))];
  const invalid = list.filter((e) => !EMAIL_RE.test(e));
  return { valid, invalid };
}
