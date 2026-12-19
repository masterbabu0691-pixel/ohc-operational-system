// src/lib/use-live-refresh.ts
// Live desk lists (owner 02-12-2026: "waiting / completed / signed must update quickly at every station").
// Re-asks the server every few seconds while the screen is visible, and at once when the person comes back
// to the tab / phone screen. Silent: the loader gets { silent: true } and must not touch the open form.
//
// Owner 19-12-2026 (cost – every open screen kept the cloud database awake day and night):
//  - someone used the screen in the last 10 min (touch / click / key / scan) → every 8 s, as before;
//  - untouched 10–60 min → every 60 s (a waiting desk still sees new people within a minute);
//  - untouched over 60 min → paused, a banner says "Paused to save cost – tap anywhere"; one tap refreshes at once;
//  - on the camp laptop (offline camp) the lists talk to the laptop, not the cloud → never slowed or paused;
//  - wall-screen boards can be switched to "Keep live" (never paused).
// Saving, signing, uploads and the offline save queue are not affected – only the automatic refresh.
"use client";
import { useEffect, useRef } from "react";

export const LIVE_REFRESH_MS = 8000;
export const SLOW_AFTER_MS = 10 * 60_000;
export const PAUSE_AFTER_MS = 60 * 60_000;
export const SLOW_EVERY_MS = 60_000;

type Live = { lastActivity: number; listeners: Set<() => void>; installed: boolean; paused: boolean; active: number };
const g = (typeof window !== "undefined" ? window : {}) as unknown as { __ohcLive?: Live };
function live(): Live {
  if (!g.__ohcLive) g.__ohcLive = { lastActivity: Date.now(), listeners: new Set(), installed: false, paused: false, active: 0 };
  const L = g.__ohcLive;
  if (!L.installed && typeof window !== "undefined") {
    L.installed = true;
    const touch = () => {
      const wasIdle = Date.now() - L.lastActivity > SLOW_AFTER_MS;
      L.lastActivity = Date.now();
      if (wasIdle || L.paused) {
        L.paused = false;
        L.listeners.forEach((f) => f()); // refresh at once after a pause / slow period
      }
    };
    for (const ev of ["pointerdown", "keydown", "touchstart", "wheel"]) window.addEventListener(ev, touch, { passive: true, capture: true });
    window.addEventListener("focus", touch);
  }
  return L;
}

/** True on the camp laptop (offline camp): the page is served by the laptop, refreshes cost the cloud nothing. */
export function isCampServerPage(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.campServer === "1";
}

/** Idle state of this browser tab: "active" (8 s), "slow" (60 s) or "paused". */
export function liveIdleState(): "active" | "slow" | "paused" {
  const idle = Date.now() - live().lastActivity;
  return idle < SLOW_AFTER_MS ? "active" : idle < PAUSE_AFTER_MS ? "slow" : "paused";
}

/** For banners: is any live list on this page paused right now? */
export function isLivePaused(): boolean {
  const L = live();
  return L.active > 0 && L.paused;
}

export function useLiveRefresh(load: (opts: { silent: true }) => unknown, opts: { enabled?: boolean; paused?: boolean; ms?: number; keepLive?: boolean } = {}) {
  const loadRef = useRef(load);
  loadRef.current = load;
  const pausedRef = useRef(Boolean(opts.paused));
  pausedRef.current = Boolean(opts.paused);
  const keepRef = useRef(Boolean(opts.keepLive));
  keepRef.current = Boolean(opts.keepLive);
  const enabled = opts.enabled ?? true;
  const ms = opts.ms ?? LIVE_REFRESH_MS;

  useEffect(() => {
    if (!enabled) return;
    const L = live();
    let running = false;
    let lastRun = Date.now();
    const run = async () => {
      if (running || pausedRef.current || document.visibilityState !== "visible") return;
      running = true;
      lastRun = Date.now();
      try {
        await loadRef.current({ silent: true });
      } catch {
        // No network: keep the current list; the next tick tries again.
      } finally {
        running = false;
      }
    };
    const tick = () => {
      if (keepRef.current || isCampServerPage()) return void run();
      const state = liveIdleState();
      if (state === "paused") {
        L.paused = true;
        return;
      }
      if (state === "slow" && Date.now() - lastRun < SLOW_EVERY_MS) return;
      void run();
    };
    const t = window.setInterval(tick, ms);
    const onShow = () => document.visibilityState === "visible" && void run();
    L.listeners.add(onShow);
    L.active++;
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    window.addEventListener("online", onShow);
    return () => {
      window.clearInterval(t);
      L.listeners.delete(onShow);
      L.active--;
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
      window.removeEventListener("online", onShow);
    };
  }, [enabled, ms]);
}
