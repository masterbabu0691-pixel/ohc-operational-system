// src/lib/staff-work.ts
// Staff work report (owner 09-12-2026): who did how much – per staff member and desk: people done, first / last
// entry and people per hour. Pure (no database): the server action passes the raw "done" events.

export type WorkEvent = { name: string | null; desk: string; at: Date | string | null };
export type WorkRow = { name: string; desk: string; count: number; first: string; last: string; perHour: number };

/** India date (YYYY-MM-DD) of a time. */
export function indiaDay(at: Date | string): string {
  return new Date(new Date(at).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/** Group events by staff + desk (optionally only one India day). Busiest first. */
export function staffWork(events: WorkEvent[], day?: string | null): WorkRow[] {
  const groups = new Map<string, { name: string; desk: string; times: number[] }>();
  for (const e of events) {
    if (!e.at) continue;
    if (day && indiaDay(e.at) !== day) continue;
    const name = String(e.name ?? "").trim() || "(not recorded)";
    const key = `${name}|${e.desk}`;
    const g = groups.get(key) ?? { name, desk: e.desk, times: [] };
    g.times.push(new Date(e.at).getTime());
    groups.set(key, g);
  }
  return Array.from(groups.values())
    .map((g) => {
      const first = Math.min(...g.times), last = Math.max(...g.times);
      const hours = Math.max((last - first) / 3600_000, 0.25); // at least 15 minutes, so 3 people in 2 minutes is not "90/hour"
      return { name: g.name, desk: g.desk, count: g.times.length, first: new Date(first).toISOString(), last: new Date(last).toISOString(), perHour: Math.round((g.times.length / hours) * 10) / 10 };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The India days that have any work (newest first) – for the day picker. */
export function workDays(events: WorkEvent[]): string[] {
  return Array.from(new Set(events.filter((e) => e.at).map((e) => indiaDay(e.at!)))).sort().reverse();
}
