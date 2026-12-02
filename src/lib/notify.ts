// src/lib/notify.ts
// "Saved" message (owner 02-12-2026): a card at the top centre – medium size, round corners, neon-green
// glow – that disappears by itself. After a save the screen also goes back to the top, so the search box /
// next name is right there (staff used to scroll up after every patient).
// Errors keep the normal popup so they are never missed.
"use client";

const STYLE_ID = "vy-notify-style";

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const st = document.createElement("style");
  st.id = STYLE_ID;
  st.textContent = `
  .vy-toast-wrap{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:9999;display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none;width:min(92vw,420px)}
  .vy-toast{pointer-events:auto;width:100%;display:flex;align-items:flex-start;gap:10px;padding:12px 14px 14px;border-radius:18px;background:rgba(255,255,255,.97);
    border:1.5px solid #39ff88;box-shadow:0 0 0 3px rgba(57,255,136,.18),0 0 22px rgba(57,255,136,.45),0 10px 28px rgba(0,38,66,.18);
    color:#002642;font:600 14px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;position:relative;overflow:hidden;
    animation:vy-in .28s cubic-bezier(.2,.9,.3,1.2) both}
  .vy-toast.out{animation:vy-out .25s ease-in both}
  .vy-toast .ic{flex:0 0 26px;height:26px;border-radius:50%;background:#16c46b;box-shadow:0 0 12px rgba(57,255,136,.8);display:flex;align-items:center;justify-content:center}
  .vy-toast .ic svg{width:15px;height:15px}
  .vy-toast .t{font-weight:800;font-size:13px;color:#047857;letter-spacing:.02em}
  .vy-toast .m{font-weight:600;font-size:13.5px;color:#0f172a;word-break:break-word}
  .vy-toast .bar{position:absolute;left:0;bottom:0;height:3px;background:linear-gradient(90deg,#39ff88,#00c2a8);animation:vy-bar linear forwards}
  .vy-toast.warn{border-color:#fbbf24;box-shadow:0 0 0 3px rgba(251,191,36,.18),0 0 18px rgba(251,191,36,.4),0 10px 28px rgba(0,38,66,.18)}
  .vy-toast.warn .ic{background:#f59e0b;box-shadow:0 0 12px rgba(251,191,36,.8)} .vy-toast.warn .t{color:#b45309}
  .vy-toast.warn .bar{background:linear-gradient(90deg,#fbbf24,#f97316)}
  @keyframes vy-in{from{opacity:0;transform:translateY(-14px) scale(.97)}to{opacity:1;transform:none}}
  @keyframes vy-out{to{opacity:0;transform:translateY(-10px) scale(.97)}}
  @keyframes vy-bar{from{width:100%}to{width:0}}
  @media (prefers-reduced-motion:reduce){.vy-toast,.vy-toast.out{animation:none}}
  @media print{.vy-toast-wrap{display:none}}`;
  document.head.appendChild(st);
}

function wrap() {
  let w = document.querySelector<HTMLDivElement>(".vy-toast-wrap");
  if (!w) {
    w = document.createElement("div");
    w.className = "vy-toast-wrap";
    w.setAttribute("aria-live", "polite");
    document.body.appendChild(w);
  }
  return w;
}

/** Scrolls the page (and the admin content area) back to the top. */
export function scrollToTop() {
  window.scrollTo({ top: 0, behavior: "smooth" });
  document.querySelectorAll("main").forEach((m) => m.scrollTo({ top: 0, behavior: "smooth" }));
}

export function notify(message: string, opts: { ms?: number; title?: string; warn?: boolean; scrollTop?: boolean } = {}) {
  if (typeof document === "undefined" || !message) return;
  const warn = opts.warn ?? /no network|saved on this device/i.test(message);
  const ms = opts.ms ?? (warn ? 6000 : 2800);
  ensureStyle();
  const el = document.createElement("div");
  el.className = `vy-toast${warn ? " warn" : ""}`;
  el.setAttribute("role", "status");
  const icon = warn
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round"><path d="M12 7v6M12 17h.01"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  el.innerHTML = `<div class="ic">${icon}</div><div><div class="t"></div><div class="m"></div></div><div class="bar" style="animation-duration:${ms}ms"></div>`;
  (el.querySelector(".t") as HTMLElement).textContent = opts.title ?? (warn ? "Kept on this device" : "Done");
  (el.querySelector(".m") as HTMLElement).textContent = message.replace(/^✓\s*/, "");
  const w = wrap();
  w.appendChild(el);
  while (w.children.length > 3) w.firstElementChild?.remove();
  const close = () => {
    el.classList.add("out");
    window.setTimeout(() => el.remove(), 260);
  };
  el.addEventListener("click", close);
  window.setTimeout(close, ms);
  if (opts.scrollTop !== false) scrollToTop();
}
