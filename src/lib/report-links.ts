// src/lib/report-links.ts
// Secure report download links for clients (no login). The link carries a random token; only its
// SHA-256 hash is stored, so a database copy cannot be turned into working links.
import crypto from "crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { reportLinks, camps, clients } from "@/db/schema";

export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function createReportLink(campId: string, actor: { id: string; name: string }, days: number) {
  const token = crypto.randomBytes(32).toString("base64url");
  const id = `rl_${crypto.randomBytes(6).toString("hex")}`;
  const expiresAt = new Date(Date.now() + days * 24 * 3600 * 1000);
  await db.insert(reportLinks).values({ id, tokenHash: hashToken(token), campId, createdById: actor.id, createdByName: actor.name, expiresAt });
  return { id, token, expiresAt };
}

/** A working link (not expired, not revoked) for this token, else null. */
export async function resolveReportLink(token: string | undefined | null) {
  if (!token || token.length < 20 || token.length > 100) return null;
  const row = (
    await db
      .select()
      .from(reportLinks)
      .where(and(eq(reportLinks.tokenHash, hashToken(token)), isNull(reportLinks.revokedAt), gt(reportLinks.expiresAt, new Date())))
      .limit(1)
  )[0];
  if (!row) return null;
  // Recycle bin (0024): links of a deleted camp / client stop working at once.
  const camp = (
    await db
      .select({ status: camps.status, clientDeleted: clients.deletedAt })
      .from(camps)
      .innerJoin(clients, eq(camps.clientId, clients.id))
      .where(eq(camps.id, row.campId))
      .limit(1)
  )[0];
  if (!camp || camp.status === "DELETED" || camp.clientDeleted) return null;
  return row;
}

export async function recordLinkDownload(linkId: string) {
  await db
    .update(reportLinks)
    .set({ downloadCount: sql`${reportLinks.downloadCount} + 1`, lastDownloadAt: new Date() })
    .where(eq(reportLinks.id, linkId));
}

/** The audit actor for downloads through a link (no user). */
export const linkActor = (linkId: string) => ({ id: `link:${linkId}`, role: "REPORT_LINK" });
