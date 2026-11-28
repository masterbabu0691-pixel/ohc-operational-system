// src/actions/email-actions.ts
// Email reports to the client (owner decisions 28-11-2026): Excel attached + a secure link to all signed
// employee PDFs (always the latest – reports signed after the email are included while the link works),
// "Send update" for reports signed later, recipients from Client Manager. Every email and link is logged.
"use server";

import crypto from "crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { camps, clients, doctorReviews, emailOutbox, employees, reportLinks } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ValidationError, toActionError } from "@/lib/action-errors";
import { COORDINATOR_ROLES } from "@/lib/policy";
import { loadCms } from "@/lib/cms-store";
import { fillTemplate } from "@/lib/cms";
import { buildCampExcel } from "@/lib/camp-excel";
import { createReportLink } from "@/lib/report-links";
import { mailProvider, sendMail, textToHtml } from "@/lib/mailer";
import { campCheck } from "@/lib/camp-completion";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function appOrigin(): Promise<string> {
  if (process.env.APP_BASE_URL) return process.env.APP_BASE_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

async function campInfo(campId: string) {
  const row = (
    await db
      .select({ campName: camps.name, clientName: clients.name, email: clients.email, extra: clients.additionalContacts, completedAt: camps.completedAt })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, campId))
      .limit(1)
  )[0];
  if (!row) throw new ValidationError("Camp not found.");
  return row;
}

async function signedList(campId: string) {
  return db
    .select({ id: employees.id, name: employees.fullName, uhid: employees.uhid })
    .from(employees)
    .innerJoin(doctorReviews, eq(doctorReviews.employeeId, employees.id))
    .where(and(eq(employees.campId, campId), eq(doctorReviews.isSigned, true)))
    .orderBy(employees.uhid);
}

async function alreadyEmailedIds(campId: string): Promise<Set<string>> {
  const rows = await db
    .select({ ids: emailOutbox.employeeIds })
    .from(emailOutbox)
    // "Prepared" emails count too (email not set up yet: the link was shared another way).
    .where(and(eq(emailOutbox.campId, campId), inArray(emailOutbox.status, ["SENT", "NOT_CONFIGURED"])));
  return new Set(rows.flatMap((r) => r.ids ?? []));
}

/** Everything the "Email reports to client" panel shows. */
export async function getCampEmailPanel(campId: string) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, campId);
    const [info, signed, check, emailed, history, links, content] = await Promise.all([
      campInfo(campId),
      signedList(campId),
      campCheck(campId),
      alreadyEmailedIds(campId),
      db.select().from(emailOutbox).where(eq(emailOutbox.campId, campId)).orderBy(desc(emailOutbox.createdAt)).limit(15),
      db.select().from(reportLinks).where(and(eq(reportLinks.campId, campId), isNull(reportLinks.revokedAt))).orderBy(desc(reportLinks.createdAt)).limit(10),
      loadCms(),
    ]);
    const recipients = Array.from(new Set([info.email, ...(info.extra ?? []).map((c) => c.email)].map((e) => String(e ?? "").trim().toLowerCase()).filter((e) => EMAIL_RE.test(e))));
    return {
      ok: true as const,
      clientName: info.clientName,
      campName: info.campName,
      campCompleted: Boolean(info.completedAt),
      recipients,
      checkedIn: check.checkedIn,
      signed: signed.length,
      pending: Math.max(check.checkedIn - signed.length, 0),
      newSinceLastEmail: emailed.size ? signed.filter((s) => !emailed.has(s.id)).length : 0,
      everSent: emailed.size > 0,
      configured: mailProvider() !== null,
      linkDays: content.email.linkDays,
      history: history.map((h) => ({ id: h.id, kind: h.kind, status: h.status, error: h.error, recipients: h.recipients, sentByName: h.sentByName, createdAt: h.createdAt, signedCount: h.signedCount, totalCount: h.totalCount })),
      links: links.map((l) => ({ id: l.id, expiresAt: l.expiresAt, createdByName: l.createdByName, downloads: l.downloadCount, lastDownloadAt: l.lastDownloadAt, expired: l.expiresAt < new Date() })),
    };
  } catch (err: unknown) {
    return { ok: false as const, error: toActionError(err) };
  }
}

export async function sendCampReportsEmail(params: { campId: string; kind: "FULL" | "UPDATE"; recipients: string[] }) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, params.campId);
    const kind = params.kind === "UPDATE" ? "UPDATE" : "FULL";
    const to = Array.from(new Set((params.recipients ?? []).map((e) => String(e).trim().toLowerCase()).filter(Boolean)));
    if (to.length === 0) throw new ValidationError("Add at least one email address.");
    if (to.length > 20) throw new ValidationError("At most 20 recipients per email.");
    const bad = to.filter((e) => !EMAIL_RE.test(e));
    if (bad.length) throw new ValidationError(`Not a valid email address: ${bad.join(", ")}`);

    const [info, signed, check, content, emailed] = await Promise.all([campInfo(params.campId), signedList(params.campId), campCheck(params.campId), loadCms(), alreadyEmailedIds(params.campId)]);
    if (signed.length === 0) throw new ValidationError("No signed reports in this camp yet – nothing to send.");
    const fresh = signed.filter((s) => !emailed.has(s.id));
    if (kind === "UPDATE" && fresh.length === 0) throw new ValidationError("No newly signed reports since the last email.");

    const link = await createReportLink(params.campId, { id: user.id, name: user.name }, content.email.linkDays);
    const url = `${await appOrigin()}/r/${link.token}`;
    const excel = await buildCampExcel(params.campId);
    const vars = {
      client: info.clientName,
      camp: info.campName,
      signed: signed.length,
      total: check.checkedIn,
      pending: Math.max(check.checkedIn - signed.length, 0),
      link: url,
      validTill: link.expiresAt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }),
      newList: fresh.map((s) => `• ${s.name} (${s.uhid})`).join("\n"),
    };
    const subject = fillTemplate(kind === "UPDATE" ? content.email.updateSubject : content.email.subject, vars);
    const text = fillTemplate(kind === "UPDATE" ? content.email.updateBody : content.email.body, vars);
    const result = await sendMail({ to, subject, text, html: textToHtml(text), attachments: [{ filename: excel.fileName, content: excel.buffer, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }] });

    const id = `em_${crypto.randomBytes(6).toString("hex")}`;
    // The stored body never contains the working link (only the link id).
    const storedBody = text.replace(url, `[secure link ${link.id}]`);
    await db.insert(emailOutbox).values({
      id,
      campId: params.campId,
      kind,
      recipients: to,
      subject,
      body: storedBody,
      attachments: [{ name: excel.fileName, bytes: excel.buffer.length }],
      linkId: link.id,
      status: result.status,
      error: result.error ?? null,
      provider: result.provider,
      sentById: user.id,
      sentByName: user.name,
      signedCount: signed.length,
      totalCount: check.checkedIn,
      employeeIds: signed.map((s) => s.id),
      sentAt: result.status === "SENT" ? new Date() : null,
    });
    await writeAudit(user, {
      action: result.status === "SENT" ? "REPORT_EMAIL_SENT" : result.status === "NOT_CONFIGURED" ? "REPORT_EMAIL_NOT_SENT" : "REPORT_EMAIL_FAILED",
      entityType: "CAMP",
      entityId: params.campId,
      newState: { emailId: id, kind, recipients: to, signed: signed.length, total: check.checkedIn, linkId: link.id, linkExpires: link.expiresAt, error: result.error },
    });
    revalidatePath("/coordinator");
    return {
      success: true as const,
      status: result.status,
      error: result.error,
      // Shown once to the sender (e.g. to share by WhatsApp when email is not set up yet); never stored.
      link: url,
      emailId: id,
    };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}

/** Stop a link from working (e.g. sent to a wrong address). */
export async function revokeReportLink(params: { linkId: string }) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    const link = (await db.select().from(reportLinks).where(eq(reportLinks.id, params.linkId)).limit(1))[0];
    if (!link) throw new ValidationError("Link not found.");
    await assertCampAccess(user, link.campId);
    await db.update(reportLinks).set({ revokedAt: new Date() }).where(eq(reportLinks.id, link.id));
    await writeAudit(user, { action: "REPORT_LINK_REVOKED", entityType: "CAMP", entityId: link.campId, newState: { linkId: link.id } });
    revalidatePath("/coordinator");
    return { success: true as const };
  } catch (err: unknown) {
    return { success: false as const, error: toActionError(err) };
  }
}
