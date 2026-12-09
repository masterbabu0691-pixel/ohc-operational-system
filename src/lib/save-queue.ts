// src/lib/save-queue.ts  (browser only)
// "Keep and retry" (owner decision 28-11-2026): when a desk save fails because the NETWORK is gone,
// the entry is kept on this device and sent automatically when the network returns.
//  - Only network failures are kept; real refusals (validation, locked, rights) are shown at once.
//  - Each entry remembers who made it and is only sent while that person is signed in here.
//  - Sent entries are removed from the device straight away (personal phones).
//  - Entries are sent one at a time in order (e.g. "Mark as Arrived" before the vitals).
"use client";

import { submitFieldDoctorExam, submitNurseVitals, submitPhlebotomyCollection, submitVisionScreening, receptionCheckIn, toggleEmployeeArrivalAtStation } from "@/actions/clinical-actions";
import { markDiagnosticArrived, saveDiagnosticResult, saveLabPathologyResult } from "@/actions/diagnostic-actions";
import { getCurrentUserSummary } from "@/actions/auth-actions";

// Desk saves that may be kept and retried. Each must be safe to send again
// (saves lock the entry; arrival presses carry the wanted state).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const REGISTRY: Record<string, (...args: any[]) => Promise<any>> = {
  receptionCheckIn,
  toggleEmployeeArrivalAtStation,
  markDiagnosticArrived,
  submitNurseVitals,
  submitVisionScreening,
  submitPhlebotomyCollection,
  submitFieldDoctorExam,
  saveDiagnosticResult,
  saveLabPathologyResult,
};
export type QueueableAction = keyof typeof REGISTRY;

export interface QueueItem {
  id: string;
  action: QueueableAction;
  args: unknown[];
  label: string; // e.g. "Nurse vitals – Rakesh Patel"
  by: string; // email of the person who made it
  byName: string;
  createdAt: number;
  tries: number;
  state: "waiting" | "failed";
  error?: string;
}

const KEY = "ohc.saveQueue.v1";
const listeners = new Set<() => void>();
let running = false;

function read(): QueueItem[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function write(items: QueueItem[]) {
  window.localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((l) => l());
}
export const queueItems = () => read();
export function onQueueChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** True when the error means "no network" (not a refusal by the server). */
export function isNetworkError(err: unknown): boolean {
  const m = String((err as { message?: unknown })?.message ?? err ?? "");
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed|ERR_INTERNET|ERR_NETWORK|connection/i.test(m);
}

/** A call that hangs on a flaky network must never block the queue for ever (owner 09-12-2026). */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Network request failed (timeout)")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

let me: { email: string; name: string } | null = null;
const ME_KEY = "ohc.saveQueue.me";
/** Who is signed in on this device (remembered while online, so it is known when offline). */
async function currentUser(opts: { mustAsk?: boolean } = {}) {
  if (!me || opts.mustAsk) {
    const u = await withTimeout(getCurrentUserSummary(), 15_000).catch(() => undefined);
    if (u) {
      me = { email: u.email, name: u.name };
      window.localStorage.setItem(ME_KEY, JSON.stringify(me));
    } else if (u === null) {
      me = null; // really signed out
      window.localStorage.removeItem(ME_KEY);
    } else if (!me) {
      try {
        me = JSON.parse(window.localStorage.getItem(ME_KEY) || "null");
      } catch {
        me = null;
      }
    }
  }
  return me;
}
/** Call once a page loads (online) so the device knows who is signed in. */
export const rememberSignedInUser = () => currentUser({ mustAsk: true });

type Result = { success?: boolean; error?: string; queued?: boolean; [k: string]: unknown };

/**
 * Runs a desk save; if the network is gone, keeps it on this device and returns
 * { success: true, queued: true, ...optimistic } so the desk can move on.
 */
export async function runOrQueue<T extends Result>(action: QueueableAction, args: unknown[], label: string, optimistic: Partial<T> = {}): Promise<T> {
  const fn = REGISTRY[action];
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (!offline) {
    try {
      return (await fn(...args)) as T;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  const u = await currentUser();
  const item: QueueItem = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    action,
    args,
    label,
    by: u?.email ?? "",
    byName: u?.name ?? "",
    createdAt: Date.now(),
    tries: 0,
    state: "waiting",
  };
  write([...read(), item]);
  return { success: true, queued: true, ...optimistic } as T;
}

const looksAlreadySaved = (msg: string) => /locked|already (saved|checked in|signed|recorded|completed)/i.test(msg);

/** Sends waiting entries in order. Stops at the first network failure (still offline). */
export async function flushQueue(): Promise<void> {
  if (running || typeof window === "undefined") return;
  if (navigator.onLine === false) return;
  running = true;
  try {
    const u = await currentUser({ mustAsk: true }); // the person signed in right now
    for (const item of read().filter((i) => i.state === "waiting")) {
      // only the person who made it (an entry saved before the device knew who was signed in goes with the current person)
      if (!u || (item.by && item.by !== u.email)) continue;
      const fn = REGISTRY[item.action];
      if (!fn) continue;
      try {
        const res = (await withTimeout(fn(...item.args) as Promise<unknown>, 30_000)) as Result;
        const items = read();
        if (res && res.success === false && !looksAlreadySaved(String(res.error ?? ""))) {
          write(items.map((x) => (x.id === item.id ? { ...x, state: "failed", error: String(res.error ?? "Refused"), tries: x.tries + 1 } : x)));
        } else {
          write(items.filter((x) => x.id !== item.id)); // sent (or it had already been saved) -> off the device
        }
      } catch (err) {
        if (isNetworkError(err)) {
          write(read().map((x) => (x.id === item.id ? { ...x, tries: x.tries + 1 } : x)));
          break; // still offline: keep the order, try again later
        }
        write(read().map((x) => (x.id === item.id ? { ...x, state: "failed", error: String((err as Error)?.message ?? err), tries: x.tries + 1 } : x)));
      }
    }
  } finally {
    running = false;
  }
}

export function dismissItem(id: string) {
  write(read().filter((x) => x.id !== id));
}

/** Entries still waiting for the signed-in person (to warn before signing out). */
export function waitingCount(): number {
  return read().filter((i) => i.state === "waiting").length;
}
