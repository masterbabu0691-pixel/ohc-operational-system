"use server";
// Phlebotomy → lab handover sheets (owner decision 30-11-2026):
//  - one Excel per handover batch with ONLY the people in that batch (batch no. in the file + sheet),
//  - the batches list (download any old batch again),
//  - "collected, not yet handed over" (who is still waiting at the camp).
import { db } from "@/db";
import { agencies, camps, clients, employees, phlebotomyHandovers } from "@/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { requireStationRead } from "@/lib/authz";
import { loadSamplesConfig, neededSamplesFor } from "@/lib/sample-store";
import { toActionError } from "@/lib/action-errors";

export type HandoverSheet = {
  title: string;
  fileName: string;
  info: [string, string][];
  columns: string[];
  rows: (string | number)[][];
};

function stamp(d: Date | string | null | undefined) {
  if (!d) return "-";
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return "-";
  return t.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

async function campHeader(campId: string) {
  const c = (
    await db
      .select({ campName: camps.name, clientName: clients.name })
      .from(camps)
      .innerJoin(clients, eq(clients.id, camps.clientId))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  return { campName: c?.campName || "Camp", clientName: c?.clientName || "Client" };
}

/** One row per person: every sample this person needs, and whether it is in the bag. */
async function sampleRows(campId: string, ids: string[]) {
  if (!ids.length) return { columns: [] as string[], rows: [] as (string | number)[][] };
  const people = await db
    .select({
      id: employees.id,
      uhid: employees.uhid,
      empCode: employees.empCode,
      fullName: employees.fullName,
      age: employees.age,
      gender: employees.gender,
      agencyName: agencies.name,
      labKitBarcode: employees.labKitBarcode,
      bloodCollected: employees.bloodCollected,
      urineCollected: employees.urineCollected,
      extraSamples: employees.extraSamples,
      specialContainerRequired: employees.specialContainerRequired,
      specialContainerName: employees.specialContainerName,
      specialContainerCollected: employees.specialContainerCollected,
      samplesCollectedAt: employees.samplesCollectedAt,
    })
    .from(employees)
    .leftJoin(agencies, eq(agencies.id, employees.agencyId))
    .where(and(eq(employees.campId, campId), inArray(employees.id, ids)))
    .orderBy(employees.fullName);
  const config = await loadSamplesConfig();
  const needed = await neededSamplesFor(campId, ids, config);
  const extraKeys = Array.from(new Set(people.flatMap((p) => needed.get(p.id) ?? [])));
  const nameOf = (k: string) => config.samples.find((s) => s.key === k)?.name || k;
  const anySpecial = people.some((p) => p.specialContainerRequired);
  const columns = [
    "Sr No",
    "Kit Barcode",
    "UHID",
    "Emp ID",
    "Employee Name",
    "Age",
    "Sex",
    "Agency",
    "Blood",
    "Urine",
    ...extraKeys.map(nameOf),
    ...(anySpecial ? ["Special Container"] : []),
    "Collected At",
  ];
  const yes = (b: boolean) => (b ? "Yes" : "No");
  const rows = people.map((p, i) => {
    const mine = needed.get(p.id) ?? [];
    return [
      i + 1,
      p.labKitBarcode || "-",
      p.uhid,
      p.empCode,
      p.fullName,
      p.age ?? "",
      p.gender || "",
      p.agencyName || "Direct Payroll",
      yes(p.bloodCollected),
      yes(p.urineCollected),
      ...extraKeys.map((k) => (mine.includes(k) ? yes(Boolean(p.extraSamples?.[k])) : "-")),
      ...(anySpecial
        ? [p.specialContainerRequired ? `${p.specialContainerName || "Special"}: ${yes(p.specialContainerCollected)}` : "-"]
        : []),
      stamp(p.samplesCollectedAt),
    ];
  });
  return { columns, rows };
}

/** Every handover batch of the camp, newest first. */
export async function getHandoverBatches(campId: string) {
  try {
    await requireStationRead("PHLEBOTOMY", campId);
    const rows = await db
      .select({
        batchNumber: phlebotomyHandovers.batchNumber,
        handoverType: phlebotomyHandovers.handoverType,
        phleboName: phlebotomyHandovers.phleboName,
        riderName: phlebotomyHandovers.riderName,
        count: phlebotomyHandovers.totalVerifiedCount,
        handedOverAt: phlebotomyHandovers.handedOverAt,
      })
      .from(phlebotomyHandovers)
      .where(eq(phlebotomyHandovers.campId, campId))
      .orderBy(desc(phlebotomyHandovers.batchNumber));
    return { success: true as const, batches: rows.map((r) => ({ ...r, handedOverAt: stamp(r.handedOverAt) })) };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err), batches: [] };
  }
}

/** The sheet of ONE batch: only the people handed over in it. */
export async function getHandoverBatchSheet(campId: string, batchNumber: number) {
  try {
    await requireStationRead("PHLEBOTOMY", campId);
    const b = (
      await db
        .select()
        .from(phlebotomyHandovers)
        .where(and(eq(phlebotomyHandovers.campId, campId), eq(phlebotomyHandovers.batchNumber, Number(batchNumber))))
        .limit(1)
    )[0];
    if (!b) return { success: false as const, error: `Batch #${batchNumber} not found in this camp.` };
    const { campName, clientName } = await campHeader(campId);
    const { columns, rows } = await sampleRows(campId, (b.verifiedEmployeeIds as string[]) || []);
    const sheet: HandoverSheet = {
      title: `Lab Handover – Batch #${b.batchNumber}`,
      fileName: `Handover_Batch_${b.batchNumber}_${safe(campName)}.xlsx`,
      info: [
        ["Batch No.", `#${b.batchNumber}`],
        ["Client", clientName],
        ["Camp", campName],
        ["Handover", b.handoverType === "RIDER_TO_LAB" ? "Rider → Laboratory" : "Camp → Rider"],
        ["Handed over at", stamp(b.handedOverAt)],
        ["Phlebotomist", b.phleboName],
        ["Rider", b.riderName],
        ["Samples (people)", String(rows.length)],
      ],
      columns,
      rows,
    };
    return { success: true as const, sheet };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** People whose samples are collected but who are not in any handover batch yet. */
export async function getNotHandedOverSheet(campId: string) {
  try {
    await requireStationRead("PHLEBOTOMY", campId);
    const ids = (
      await db
        .select({ id: employees.id, b: employees.bloodCollected, u: employees.urineCollected, s: employees.specialContainerCollected, x: employees.extraSamples })
        .from(employees)
        .where(and(eq(employees.campId, campId), eq(employees.handoverVerified, false)))
    )
      .filter((r) => r.b || r.u || r.s || Object.keys(r.x ?? {}).length > 0)
      .map((r) => r.id);
    const { campName, clientName } = await campHeader(campId);
    const { columns, rows } = await sampleRows(campId, ids);
    const sheet: HandoverSheet = {
      title: "Collected – not yet handed over",
      fileName: `Not_Handed_Over_${safe(campName)}.xlsx`,
      info: [
        ["Client", clientName],
        ["Camp", campName],
        ["Prepared at", stamp(new Date())],
        ["People waiting", String(rows.length)],
      ],
      columns,
      rows,
    };
    return { success: true as const, sheet };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}
