// src/lib/desk-recheck.ts  (browser)
// Re-entry after a Coordinator unlock (owner 09-12-2026): the unlock reopens the desk entry on the server
// (arrival = ARRIVED), but a desk screen that was already open still shows the old "done" status – the
// "Mark As Arrived" button is hidden for done entries and the save was refused. On save the desk now asks the
// server for the real status first (asking for ARRIVED never reopens a done entry by itself – only an unlock does).
"use client";

import { toggleEmployeeArrivalAtStation } from "@/actions/clinical-actions";
import { markDiagnosticArrived } from "@/actions/diagnostic-actions";

export async function recheckArrival(kind: "clinical" | "diagnostic", employeeId: string, campId: string, station: string): Promise<string | null> {
  try {
    const r =
      kind === "clinical"
        ? await toggleEmployeeArrivalAtStation({ employeeId, campId, station: station as never, want: "ARRIVED" })
        : await markDiagnosticArrived(employeeId, campId, station as never, "ARRIVED");
    return r && "arrivalStatus" in r && r.success ? String(r.arrivalStatus) : null;
  } catch {
    return null;
  }
}

export const DONE_LOCKED_MSG = "This entry is already saved and locked. Use “Request Coordinator Unlock” to correct it – after the coordinator approves, just save again.";
