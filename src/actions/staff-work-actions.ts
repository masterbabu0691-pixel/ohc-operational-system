"use server";
// Staff work report (owner 09-12-2026): per camp (and day), who did how many people at which desk. Read-only.
// Sources: reception check-ins (employees.checked_in_by_name) and finished desks (station_checklist.completed_by) –
// the same on the camp laptop and online (laptop work arrives with the upload).
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { employees, stationChecklist } from "@/db/schema";
import { assertCampAccess, requireUser } from "@/lib/authz";
import { toActionError } from "@/lib/action-errors";
import { COORDINATOR_ROLES } from "@/lib/policy";
import { loadCms } from "@/lib/cms-store";
import { stationName } from "@/lib/cms";
import { loadDesksConfig } from "@/lib/desk-store";
import { findDesk } from "@/lib/desks";
import { staffWork, workDays, type WorkEvent } from "@/lib/staff-work";

export async function getStaffWork(campId: string, day?: string | null) {
  try {
    const user = await requireUser(COORDINATOR_ROLES);
    await assertCampAccess(user, campId);
    const [cms, desks, checkIns, done] = await Promise.all([
      loadCms(),
      loadDesksConfig(),
      db.select({ name: employees.checkedInByName, at: employees.checkedInAt }).from(employees).where(and(eq(employees.campId, campId), isNotNull(employees.checkedInAt))),
      db
        .select({ name: stationChecklist.completedBy, at: stationChecklist.completedAt, station: stationChecklist.station })
        .from(stationChecklist)
        .where(and(eq(stationChecklist.campId, campId), eq(stationChecklist.arrivalStatus, "COMPLETED"), isNotNull(stationChecklist.completedAt))),
    ]);
    const label = (st: string) => findDesk(desks, st)?.name ?? stationName(cms, st);
    const events: WorkEvent[] = [
      ...checkIns.map((c) => ({ name: c.name, desk: "Reception (check-in)", at: c.at })),
      ...done.map((d) => ({ name: d.name, desk: label(String(d.station)), at: d.at })),
    ];
    return { success: true as const, days: workDays(events), rows: staffWork(events, day || null) };
  } catch (err) {
    return { success: false as const, error: toActionError(err, "Could not load the staff work report."), days: [], rows: [] };
  }
}
