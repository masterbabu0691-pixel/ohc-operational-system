"use server";
// CLIENT HR DASHBOARD (owner 02-12-2026): a client's HR / coordinator sees ONLY their own company –
// camp progress, fitness summary, employees + signed reports, downloads, and "Contact us" (WhatsApp, call,
// email, or a message to Vyora). Super Admin / Admin can open it for any client to see what HR sees.
// Every read is limited on the server to the signed-in person's client.
import { and, desc, eq, gte, isNull, notInArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { camps, clients, hrMessages, systemSettings } from "@/db/schema";
import { requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, cleanText, requireText, toActionError } from "@/lib/action-errors";
import { HIDDEN_CAMP_STATUSES } from "@/lib/camp-config";
import { CONTACT_SETTINGS_KEY, cleanPhone, loadVyoraContact, type VyoraContact } from "@/lib/contact-settings";
import { isClientScoped } from "@/lib/policy";
import { loadCms } from "@/lib/cms-store";
import { stationName } from "@/lib/cms";
import { loadDesksConfig } from "@/lib/desk-store";
import { findDesk } from "@/lib/desks";

const HR_VIEW_ROLES = ["CLIENT_HR", "CLIENT_COORDINATOR", "SUPER_ADMIN", "ADMIN"] as const;
const FOLLOW_UP = ["TEMPORARILY_UNFIT_FOLLOW_UP", "UNFIT", "FIT_WITH_CONDITION"];

/** The client this person may see: their own (HR) or the one an admin picked. */
function clientFor(user: { role: string; assignedClientId: string | null }, wanted?: string | null) {
  if (isClientScoped(user.role)) {
    if (!user.assignedClientId) throw new ValidationError("Your login is not linked to a company. Contact Vyora.");
    return user.assignedClientId;
  }
  return wanted || null;
}

/** A client login's own company (messages are only for client logins). */
function ownClient(user: { role: string; assignedClientId: string | null }): string {
  const id = clientFor(user);
  if (!id) throw new ValidationError("Your login is not linked to a company. Contact Vyora.");
  return id;
}

async function visibleCamps(clientId: string) {
  return db
    .select({ id: camps.id, name: camps.name, location: camps.location, startDate: camps.startDate, endDate: camps.endDate, completedAt: camps.completedAt })
    .from(camps)
    .where(and(eq(camps.clientId, clientId), notInArray(camps.status, HIDDEN_CAMP_STATUSES)))
    .orderBy(desc(camps.startDate));
}

const inList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}`), sql`, `);
const rowsOf = <T,>(r: unknown) => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];

/** Desks still open for a checked-in person (in queue or not yet visited). */
const PENDING_DESKS = sql`(select array_agg(p.station order by p.station) from station_checklist p where p.employee_id = e.id and p.arrival_status in (${"PENDING"}, ${"ARRIVED"}) and p.station not in (${"REGISTRATION"}, ${"DOCTOR_EXAMINATION"}))`;
/** Desks done after the camp (a person is "camp done" when only these are left). */
const POST_CAMP = ["PATHOLOGY_LAB", "OFFICE_DOCTOR_REVIEW", "DOCTOR_EXAMINATION", "REGISTRATION"];

async function deskLabeller() {
  const [cms, desks] = await Promise.all([loadCms(), loadDesksConfig()]);
  return (st: string) => (st === "PATHOLOGY_LAB" ? "Lab report" : st === "OFFICE_DOCTOR_REVIEW" ? "Doctor sign-off" : findDesk(desks, st)?.name ?? stationName(cms, st, "short"));
}

export async function getHrDashboard(input?: { clientId?: string | null; campId?: string | null }) {
  try {
    const user = await requireUser([...HR_VIEW_ROLES]);
    const clientId = clientFor(user, input?.clientId);
    // Admin without a chosen client: list of clients to pick from.
    const clientList = isClientScoped(user.role)
      ? []
      : await db.select({ id: clients.id, name: clients.name }).from(clients).where(isNull(clients.deletedAt)).orderBy(clients.name);
    if (!clientId) return { clientList, client: null };
    const client = (await db.select({ id: clients.id, name: clients.name, hide: clients.hideJudgementOnReports, deletedAt: clients.deletedAt }).from(clients).where(eq(clients.id, clientId)).limit(1))[0];
    if (!client || client.deletedAt) throw new ValidationError("Company not found.");
    const campList = await visibleCamps(clientId);
    const campIds = input?.campId && campList.some((c) => c.id === input.campId) ? [input.campId] : campList.map((c) => c.id);
    const hide = client.hide && isClientScoped(user.role); // judgement hidden from this client's logins

    const empty = { campId: "", total: 0, checkedIn: 0, signed: 0, fit: 0, cond: 0, followUp: 0, unfit: 0 };
    let perCamp: (typeof empty)[] = [];
    let departments: { department: string; total: number; checkedIn: number; signed: number; fit: number; cond: number; followUp: number; unfit: number }[] = [];
    let followUps: { id: string; campId: string; name: string; empCode: string | null; department: string | null; status: string; followUpDate: string | null }[] = [];
    if (campIds.length) {
      const agg = sql`count(*)::int total,
        count(*) filter (where e.checked_in_at is not null or e.check_in_status = 'CHECKED_IN')::int "checkedIn",
        count(r.id) filter (where r.is_signed)::int signed,
        count(r.id) filter (where r.is_signed and r.fitness_status = 'FIT')::int fit,
        count(r.id) filter (where r.is_signed and r.fitness_status = 'FIT_WITH_CONDITION')::int cond,
        count(r.id) filter (where r.is_signed and r.fitness_status = 'TEMPORARILY_UNFIT_FOLLOW_UP')::int "followUp",
        count(r.id) filter (where r.is_signed and r.fitness_status = 'UNFIT')::int unfit`;
      perCamp = rowsOf<typeof empty>(
        await db.execute(sql`select e.camp_id "campId", ${agg} from employees e left join doctor_reviews r on r.employee_id = e.id where e.camp_id in (${inList(campIds)}) group by e.camp_id`)
      );
      departments = rowsOf<(typeof departments)[number]>(
        await db.execute(sql`select coalesce(nullif(trim(e.department), ''), 'Not given') department, ${agg} from employees e left join doctor_reviews r on r.employee_id = e.id
          where e.camp_id in (${inList(campIds)}) group by 1 order by total desc limit 40`)
      );
      if (!hide) {
        followUps = rowsOf<(typeof followUps)[number]>(
          await db.execute(sql`select e.id, e.camp_id "campId", e.full_name name, e.emp_code "empCode", e.department, r.fitness_status status, r.follow_up_date::text "followUpDate"
            from doctor_reviews r join employees e on e.id = r.employee_id
            where r.is_signed and e.camp_id in (${inList(campIds)}) and r.fitness_status in (${inList(FOLLOW_UP)})
            order by r.follow_up_date nulls last, e.full_name limit 300`)
        );
      }
    }
    const sum = perCamp.reduce((a, c) => ({ total: a.total + c.total, checkedIn: a.checkedIn + c.checkedIn, signed: a.signed + c.signed, fit: a.fit + c.fit, cond: a.cond + c.cond, followUp: a.followUp + c.followUp, unfit: a.unfit + c.unfit }), { total: 0, checkedIn: 0, signed: 0, fit: 0, cond: 0, followUp: 0, unfit: 0 });
    const blankFitness = <T extends { fit: number; cond: number; followUp: number; unfit: number }>(o: T): T => (hide ? { ...o, fit: 0, cond: 0, followUp: 0, unfit: 0 } : o);
    return {
      clientList,
      client: { id: client.id, name: client.name },
      judgementHidden: hide,
      camps: campList.map((c) => ({
        ...c,
        startDate: String(c.startDate),
        endDate: String(c.endDate),
        completed: Boolean(c.completedAt),
        stats: blankFitness(perCamp.find((p) => p.campId === c.id) ?? { ...empty, campId: c.id }),
      })),
      totals: blankFitness(sum),
      departments: departments.map(blankFitness),
      followUps,
      selectedCampId: campIds.length === 1 ? campIds[0] : null,
    };
  } catch (err) {
    return { error: toActionError(err, "Could not load the dashboard.") } as const;
  }
}

export async function getHrEmployees(input: { clientId?: string | null; campId?: string | null; search?: string; status?: "all" | "pending" | "ready" | "followup"; offset?: number; agencyId?: string | null; pendingAt?: string | null; limit?: number }) {
  try {
    const user = await requireUser([...HR_VIEW_ROLES]);
    const clientId = clientFor(user, input.clientId);
    if (!clientId) return { rows: [], more: false };
    const campList = await visibleCamps(clientId);
    const campIds = input.campId && campList.some((c) => c.id === input.campId) ? [input.campId] : campList.map((c) => c.id);
    if (!campIds.length) return { rows: [], more: false };
    const client = (await db.select({ hide: clients.hideJudgementOnReports }).from(clients).where(eq(clients.id, clientId)).limit(1))[0];
    const hide = Boolean(client?.hide) && isClientScoped(user.role);
    const q = cleanText(input.search)?.slice(0, 60) ?? "";
    const like = `%${q.replace(/[%_]/g, "")}%`;
    const status = input.status ?? "all";
    const offset = Math.max(0, Math.min(Number(input.offset) || 0, 100000));
    const LIMIT = Math.max(1, Math.min(Number(input.limit) || 50, 5000));
    const agencyId = cleanText(input.agencyId)?.slice(0, 40) ?? "";
    const pendingAt = cleanText(input.pendingAt)?.slice(0, 60) ?? "";
    const rows = rowsOf<{ id: string; campId: string; name: string; empCode: string | null; uhid: string | null; department: string | null; agency: string | null; checkedIn: boolean; signed: boolean; fitness: string | null; examDate: string | null; validTill: string | null; pending: string[] | null }>(
      await db.execute(sql`select e.id, e.camp_id "campId", e.full_name name, e.emp_code "empCode", e.uhid, e.department, a.name agency,
          ${PENDING_DESKS} pending,
          (e.checked_in_at is not null or e.check_in_status = 'CHECKED_IN') "checkedIn", coalesce(r.is_signed, false) signed,
          case when r.is_signed then r.fitness_status::text end fitness, r.examination_date::text "examDate", r.valid_till::text "validTill"
        from employees e left join doctor_reviews r on r.employee_id = e.id left join agencies a on a.id = e.agency_id
        where e.camp_id in (${inList(campIds)})
          ${agencyId === "direct" ? sql`and e.agency_id is null` : agencyId ? sql`and e.agency_id = ${agencyId}` : sql``}
          ${pendingAt === "not_checked_in" ? sql`and not (e.checked_in_at is not null or e.check_in_status = ${"CHECKED_IN"})` : pendingAt ? sql`and (e.checked_in_at is not null or e.check_in_status = ${"CHECKED_IN"}) and exists (select 1 from station_checklist p where p.employee_id = e.id and p.station = ${pendingAt} and p.arrival_status in (${"PENDING"}, ${"ARRIVED"}))` : sql``}
          ${q ? sql`and (e.full_name ilike ${like} or e.emp_code ilike ${like} or e.uhid ilike ${like} or e.department ilike ${like})` : sql``}
          ${status === "ready" ? sql`and r.is_signed` : status === "pending" ? sql`and not coalesce(r.is_signed, false)` : status === "followup" && !hide ? sql`and r.is_signed and r.fitness_status in (${inList(FOLLOW_UP)})` : sql``}
        order by e.full_name limit ${LIMIT + 1} offset ${offset}`)
    );
    const label = await deskLabeller();
    return {
      rows: rows.slice(0, LIMIT).map((r) => ({ ...r, fitness: hide ? null : r.fitness, pending: r.checkedIn ? (r.pending ?? []).map((st) => ({ station: st, label: label(st) })) : [] })),
      more: rows.length > LIMIT,
    };
  } catch (err) {
    return { rows: [], more: false, error: toActionError(err) };
  }
}

/**
 * HR progress (owner 07-12-2026): agency-wise counts and, per desk, how many checked-in people are still pending
 * there. Only the signed-in person's company (admins: the chosen one).
 */
export async function getHrProgress(input: { clientId?: string | null; campId?: string | null }) {
  try {
    const user = await requireUser([...HR_VIEW_ROLES]);
    const clientId = clientFor(user, input.clientId);
    if (!clientId) return { agencies: [], desks: [] };
    const campList = await visibleCamps(clientId);
    const campIds = input.campId && campList.some((c) => c.id === input.campId) ? [input.campId] : campList.map((c) => c.id);
    if (!campIds.length) return { agencies: [], desks: [] };
    const checkedIn = sql`(e.checked_in_at is not null or e.check_in_status = ${"CHECKED_IN"})`;
    const openCampDesk = sql`exists (select 1 from station_checklist p where p.employee_id = e.id and p.arrival_status in (${"PENDING"}, ${"ARRIVED"}) and p.station not in (${inList(POST_CAMP)}))`;
    const agencies = rowsOf<{ agencyId: string | null; agency: string | null; total: number; checkedIn: number; campDone: number; deskPending: number; notCheckedIn: number; signed: number }>(
      await db.execute(sql`select e.agency_id "agencyId", a.name agency, count(*)::int total,
          count(*) filter (where ${checkedIn})::int "checkedIn",
          count(*) filter (where ${checkedIn} and not ${openCampDesk})::int "campDone",
          count(*) filter (where ${checkedIn} and ${openCampDesk})::int "deskPending",
          count(*) filter (where not ${checkedIn})::int "notCheckedIn",
          count(r.id) filter (where r.is_signed)::int signed
        from employees e left join agencies a on a.id = e.agency_id left join doctor_reviews r on r.employee_id = e.id
        where e.camp_id in (${inList(campIds)})
        group by 1, 2 order by total desc`)
    );
    const desks = rowsOf<{ station: string; pending: number }>(
      await db.execute(sql`select p.station, count(*)::int pending from station_checklist p join employees e on e.id = p.employee_id
        where e.camp_id in (${inList(campIds)}) and ${checkedIn} and p.arrival_status in (${"PENDING"}, ${"ARRIVED"}) and p.station not in (${"REGISTRATION"}, ${"DOCTOR_EXAMINATION"})
        group by 1 order by 2 desc`)
    );
    const label = await deskLabeller();
    return {
      agencies: agencies.map((a) => ({ ...a, agency: a.agency ?? "Direct Payroll", agencyId: a.agencyId ?? "direct" })),
      desks: desks.map((d) => ({ ...d, label: label(d.station) })),
    };
  } catch (err) {
    return { agencies: [], desks: [], error: toActionError(err) };
  }
}

// ---------------------------------------------------------------- contact Vyora
export async function getVyoraContact() {
  try {
    const user = await requireUser([...HR_VIEW_ROLES]);
    const c = await loadVyoraContact();
    return { ...c, whatsappLink: cleanPhone(c.whatsapp), phoneLink: cleanPhone(c.phone), canEdit: user.role === "SUPER_ADMIN" };
  } catch {
    return null;
  }
}

export async function saveVyoraContact(input: Partial<VyoraContact>) {
  try {
    const user = await requireUser(["SUPER_ADMIN"]);
    const before = await loadVyoraContact();
    const next: VyoraContact = {
      whatsapp: (cleanText(input.whatsapp) ?? "").slice(0, 20),
      phone: (cleanText(input.phone) ?? "").slice(0, 20),
      email: (cleanText(input.email) ?? "").slice(0, 120),
      hours: (cleanText(input.hours) ?? "").slice(0, 80),
    };
    if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) throw new ValidationError("Enter a valid email address.");
    for (const [k, v] of [["WhatsApp", next.whatsapp], ["Phone", next.phone]] as const) {
      if (v && cleanPhone(v).length < 10) throw new ValidationError(`${k} number looks too short.`);
    }
    await db
      .insert(systemSettings)
      .values({ key: CONTACT_SETTINGS_KEY, value: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
    await writeAudit(user, { action: "VYORA_CONTACT_UPDATED", entityType: "SYSTEM_SETTING", entityId: CONTACT_SETTINGS_KEY, previousState: before, newState: next });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

// ---------------------------------------------------------------- messages HR -> Vyora
export async function sendHrMessage(input: { subject: string; message: string; campId?: string | null }) {
  try {
    const user = await requireUser(["CLIENT_HR", "CLIENT_COORDINATOR"]);
    const clientId = ownClient(user);
    const subject = requireText(input.subject, "Subject").slice(0, 150);
    const message = requireText(input.message, "Message").slice(0, 3000);
    const today = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = (await db.select({ n: sql<number>`count(*)::int` }).from(hrMessages).where(and(eq(hrMessages.fromUserId, user.id), gte(hrMessages.createdAt, today))))[0]?.n ?? 0;
    if (recent >= 20) throw new ValidationError("Too many messages today. Please call or WhatsApp Vyora.");
    let campId: string | null = null;
    if (input.campId) {
      const own = (await visibleCamps(clientId)).some((c) => c.id === input.campId);
      if (own) campId = input.campId;
    }
    const id = `hrm_${nanoid(12)}`;
    await db.insert(hrMessages).values({ id, clientId, campId, fromUserId: user.id, fromName: user.name, subject, message });
    await writeAudit(user, { action: "HR_MESSAGE_SENT", entityType: "HR_MESSAGE", entityId: id, newState: { subject } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not send the message.") };
  }
}

export async function getMyHrMessages() {
  try {
    const user = await requireUser(["CLIENT_HR", "CLIENT_COORDINATOR"]);
    const clientId = ownClient(user);
    return await db
      .select({ id: hrMessages.id, subject: hrMessages.subject, message: hrMessages.message, status: hrMessages.status, reply: hrMessages.reply, repliedByName: hrMessages.repliedByName, repliedAt: hrMessages.repliedAt, createdAt: hrMessages.createdAt, fromName: hrMessages.fromName })
      .from(hrMessages)
      .where(eq(hrMessages.clientId, clientId))
      .orderBy(desc(hrMessages.createdAt))
      .limit(50);
  } catch {
    return [];
  }
}

/** Vyora side: messages from all clients (Super Admin / Admin). */
export async function getHrInbox(filter: "open" | "all" = "open") {
  try {
    await requireUser(["SUPER_ADMIN", "ADMIN"]);
    return await db
      .select({ id: hrMessages.id, clientName: clients.name, campName: camps.name, fromName: hrMessages.fromName, subject: hrMessages.subject, message: hrMessages.message, status: hrMessages.status, reply: hrMessages.reply, repliedByName: hrMessages.repliedByName, repliedAt: hrMessages.repliedAt, createdAt: hrMessages.createdAt })
      .from(hrMessages)
      .innerJoin(clients, eq(hrMessages.clientId, clients.id))
      .leftJoin(camps, eq(hrMessages.campId, camps.id))
      .where(filter === "open" ? eq(hrMessages.status, "OPEN") : undefined)
      .orderBy(desc(hrMessages.createdAt))
      .limit(200);
  } catch {
    return [];
  }
}

export async function getHrInboxCount() {
  try {
    await requireUser(["SUPER_ADMIN", "ADMIN"]);
    // messages waiting + client test-change requests waiting (0026)
    const r = await db.execute(sql`select (select count(*)::int from hr_messages where status = 'OPEN') + (select count(*)::int from test_change_requests where status = 'OPEN') n`);
    return Number(((r as unknown as { rows?: { n: number }[] }).rows ?? (r as unknown as { n: number }[]))[0]?.n ?? 0);
  } catch {
    return 0;
  }
}

export async function answerHrMessage(input: { id: string; reply?: string; close?: boolean }) {
  try {
    const user = await requireUser(["SUPER_ADMIN", "ADMIN"]);
    const msg = (await db.select().from(hrMessages).where(eq(hrMessages.id, input.id)).limit(1))[0];
    if (!msg) throw new ValidationError("Message not found.");
    const reply = cleanText(input.reply)?.slice(0, 3000) ?? "";
    if (!reply && !input.close) throw new ValidationError("Write a reply.");
    await db
      .update(hrMessages)
      .set(reply ? { reply, repliedByName: user.name, repliedAt: new Date(), status: input.close ? "CLOSED" : "ANSWERED" } : { status: "CLOSED" })
      .where(eq(hrMessages.id, msg.id));
    await writeAudit(user, { action: reply ? "HR_MESSAGE_ANSWERED" : "HR_MESSAGE_CLOSED", entityType: "HR_MESSAGE", entityId: msg.id, newState: { replied: Boolean(reply) } });
    return { success: true as const };
  } catch (err) {
    return { success: false as const, error: toActionError(err) };
  }
}

