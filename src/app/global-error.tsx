// src/app/global-error.tsx
// Last safety net (the whole page failed): plain message + reference code only.
"use client";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const ref = (error.digest || "CLIENT").slice(0, 10).toUpperCase();
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#f8fafc", margin: 0 }}>
        <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 360, width: "100%", textAlign: "center", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16, padding: 24 }}>
            <h1 style={{ color: "#002642", fontSize: 18, margin: "0 0 8px" }}>Something went wrong</h1>
            <p style={{ color: "#475569", fontSize: 14 }}>Please try again. If it keeps happening, tell Vyora support this code:</p>
            <div style={{ fontFamily: "monospace", fontWeight: 900, color: "#008C8C", fontSize: 16, letterSpacing: 2, margin: "8px 0 16px" }}>{ref}</div>
            <button onClick={() => reset()} style={{ padding: "8px 16px", borderRadius: 12, background: "#002642", color: "#fff", border: 0, fontWeight: 700 }}>
              Try again
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
