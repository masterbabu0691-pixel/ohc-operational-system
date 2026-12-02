// src/lib/use-live-refresh.ts
// Live desk lists (owner 02-12-2026: "waiting / completed / signed must update quickly at every station").
// Re-asks the server every few seconds while the screen is visible, and at once when the person comes back
// to the tab / phone screen. Silent: the loader gets { silent: true } and must not touch the open form.
"use client";
import { useEffect, useRef } from "react";

export const LIVE_REFRESH_MS = 8000;

export function useLiveRefresh(load: (opts: { silent: true }) => unknown, opts: { enabled?: boolean; paused?: boolean; ms?: number } = {}) {
  const loadRef = useRef(load);
  loadRef.current = load;
  const pausedRef = useRef(Boolean(opts.paused));
  pausedRef.current = Boolean(opts.paused);
  const enabled = opts.enabled ?? true;
  const ms = opts.ms ?? LIVE_REFRESH_MS;

  useEffect(() => {
    if (!enabled) return;
    let running = false;
    const tick = async () => {
      // Not while hidden (saves phone battery / data), not while saving, never two at once.
      if (running || pausedRef.current || document.visibilityState !== "visible") return;
      running = true;
      try {
        await loadRef.current({ silent: true });
      } catch {
        // No network: keep the current list; the next tick tries again.
      } finally {
        running = false;
      }
    };
    const t = window.setInterval(tick, ms);
    const onShow = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    window.addEventListener("online", onShow);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
      window.removeEventListener("online", onShow);
    };
  }, [enabled, ms]);
}
