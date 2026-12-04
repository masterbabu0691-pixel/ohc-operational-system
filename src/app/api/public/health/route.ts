// /api/public/health – for the uptime check (GitHub Actions, .github/workflows/uptime.yml). No login, no data shown.
//   /api/public/health        -> the app answers (does not wake the database – Neon Free has limited compute hours)
//   /api/public/health?db=1   -> also asks the database one tiny question (used a few times a day)
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const checkDb = new URL(req.url).searchParams.get("db") === "1";
  if (!checkDb) return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  const t = Date.now();
  try {
    await db.execute(sql`select 1`);
    return NextResponse.json({ ok: true, db: "ok", ms: Date.now() - t }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // never show the error text (could hold connection details) – the server log has it
    console.error("[health] database check failed");
    return NextResponse.json({ ok: false, db: "down" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
