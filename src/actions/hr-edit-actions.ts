"use server";
// CLIENT HR EDITS EMPLOYEE DETAILS (owner 07-12-2026, "Both"):
//  * Super Admin turns on "HR may edit" per client (clients.hr_can_edit_employees) → HR changes details directly.
//  * Switched off, or the person's report is already signed → HR sends a request; Coordinator / Super Admin approves.
//  * Fields: name, department, designation, DOB / age, gender, phone, agency. Tests: visit-test-actions.
//  * Only the HR's own company; never while the camp is on a camp laptop; every change logged with old / new value.
import { and, desc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, withTransaction } from "@/db";
import { agencies, camps, clientEmployees, clients, doctorReviews, employeeDetailRequests, employees, persons } from "@/db/schema";
import { assertCampWritable, assertEmployeeInCamp, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, cleanText, toActionError } from "@/lib/action-errors";
import { isClientScoped } from "@/lib/policy";

const HR_ROLES = ["CLIENT_HR", "CLIENT_COORDINATOR"] as const;
const DECIDE_ROLES = ["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"] as const;

const HR_EDIT_FIELDS = ["fullName", "department", "designation", "dob", "age", "gender", "phone", "agencyId"] as const;
type Field = (typeof HR_EDIT_FIELDS)[number];
type Details = Record<Field, string | null>;
const LABEL: Record<Field, string> = { fullName: "Name", department: "Department", designation: "Designation", dob: "Date of birth", age: "Age", gender: "Gender", phone: "Phone", agencyId: "Agency" };

/** Typed values → clean values (or a clear error). */
function clean(raw: Partial<Record<Field, unknown>>): Partial<Details> {
  const out: Partial<Details> = {};
  for (const f of HR_EDIT_FIELDS) {
    if (!(f in raw)) continue;
    const v = cleanText(raw[f] == null ? "" : String(raw[f]))?.slice(0, 120) ?? null;
    if (f === "fullName" && !v) throw new ValidationError("Name cannot be empty.");
    if (f === "dob" && v) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(v).getTime())) throw new ValidationError("Date of birth: use the date picker.");
      const y = new Date(v).getFullYear();
      if (y < 1930 || new Date(v) > new Date()) throw new ValidationError("Date of birth looks wrong.");
    }
    if (f === "age" && v && !(Number.isInteger(Number(v)) && Number(v) >= 14 && Number(v) <= 100)) throw new ValidationError("Age must be a number between 14 and 100.");
    if (f === "gender" && v && !["Male", "Female", "Other", "MALE", "FEMALE", "OTHER", "M", "F"].includes(v)) throw new ValidationError("Choose a gender.");
    if (f === "phone" && v && !/^[+\d][\d\s-]{6,19}$/.test(v)) throw new ValidationError("Phone number looks wrong.");
    out[f] = v;
  }
  return out;
}

async function loadEmp(employeeId: string) {
  return (
    await db
      .select({
        id: employees.id, campId: employees.campId, clientId: employees.clientId, personId: employees.personId, clientEmployeeId: employees.clientEmployeeId,
        fullName: employees.fullName, department: employees.department, designation: employees.designation, dob: employees.dob, age: employees.age,
        gender: employees.gender, phone: employees.phone, agencyId: employees.agencyId,
        canEdit: clients.hrCanEditEmployees, signed: doctorReviews.isSigned,
      })
      .from(employees)
      .innerJoin(clients, eq(clients.id, employees.clientId))
      .leftJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
      .where(eq(employees.id, employeeId))
      .limit(1)
  )[0];
}
const current = (e: NonNullable<Awaited<ReturnType<typeof loadEmp>>>): Details => ({
  fullName: e.fullName, department: e.department, designation: e.designation, dob: e.dob ? String(e.dob) : null, age: e.age == null ? null : String(e.age),
  gender: e.gender, phone: e.phone, agencyId: e.agencyId,
});

/** The edit form: current details, agencies of the company, and whether HR may save directly. */
export async function getHrEditForm(employeeId: string) {
  try {
    const user = await requireUser([...HR_ROLES]);
    const e = await loadEmp(employeeId);
    if (!e?.campId || !user.assignedClientId || e.clientId !== user.assignedClientId) throw new ValidationError("Employee not found.");
    await assertEmployeeInCamp(user, employeeId, e.campId);
    const list = await db.select({ id: agencies.id, name: agencies.name }).from(agencies).where(eq(agencies.clientId, e.clientId)).orderBy(agencies.name);
    const open = await db.select({ id: employeeDetailRequests.id }).from(employeeDetailRequests).where(and(eq(employeeDetailRequests.employeeId, employeeId), eq(employeeDetailRequests.status, "OPEN"))).limit(1);
    return { success: true as const, details: current(e), agencies: list, direct: Boolean(e.canEdit) && !e.signed, signed: Boolean(e.signed), requestWaiting: open.length > 0 };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not open the employee.") };
  }
}

/** Writes changed details to the visit, the person and the employment (same person in later camps). */
async function applyDetails(actor: { id: string; name: string; role: string }, e: NonNullable<Awaited<ReturnType<typeof loadEmp>>>, changes: Partial<Details>, via: string) {
  const camp = (await db.select({ id: camps.id, clientId: camps.clientId, status: camps.status, offlineLinkId: camps.offlineLinkId }).from(camps).where(eq(camps.id, e.campId!)).limit(1))[0];
  await assertCampWritable(camp);
  if (changes.agencyId) {
    const a = (await db.select({ clientId: agencies.clientId }).from(agencies).where(eq(agencies.id, changes.agencyId)).limit(1))[0];
    if (!a || a.clientId !== e.clientId) throw new ValidationError("Agency not found for this company.");
  }
  const now = new Date();
  const visit: Record<string, unknown> = {};
  if ("fullName" in changes) visit.fullName = changes.fullName;
  if ("department" in changes) visit.department = changes.department;
  if ("designation" in changes) visit.designation = changes.designation;
  if ("dob" in changes) visit.dob = changes.dob;
  if ("age" in changes) visit.age = changes.age == null ? null : Number(changes.age);
  if ("gender" in changes) visit.gender = changes.gender;
  if ("phone" in changes) visit.phone = changes.phone;
  if ("agencyId" in changes) visit.agencyId = changes.agencyId;
  await withTransaction(async (tx) => {
    await tx.update(employees).set({ ...visit, detailsEditedAt: now, detailsEditedByName: `${actor.name} (${via})` }).where(eq(employees.id, e.id));
    const person: Record<string, unknown> = {};
    if ("fullName" in changes) person.fullName = changes.fullName;
    if ("dob" in changes) person.dob = changes.dob;
    if ("gender" in changes) person.gender = changes.gender;
    if ("phone" in changes) person.phone = changes.phone;
    if (e.personId && Object.keys(person).length) await tx.update(persons).set({ ...person, updatedAt: now }).where(eq(persons.id, e.personId));
    const job: Record<string, unknown> = {};
    if ("department" in changes) job.department = changes.department;
    if ("designation" in changes) job.designation = changes.designation;
    if ("agencyId" in changes) job.agencyId = changes.agencyId;
    if (e.clientEmployeeId && Object.keys(job).length) await tx.update(clientEmployees).set({ ...job, updatedAt: now }).where(eq(clientEmployees.id, e.clientEmployeeId));
  });
}

/** HR saves: directly when allowed, otherwise as a request. */
export async function hrSaveEmployeeDetails(input: { employeeId: string; details: Partial<Record<Field, unknown>>; note?: string }) {
  try {
    const user = await requireUser([...HR_ROLES]);
    const e = await loadEmp(input.employeeId);
    if (!e?.campId || !user.assignedClientId || e.clientId !== user.assignedClientId) throw new ValidationError("Employee not found.");
    await assertEmployeeInCamp(user, input.employeeId, e.campId);
    const before = current(e);
    const wanted = clean(input.details);
    const diff: Record<string, { from: unknown; to: unknown }> = {};
    for (const [k, v] of Object.entries(wanted) as [Field, string | null][]) if (String(v ?? "") !== String(before[k] ?? "")) diff[k] = { from: before[k], to: v };
    if (!Object.keys(diff).length) return { success: true as const, applied: false as const, nothing: true as const };
    const note = cleanText(input.note)?.slice(0, 500) ?? null;
    if (e.canEdit && !e.signed) {
      await applyDetails(user, e, Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.to])) as Partial<Details>, "HR");
      await writeAudit(user, { action: "HR_DETAILS_EDITED", entityType: "EMPLOYEE", entityId: e.id, previousState: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.from])), newState: { ...Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.to])), note } });
      return { success: true as const, applied: true as const };
    }
    const open = await db.select({ id: employeeDetailRequests.id }).from(employeeDetailRequests).where(and(eq(employeeDetailRequests.employeeId, e.id), eq(employeeDetailRequests.status, "OPEN"))).limit(1);
    if (open.length) throw new ValidationError("A change request for this employee is already waiting for approval.");
    const id = `edr_${nanoid(12)}`;
    await db.insert(employeeDetailRequests).values({ id, clientId: e.clientId, campId: e.campId, employeeId: e.id, changes: diff, note, requestedById: user.id, requestedByName: user.name });
    await writeAudit(user, { action: "HR_DETAILS_CHANGE_REQUESTED", entityType: "EMPLOYEE", entityId: e.id, newState: { requestId: id, changes: diff, note } });
    return { success: true as const, applied: false as const, requested: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not save.") };
  }
}

/** Detail change requests: client HR sees their own, Vyora (Coordinator / Super Admin) sees all. */
export async function listEmployeeDetailRequests(filter: "open" | "all" = "open") {
  try {
    const user = await requireUser([...DECIDE_ROLES, ...HR_ROLES]);
    const scope = isClientScoped(user.role) ? user.assignedClientId : null;
    if (isClientScoped(user.role) && !scope) return [];
    const rows = await db
      .select({
        id: employeeDetailRequests.id, status: employeeDetailRequests.status, changes: employeeDetailRequests.changes, note: employeeDetailRequests.note,
        requestedByName: employeeDetailRequests.requestedByName, decidedByName: employeeDetailRequests.decidedByName, decisionNote: employeeDetailRequests.decisionNote,
        createdAt: employeeDetailRequests.createdAt, employeeName: employees.fullName, empCode: employees.empCode, clientName: clients.name, campName: camps.name,
      })
      .from(employeeDetailRequests)
      .innerJoin(employees, eq(employees.id, employeeDetailRequests.employeeId))
      .innerJoin(clients, eq(clients.id, employeeDetailRequests.clientId))
      .innerJoin(camps, eq(camps.id, employeeDetailRequests.campId))
      .where(and(...(scope ? [eq(employeeDetailRequests.clientId, scope)] : []), ...(filter === "open" ? [eq(employeeDetailRequests.status, "OPEN")] : [])))
      .orderBy(desc(employeeDetailRequests.createdAt))
      .limit(300);
    // agency ids → names for display
    const ids = Array.from(new Set(rows.flatMap((r) => [r.changes.agencyId?.from, r.changes.agencyId?.to]).filter((x): x is string => typeof x === "string")));
    const names = new Map(ids.length ? (await db.select({ id: agencies.id, name: agencies.name }).from(agencies)).filter((a) => ids.includes(a.id)).map((a) => [a.id, a.name]) : []);
    return rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      lines: Object.entries(r.changes).map(([k, v]) => {
        const show = (x: unknown) => (k === "agencyId" ? (x ? names.get(String(x)) ?? "?" : "Direct Payroll") : x == null || x === "" ? "–" : String(x));
        return { field: LABEL[k as Field] ?? k, from: show(v.from), to: show(v.to) };
      }),
    }));
  } catch {
    return [];
  }
}

export async function decideEmployeeDetailRequest(input: { id: string; approve: boolean; note?: string }) {
  try {
    const user = await requireUser([...DECIDE_ROLES]);
    const r = (await db.select().from(employeeDetailRequests).where(eq(employeeDetailRequests.id, input.id)).limit(1))[0];
    if (!r || r.status !== "OPEN") throw new ValidationError("This request is already decided.");
    await assertEmployeeInCamp(user, r.employeeId, r.campId);
    const note = cleanText(input.note)?.slice(0, 500) ?? null;
    if (input.approve) {
      const e = await loadEmp(r.employeeId);
      if (!e?.campId) throw new ValidationError("Employee not found.");
      await applyDetails(user, e, Object.fromEntries(Object.entries(r.changes).map(([k, v]) => [k, v.to])) as Partial<Details>, `HR request by ${r.requestedByName}`);
    }
    await db.update(employeeDetailRequests).set({ status: input.approve ? "APPROVED" : "REJECTED", decidedByName: user.name, decisionNote: note, decidedAt: new Date() }).where(eq(employeeDetailRequests.id, r.id));
    await writeAudit(user, { action: input.approve ? "HR_DETAILS_CHANGE_APPROVED" : "HR_DETAILS_CHANGE_REJECTED", entityType: "EMPLOYEE", entityId: r.employeeId, previousState: input.approve ? Object.fromEntries(Object.entries(r.changes).map(([k, v]) => [k, v.from])) : undefined, newState: { requestId: r.id, note, ...(input.approve ? Object.fromEntries(Object.entries(r.changes).map(([k, v]) => [k, v.to])) : {}) } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not decide the request.") };
  }
}
