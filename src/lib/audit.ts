// src/lib/audit.ts
// Single helper for audit entries. Captures actor, previous/new state, IP and user agent.
import { headers } from "next/headers";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";

export async function getRequestMeta(): Promise<{ ipAddress: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    const forwarded = h.get("x-forwarded-for");
    const ipAddress = (forwarded ? forwarded.split(",")[0]?.trim() : null) || h.get("x-real-ip") || null;
    const userAgent = h.get("user-agent")?.slice(0, 500) || null;
    return { ipAddress, userAgent };
  } catch {
    return { ipAddress: null, userAgent: null };
  }
}

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId: string;
  previousState?: unknown;
  newState?: unknown;
}

/**
 * Writes an audit entry. Failures are logged loudly but do not throw, because the
 * audited write has already happened (no cross-statement transactions on neon-http yet;
 * Phase 2 moves clinical writes + audit into a single transaction).
 */
export async function writeAudit(actor: { id: string; role: string }, entry: AuditEntry) {
  const meta = await getRequestMeta();
  try {
    await db.insert(auditLogs).values({
      userId: actor.id,
      userRole: actor.role,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      previousState: entry.previousState ?? null,
      newState: entry.newState ?? null,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  } catch (err) {
    console.error(`[AUDIT WRITE FAILED] ${entry.action} ${entry.entityType}:${entry.entityId}`, err);
  }
}
