"use server";
// BILLING LINK (owner 15-12-2026): the CRM (Vyora CareOS) makes the invoices; this system
//  - sends a camp's per-person workload to the CRM (Super Admin / Admin, "Send to billing"),
//  - shows the client's HR their invoices (agency-wise + person list) and lets them raise / follow disputes.
// HR only ever sees their own company (assignedClientId); admins may open any company read-only.
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agencies, camps, clients, diagnosticRecords, employees, services, stationChecklist } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { isClientScoped } from "@/lib/policy";
import { crmCall, crmConfigured } from "@/lib/crm-link";
import { buildBillingPersons, type BillingService, type LabStatus } from "@/lib/billing-workload";
import { getCampServiceConfig } from "@/lib/camp-config";
import { labTestStates, BLOOD_GROUP_KEY } from "@/lib/lab-pending";
import { isBloodGroupTest } from "@/lib/lab-library";
import { REPORT_FOLLOWS_STATIONS, reportFollowsStations } from "@/lib/report-follows";
import { plannedTests, visitTests } from "@/lib/visit-tests";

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

/**
 * Super Admin / Admin: send the camp's checked-in people + tests ACTUALLY DONE to the CRM (same list twice = no change).
 * Owner 19-12-2026: done = charged, not done = not charged (see lib/billing-workload.ts for what "done" means).
 */
export async function sendCampToBilling(campId: string): Promise<Result<{ personCount: number; duplicate: boolean; campCode: string; noTests: number }>> {
  try {
    const user = await requireUser([...SENDER_ROLES]);
    const camp = (await db.select().from(camps).where(eq(camps.id, campId)).limit(1))[0];
    if (!camp || camp.deletedAt) throw new ValidationError("Camp not found.");
    if (camp.offlineLinkId) throw new ValidationError("This camp is running on a camp laptop – upload it first, then send to billing.");
    const people = await db
      .select({ id: employees.id, empCode: employees.empCode, fullName: employees.fullName, uhid: employees.uhid, agencyId: employees.agencyId, agencyName: agencies.name, employeeType: employees.employeeType, assignedServiceIds: employees.assignedServiceIds, plannedServiceIds: employees.plannedServiceIds, checkedInAt: employees.checkedInAt })
      .from(employees).leftJoin(agencies, eq(agencies.id, employees.agencyId))
      .where(and(eq(employees.campId, campId), eq(employees.checkInStatus, "CHECKED_IN")));
    if (!people.length) throw new ValidationError("No checked-in people in this camp.");
    const cfg = await getCampServiceConfig(campId);
    const snapServices: BillingService[] = cfg.services.map((s) => ({ id: s.id, code: s.code, name: s.name, station: s.station ?? null }));
    const visit = new Map(people.map((p) => [p.id, visitTests(p.assignedServiceIds, cfg.serviceIds, cfg.optionalServiceIds)]));
    const allIds = [...new Set([...visit.values()].flat())];
    const missing = allIds.filter((id) => !snapServices.some((s) => s.id === id));
    const extra = missing.length ? await db.select({ id: services.id, code: services.code, name: services.name, station: services.station }).from(services).where(inArray(services.id, missing)) : [];
    const allServices: BillingService[] = [...snapServices, ...extra.map((s) => ({ ...s, station: s.station ?? null }))];
    const ids = people.map((p) => p.id);
    const [desks, recs, labRecs, follows, labStates] = await Promise.all([
      db.select({ e: stationChecklist.employeeId, st: stationChecklist.station, a: stationChecklist.arrivalStatus }).from(stationChecklist).where(eq(stationChecklist.campId, campId)),
      db.selectDistinct({ e: diagnosticRecords.employeeId, st: diagnosticRecords.station }).from(diagnosticRecords).where(eq(diagnosticRecords.campId, campId)),
      db.select({ e: diagnosticRecords.employeeId, x: diagnosticRecords.extraServiceIds }).from(diagnosticRecords).where(and(eq(diagnosticRecords.campId, campId), eq(diagnosticRecords.station, "PATHOLOGY_LAB"))).orderBy(desc(diagnosticRecords.createdAt)),
      reportFollowsStations(campId),
      labTestStates(campId, ids),
    ]);
    const deskStatus = new Map<string, Map<string, string>>();
    for (const d of desks) { const m = deskStatus.get(d.e) ?? new Map<string, string>(); m.set(d.st, d.a); deskStatus.set(d.e, m); }
    const records = new Set(recs.map((r) => `${r.e}|${r.st}`));
    const recordStations = new Set<string>([...recs.map((r) => String(r.st)), ...REPORT_FOLLOWS_STATIONS]);
    recordStations.delete("PATHOLOGY_LAB");
    // lab tests added at the lab desk as "Extra" live on the latest lab result only
    const labExtras = new Map<string, string[]>();
    for (const r of labRecs) if (!labExtras.has(r.e)) labExtras.set(r.e, r.x ?? []);
    const lab = new Map<string, Map<string, LabStatus>>();
    for (const p of people) {
      const m = new Map<string, LabStatus>();
      const bgIds = (visit.get(p.id) ?? []).filter((id) => isBloodGroupTest(allServices.find((s) => s.id === id)?.code));
      for (const t of labStates.get(p.id) ?? []) {
        if (t.key === BLOOD_GROUP_KEY) for (const id of bgIds) m.set(id, t.status);
        else m.set(t.key, t.status);
      }
      lab.set(p.id, m);
    }
    const { persons, noTests } = buildBillingPersons(
      people.map((p) => ({
        id: p.id, empCode: p.empCode, fullName: p.fullName, uhid: p.uhid, agencyId: p.agencyId, agencyName: p.agencyName ?? null, employeeType: p.employeeType,
        visitServiceIds: visit.get(p.id) ?? [], plannedServiceIds: plannedTests(p.plannedServiceIds, cfg.serviceIds, cfg.optionalServiceIds),
        visitDate: p.checkedInAt ? p.checkedInAt.toISOString().slice(0, 10) : null,
      })),
      allServices, { deskStatus, records, recordStations, followsStations: follows, lab, labExtras }, camp.configSnapshot?.packageName ?? null,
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
  /** Owner 19-12-2026: payer COMPANY = "Paid by <company>" section; listRate = before discount; notes per person. */
  includedItems?: string[];
  sections: { agencyId: string | null; agencyName: string; payer?: "AGENCY" | "COMPANY"; amount: number; persons: number; lines: { description: string; quantity: number; rate: number; listRate?: number | null; amount: number }[] }[];
  persons: { id: string; agencyId: string | null; agencyName: string; empCode: string; name: string; uhid: string | null; employeeType: string | null; packageName: string | null; packageAmount: number; extras: { code: string; name: string; rate: number; paidBy?: "AGENCY" | "COMPANY" }[]; agencyAmount?: number; companyAmount?: number; flags?: string[]; total: number }[];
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
