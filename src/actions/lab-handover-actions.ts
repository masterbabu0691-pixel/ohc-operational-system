// src/actions/lab-handover-actions.ts
// Hard-copy lab report handover (owner 17-12-2026): the lab delivers paper reports for a client (one or many camp
// locations); staff scan the lab kit barcode on each report → it is marked "hard copy received" in a delivery batch
// and the screen tells which pile it goes to (camp location → agency). Pending = people with a kit but no report.
"use server";

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { agencies, camps, clients, employees, labReportBatches, labReportReceipts } from "@/db/schema";
import { clinicianDisplayName, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { LAB_HANDOVER_ROLES } from "@/lib/policy";
import { visibleReportCamps } from "@/lib/report-scope";
import { kitMatches, scanCandidates } from "@/lib/lab-handover";

/** Clients (with their camp locations) this person may work on. */
export async function getLabHandoverOptions() {
  try {
    const user = await requireUser(LAB_HANDOVER_ROLES);
    const list = await visibleReportCamps(user);
    const byClient = new Map<string, { clientId: string; client: string; camps: { id: string; name: string }[] }>();
    for (const c of list) {
      const x = byClient.get(c.clientId) ?? { clientId: c.clientId, client: c.client, camps: [] };
      x.camps.push({ id: c.id, name: c.name });
      byClient.set(c.clientId, x);
    }
    return { success: true as const, clients: Array.from(byClient.values()).sort((a, b) => a.client.localeCompare(b.client)) };
  } catch (err) {
    return { success: false as const, error: toActionError(err), clients: [] };
  }
}

async function clientCamps(user: Awaited<ReturnType<typeof requireUser>>, clientId: string) {
  const camps0 = (await visibleReportCamps(user)).filter((c) => c.clientId === clientId);
  if (!camps0.length) throw new ValidationError("This client has no camps you can work on.");
  return camps0;
}

/** Everything the screen needs for a client: expected reports (people with a kit), who is received, batches. */
export async function getLabHandoverState(clientId: string) {
  try {
    const user = await requireUser(LAB_HANDOVER_ROLES);
    const cs = await clientCamps(user, clientId);
    const campIds = cs.map((c) => c.id);
    const campName = new Map(cs.map((c) => [c.id, c.name]));
    const [rows, batches] = await Promise.all([
      db
        .select({
          id: employees.id, uhid: employees.uhid, empCode: employees.empCode, name: employees.fullName, kit: employees.labKitBarcode,
          campId: employees.campId, agency: agencies.name,
          receivedAt: labReportReceipts.scannedAt, batchId: labReportReceipts.batchId, receivedBy: labReportReceipts.scannedByName, receiptId: labReportReceipts.id,
        })
        .from(employees)
        .leftJoin(agencies, eq(agencies.id, employees.agencyId))
        .leftJoin(labReportReceipts, eq(labReportReceipts.employeeId, employees.id))
        .where(and(inArray(employees.campId, campIds), sql`${employees.labKitBarcode} is not null and ${employees.labKitBarcode} <> ''`))
        .orderBy(employees.campId, employees.empCode),
      db
        .select({
          id: labReportBatches.id, name: labReportBatches.name, status: labReportBatches.status, createdBy: labReportBatches.createdByName,
          createdAt: labReportBatches.createdAt, closedAt: labReportBatches.closedAt,
          count: sql<number>`(select count(*)::int from lab_report_receipts r where r.batch_id = ${labReportBatches.id})`,
        })
        .from(labReportBatches)
        .where(eq(labReportBatches.clientId, clientId))
        .orderBy(desc(labReportBatches.createdAt)),
    ]);
    return {
      success: true as const,
      camps: cs.map((c) => ({ id: c.id, name: c.name })),
      people: rows.map((r) => ({
        employeeId: r.id, uhid: r.uhid, empCode: r.empCode, name: r.name, kit: r.kit ?? "", campId: r.campId ?? "", campName: campName.get(r.campId ?? "") ?? "",
        agency: r.agency ?? "Direct Payroll", receivedAt: r.receivedAt ? r.receivedAt.toISOString() : null, batchId: r.batchId, receivedBy: r.receivedBy, receiptId: r.receiptId,
      })),
      batches: batches.map((b) => ({ ...b, createdAt: b.createdAt.toISOString(), closedAt: b.closedAt ? b.closedAt.toISOString() : null, count: Number(b.count) })),
    };
  } catch (err) {
    return { success: false as const, error: toActionError(err), camps: [], people: [], batches: [] };
  }
}

/** Start a delivery batch (e.g. "Lab delivery 18-12 10:30"). */
export async function startLabBatch(clientId: string, name?: string) {
  try {
    const user = await requireUser(LAB_HANDOVER_ROLES);
    await clientCamps(user, clientId);
    const when = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    const id = `lrb_${nanoid(10)}`;
    const label = String(name ?? "").trim().slice(0, 80) || `Lab delivery ${when}`;
    await db.insert(labReportBatches).values({ id, clientId, name: label, createdById: user.id, createdByName: clinicianDisplayName(user) });
    await writeAudit(user, { action: "LAB_REPORT_BATCH_STARTED", entityType: "CLIENT", entityId: clientId, newState: { batchId: id, name: label } });
    return { success: true as const, batchId: id, name: label };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

export type ScanOutcome = "RECEIVED" | "ALREADY" | "NOT_FOUND" | "OTHER_CLIENT" | "BATCH_CLOSED";

/** One scan: find the person by kit barcode (this client only) and mark the hard copy received in the batch. */
export async function scanLabReport(batchId: string, code: string) {
  try {
    const user = await requireUser(LAB_HANDOVER_ROLES);
    const batch = (await db.select().from(labReportBatches).where(eq(labReportBatches.id, batchId)).limit(1))[0];
    if (!batch) throw new ValidationError("Batch not found.");
    const cs = await clientCamps(user, batch.clientId);
    const cands = scanCandidates(code);
    if (!cands.length) return { success: true as const, outcome: "NOT_FOUND" as ScanOutcome, code };
    if (batch.status !== "OPEN") return { success: true as const, outcome: "BATCH_CLOSED" as ScanOutcome, code };
    // kit numbers are unique; match exactly or by the kit's main number (tube suffix / scanner check digit)
    const like = cands.map((c) => `${c}%`);
    const found = await db
      .select({ id: employees.id, uhid: employees.uhid, empCode: employees.empCode, name: employees.fullName, kit: employees.labKitBarcode, campId: employees.campId, clientId: camps.clientId, campName: camps.name, clientName: clients.name, agency: agencies.name })
      .from(employees)
      .innerJoin(camps, eq(camps.id, employees.campId))
      .innerJoin(clients, eq(clients.id, camps.clientId))
      .leftJoin(agencies, eq(agencies.id, employees.agencyId))
      .where(sql.join(like.map((l) => sql`upper(${employees.labKitBarcode}) like ${l}`), sql` or `))
      .limit(20);
    const hits = found.filter((f) => kitMatches(f.kit, cands));
    const mine = hits.filter((h) => cs.some((c) => c.id === h.campId));
    if (!mine.length) {
      const other = hits[0];
      return other
        ? { success: true as const, outcome: "OTHER_CLIENT" as ScanOutcome, code, otherClient: other.clientName, otherCamp: other.campName }
        : { success: true as const, outcome: "NOT_FOUND" as ScanOutcome, code };
    }
    const p = { ...mine[0], campId: mine[0].campId as string };
    const person = { employeeId: p.id, uhid: p.uhid, empCode: p.empCode, name: p.name, kit: p.kit ?? "", campId: p.campId, campName: p.campName, agency: p.agency ?? "Direct Payroll" };
    const prev = (await db
      .select({ at: labReportReceipts.scannedAt, by: labReportReceipts.scannedByName, batchName: labReportBatches.name })
      .from(labReportReceipts)
      .innerJoin(labReportBatches, eq(labReportBatches.id, labReportReceipts.batchId))
      .where(eq(labReportReceipts.employeeId, p.id))
      .limit(1))[0];
    if (prev) return { success: true as const, outcome: "ALREADY" as ScanOutcome, code, person, already: { at: prev.at.toISOString(), by: prev.by, batch: prev.batchName } };
    const receiptId = `lrr_${nanoid(12)}`;
    const name = clinicianDisplayName(user);
    const ins = await db
      .insert(labReportReceipts)
      .values({ id: receiptId, batchId, clientId: batch.clientId, campId: p.campId, employeeId: p.id, kitBarcode: (p.kit ?? code).slice(0, 40), scannedById: user.id, scannedByName: name })
      .onConflictDoNothing()
      .returning({ id: labReportReceipts.id });
    if (!ins.length) return { success: true as const, outcome: "ALREADY" as ScanOutcome, code, person, already: { at: new Date().toISOString(), by: "another device", batch: "just now" } };
    return { success: true as const, outcome: "RECEIVED" as ScanOutcome, code, person, receiptId, at: new Date().toISOString(), by: name };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Undo a wrong scan (only while its batch is open) – reason required, logged. */
export async function undoLabReceipt(receiptId: string, reason: string) {
  try {
    const user = await requireUser(LAB_HANDOVER_ROLES);
    const why = String(reason ?? "").trim();
    if (why.length < 3) throw new ValidationError("Write the reason (e.g. scanned the wrong report).");
    const r = (await db.select({ r: labReportReceipts, status: labReportBatches.status, clientId: labReportBatches.clientId }).from(labReportReceipts).innerJoin(labReportBatches, eq(labReportBatches.id, labReportReceipts.batchId)).where(eq(labReportReceipts.id, receiptId)).limit(1))[0];
    if (!r) throw new ValidationError("Scan not found.");
    await clientCamps(user, r.clientId);
    if (r.status !== "OPEN") throw new ValidationError("This batch is closed – a closed batch cannot be changed.");
    await db.delete(labReportReceipts).where(eq(labReportReceipts.id, receiptId));
    await writeAudit(user, { action: "LAB_REPORT_RECEIPT_UNDONE", entityType: "EMPLOYEE", entityId: r.r.employeeId, previousState: { ...r.r, scannedAt: r.r.scannedAt.toISOString() }, newState: { reason: why } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Close a delivery batch (no more scans into it). */
export async function closeLabBatch(batchId: string) {
  try {
    const user = await requireUser(LAB_HANDOVER_ROLES);
    const b = (await db.select().from(labReportBatches).where(eq(labReportBatches.id, batchId)).limit(1))[0];
    if (!b) throw new ValidationError("Batch not found.");
    await clientCamps(user, b.clientId);
    await db.update(labReportBatches).set({ status: "CLOSED", closedAt: new Date() }).where(eq(labReportBatches.id, batchId));
    const n = (await db.select({ n: sql<number>`count(*)::int` }).from(labReportReceipts).where(eq(labReportReceipts.batchId, batchId)))[0]?.n ?? 0;
    await writeAudit(user, { action: "LAB_REPORT_BATCH_CLOSED", entityType: "CLIENT", entityId: b.clientId, newState: { batchId, name: b.name, reports: Number(n) } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}
