// src/lib/crm-link.ts
// Signed calls to the Vyora CareOS CRM (billing). Configured by two server env vars:
//   CRM_BASE_URL            e.g. https://vyora-careos.vercel.app   (no trailing slash)
//   CRM_INTEGRATION_SECRET  32+ characters, same value as OHC_INTEGRATION_SECRET in the CRM
// When either is missing, billing features show "Billing is not connected yet" and nothing is sent.
import "server-only";
import { signRequest } from "@/lib/crm-signature";
import { ValidationError } from "@/lib/action-errors";

export function crmConfigured(): boolean {
  return Boolean(process.env.CRM_BASE_URL && (process.env.CRM_INTEGRATION_SECRET ?? "").length >= 32);
}

function config() {
  const base = (process.env.CRM_BASE_URL ?? "").replace(/\/+$/, "");
  const secret = process.env.CRM_INTEGRATION_SECRET ?? "";
  if (!base || secret.length < 32) throw new ValidationError("Billing is not connected yet. Ask Vyora to link the CRM.");
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new ValidationError("The CRM address must use https.");
  return { base, secret };
}

/** POSTs a signed JSON body to /api/integration/ohc/<op>. CRM refusals come back as ValidationError with the CRM's message. */
export async function crmCall<T>(op: string, body: Record<string, unknown>): Promise<T> {
  const res = await crmRaw(op, body);
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = (json as { error?: string } | null)?.error;
    if (res.status >= 500 || !msg) throw new Error(`CRM ${op} failed (${res.status})`);
    throw new ValidationError(msg);
  }
  return json as T;
}

/** Same as crmCall but returns the raw response (for PDF / Excel files). */
export async function crmRaw(op: string, body: Record<string, unknown>): Promise<Response> {
  const { base, secret } = config();
  const path = `/api/integration/ohc/${encodeURIComponent(op)}`;
  const raw = JSON.stringify(body);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    return await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...signRequest(secret, "POST", path, raw) },
      body: raw,
      signal: ctrl.signal,
      cache: "no-store",
    });
  } catch (e) {
    throw new ValidationError(`The billing system could not be reached (${(e as Error).name === "AbortError" ? "timeout" : "network"}). Try again in a minute.`);
  } finally {
    clearTimeout(timer);
  }
}
