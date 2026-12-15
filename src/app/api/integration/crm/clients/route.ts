// src/app/api/integration/crm/clients/route.ts
// Signed call from the billing CRM (Vyora CareOS): the list of companies, so the CRM can pick / create a
// client without anyone typing ids. Company details only – never employees or medical data.
import { NextResponse } from "next/server";
import { isNull } from "drizzle-orm";
import { db } from "@/db";
import { clients } from "@/db/schema";
import { verifyRequest, SIG_HEADER, TS_HEADER } from "@/lib/crm-signature";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const secret = process.env.CRM_INTEGRATION_SECRET ?? "";
  if (secret.length < 32) return NextResponse.json({ error: "Integration is not configured." }, { status: 503 });
  const raw = await req.text();
  const u = new URL(req.url);
  if (!verifyRequest(secret, "POST", `${u.pathname}${u.search}`, raw, req.headers.get(TS_HEADER), req.headers.get(SIG_HEADER))) {
    return NextResponse.json({ error: "Bad signature." }, { status: 401 });
  }
  const rows = await db
    .select({ id: clients.id, name: clients.name, code: clients.code, contactPerson: clients.contactPerson, email: clients.email, phone: clients.phone, address: clients.address, totalStrength: clients.totalStrength, isActive: clients.isActive })
    .from(clients)
    .where(isNull(clients.deletedAt))
    .orderBy(clients.name);
  return NextResponse.json({ clients: rows }, { headers: { "Cache-Control": "no-store" } });
}
