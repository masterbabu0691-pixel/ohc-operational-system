// src/lib/notify.ts
// Short "saved" message that disappears by itself (owner 02-12-2026: no OK tap after every patient).
// Errors and "saved on this device (no network)" keep the normal popup so they are never missed.
"use client";

export function notify(message: string, ms = 2500) {
  if (typeof document === "undefined") return;
  const el = document.createElement("div");
  el.setAttribute("role", "status");
  el.textContent = message;
  Object.assign(el.style, {
    position: "fixed",
    left: "50%",
    bottom: "24px",
    transform: "translateX(-50%)",
    zIndex: "9999",
    maxWidth: "min(92vw, 520px)",
    padding: "10px 16px",
    borderRadius: "12px",
    background: "#047857",
    color: "white",
    fontSize: "14px",
    fontWeight: "700",
    boxShadow: "0 8px 24px rgba(0,0,0,.18)",
    transition: "opacity .3s",
    pointerEvents: "none",
  } as Partial<CSSStyleDeclaration>);
  document.body.appendChild(el);
  window.setTimeout(() => {
    el.style.opacity = "0";
    window.setTimeout(() => el.remove(), 350);
  }, ms);
}
