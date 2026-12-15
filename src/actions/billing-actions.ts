"use server";
// BILLING LINK (owner 15-12-2026): the CRM (Vyora CareOS) makes the invoices; this system
//  - sends a camp's per-person workload to the CRM (Super Admin / Admin, "Send to billing"),
//  - shows the client's HR their invoices (agency-wise + person list) and lets them raise / follow disputes.
// HR only ever sees their own company (assignedClientId); admins may open any company read-only.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agencies, camps, clients, employees, services, stationChecklist } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { isClientScoped } from "@/lib/policy";
import { crmCall, crmConfigured } from "@/lib/crm-link";
import { buildBillingPersons, type BillingService } from "@/lib/billing-workload";

const SENDER_ROLES = ["SUPER_ADMIN", "ADMIN"] as const;
const VIEW_ROLES = ["CLIENT_HR", "CLIENT_COORDINATOR", "SUPER_ADMIN", "ADMIN"] as const;
const DISPUTE_ROLES = ["CLIENT_HR", "CLIENT_COORDINATOR"] as const;

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: toActionError(e) });

/** Admin header: address of the billing CRM (CRM_PUBLIC_URL, else CRM_BASE_URL) for Super Admin / Admin. */
export async function getCrmOpenUrl(): Promise<string | null> {
  const user = await requireUser();
  if (!(SENDER_ROLES as readonly string[]).includes(user.role)) return null;
  const url = (process.env.CRM_PUBLIC_URL || process.env.CRM_BASE_URL || "").replace(/\/+$/, "");
  return /^https?:\/\//.test(url) ? url : null;
}

export async function getBillingLinkStatus(): Promise<{ connected: boolean }> {
  await requireUser([...VIEW_ROLES]);
  return { connected: crmConfigured() };
}

/** For the Coordinator screen: whether this person sees the "Send to billing" panel. */
export async function getBillingSendInfo(): Promise<{ canSend: boolean; connected: boolean }> {
  const user = await requireUser();
  return { canSend: (SENDER_ROLES as readonly string[]).includes(user.role), connected: crmConfigured() };
}

/** Super Admin / Admin: send the camp's checked-in people + tests done to the CRM (same list twice = no change). */
export async function sendCampToBilling(campId: string): Promise<Result<{ personCount: number; duplicate: boolean; campCode: string; noTests: number }>> {
  try {
    const user = await requireUser([...SENDER_ROLES]);
    const camp = (await db.select().from(camps).where(eq(camps.id, campId)).limit(1))[0];
    if (!camp || camp.deletedAt) throw new ValidationError("Camp not found.");
    if (camp.offlineLinkId) throw new ValidationError("This camp is running on a camp laptop – upload it first, then send to billing.");
    const people = await db
      .select({ id: employees.id, empCode: employees.empCode, fullName: employees.fullName, uhid: employees.uhid, agencyId: employees.agencyId, agencyName: agencies.name, employeeType: employees.employeeType, assignedServiceIds: employees.assignedServiceIds, checkedInAt: employees.checkedInAt })
      .from(employees).leftJoin(agencies, eq(agencies.id, employees.agencyId))
      .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN")));
    if (!people.length) throw new ValidationError("No checked-in people in this camp.");
    const snap = camp.configSnapshot;
    const snapServices: BillingService[] = (snap?.services ?? []).map((s) => ({ id: s.id, code: s.code, name: s.name, station: s.station ?? null }));
    const allIds = [...new Set(people.flatMap((p) => p.assignedServiceIds ?? []).concat(snap?.serviceIds ?? []))];
    const missing = allIds.filter((id) => !snapServices.some((s) => s.id === id));
    const extra = missing.length ? await db.select({ id: services.id, code: services.code, name: services.name, station: services.station }).from(services).where(inArray(services.id, missing)) : [];
    const desks = await db.select({ e: stationChecklist.employeeId, st: stationChecklist.station, a: stationChecklist.arrivalStatus }).from(stationChecklist).where(eq(stationChecklist.campId, campId));
    const deskStatus = new Map<string, Map<string, string>>();
    for (const d of desks) { const m = deskStatus.get(d.e) ?? new Map<string, string>(); m.set(d.st, d.a); deskStatus.set(d.e, m); }
    const { persons, noTests } = buildBillingPersons(
      people.map((p) => ({ ...p, agencyName: p.agencyName ?? null, visitDate: p.checkedInAt ? p.checkedInAt.toISOString().slice(0, 10) : null })),
      [...snapServices, ...extra.map((s) => ({ ...s, station: s.station ?? null }))],
      snap?.serviceIds ?? [], deskStatus, snap?.packageName ?? null,
    );
    const r = await crmCall<{ workloadId: string; duplicate: boolean; personCount: number; campCode: string }>("workload", {
      ohcClientId: camp.clientId,
      camp: { ohcCampId: camp.id, name: camp.name, location: camp.location, startDate: camp.startDate, endDate: camp.endDate },
      sentBy: user.name, persons,
    });
    await writeAudit(user, { action: "CAMP_SENT_TO_BILLING", entityType: "CAMP", entityId: campId, newState: { people: persons.length, duplicate: r.duplicate, crmCamp: r.campCode, noTests: noTests.length } });
    return { ok: true, data: { personCount: r.personCount, duplicate: r.duplicate, campCode: r.campCode, noTests: noTests.length } };
  } catch (e) { return fail(e); }
}

/** The company whose invoices this person may see. */
async function billingClient(wanted?: string | null) {
  const user = await requireUser([...VIEW_ROLES]);
  const clientId = isClientScoped(user.role) ? user.assignedClientId : wanted || null;
  if (!clientId) throw new ValidationError("Choose a company.");
  const c = (await db.select({ id: clients.id, deletedAt: clients.deletedAt }).from(clients).where(eq(clients.id, clientId)).limit(1))[0];
  if (!c || c.deletedAt) throw new ValidationError("Company not found.");
  return { user, clientId };
}

export interface BillingInvoiceRow {
  id: string; number: string; kind: string; status: string; issueDate: string; dueDate: string | null;
  camp: { name: string; ohcCampId: string | null; startDate: string } | null;
  people: number; subtotal: number; taxTotal: number; total: number; credit: number; received: number; outstanding: number; openDisputes: number; disputes: number;
}

export async function getBillingInvoices(clientId?: string | null): Promise<Result<{ invoices: BillingInvoiceRow[] }>> {
  try {
    await requireUser([...VIEW_ROLES]);
    const { clientId: cid } = await billingClient(clientId);
    const r = await crmCall<{ invoices: BillingInvoiceRow[] }>("invoices", { ohcClientId: cid });
    return { ok: true, data: { invoices: r.invoices } };
  } catch (e) { return fail(e); }
}

export interface BillingInvoiceDetail {
  id: string; number: string; kind: string; status: string; issueDate: string; dueDate: string | null; taxMode: string;
  camp: { name: string; startDate: string; endDate: string | null } | null;
  subtotal: number; cgst: number; sgst: number; igst: number; total: number;
  balance: { payable: number; credit: number; debit: number; received: number; tds: number; outstanding: number };
  sections: { agencyId: string | null; agencyName: string; amount: number; persons: number; lines: { description: string; quantity: number; rate: number; amount: number }[] }[];
  persons: { id: string; agencyId: string | null; agencyName: string; empCode: string; name: string; uhid: string | null; employeeType: string | null; packageName: string | null; packageAmount: number; extras: { code: string; name: string; rate: number }[]; total: number }[];
  notes: { number: string; kind: string; issueDate: string; reason: string; total: number }[];
  payments: { paidOn: string; amount: number; tds: number }[];
  disputes: { id: string; number: string; scope: string; about: string; reason: string; description: string; claimedAmount: number; acceptedAmount: number; status: string; resolution: string | null; resolvedAt: string | null; creditNote: { number: string; total: number } | null; raisedByName: string; createdAt: string; messages: { author: string; authorName: string; body: string; createdAt: string }[] }[];
}

export async function getBillingInvoice(invoiceId: string, clientId?: string | null): Promise<Result<BillingInvoiceDetail>> {
  try {
    await requireUser([...VIEW_ROLES]);
    const { clientId: cid } = await billingClient(clientId);
    return { ok: true, data: await crmCall<BillingInvoiceDetail>("invoice", { ohcClientId: cid, invoiceId }) };
  } catch (e) { return fail(e); }
}

/** HR / client coordinator only (admins see, they do not dispute on the client's behalf here). */
export async function raiseBillingDispute(input: { invoiceId: string; scope: "INVOICE" | "AGENCY" | "PERSON"; agencyId?: string | null; personLineId?: string | null; reason: string; description: string; claimedAmount?: number | null }): Promise<Result<{ number: string }>> {
  try {
    const user = await requireUser([...DISPUTE_ROLES]);
    const { clientId } = await billingClient();
    const description = (input.description ?? "").trim();
    if (description.length < 5) throw new ValidationError("Please describe the problem (at least a few words).");
    const r = await crmCall<{ id: string; number: string }>("dispute", {
      ohcClientId: clientId, invoiceId: input.invoiceId, scope: input.scope, agencyId: input.agencyId ?? null, personLineId: input.personLineId ?? null,
      reason: input.reason, description: description.slice(0, 2000), claimedAmount: input.claimedAmount ?? null,
      raisedByName: user.name, raisedByEmail: user.email, ohcUserId: user.id,
    });
    await writeAudit(user, { action: "BILLING_DISPUTE_RAISED", entityType: "INVOICE", entityId: input.invoiceId, newState: { dispute: r.number, scope: input.scope, reason: input.reason } });
    return { ok: true, data: { number: r.number } };
  } catch (e) { return fail(e); }
}

export async function replyBillingDispute(disputeId: string, body: string): Promise<Result<null>> {
  try {
    const user = await requireUser([...DISPUTE_ROLES]);
    const { clientId } = await billingClient();
    await crmCall("dispute-message", { ohcClientId: clientId, disputeId, authorName: user.name, body: (body ?? "").trim().slice(0, 4000) });
    await writeAudit(user, { action: "BILLING_DISPUTE_REPLY", entityType: "DISPUTE", entityId: disputeId });
    return { ok: true, data: null };
  } catch (e) { return fail(e); }
}

export async function withdrawBillingDispute(disputeId: string): Promise<Result<null>> {
  try {
    const user = await requireUser([...DISPUTE_ROLES]);
    const { clientId } = await billingClient();
    await crmCall("dispute-withdraw", { ohcClientId: clientId, disputeId, byName: user.name });
    await writeAudit(user, { action: "BILLING_DISPUTE_WITHDRAWN", entityType: "DISPUTE", entityId: disputeId });
    return { ok: true, data: null };
  } catch (e) { return fail(e); }
}
