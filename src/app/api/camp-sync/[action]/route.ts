// MAIN SYSTEM endpoints for camp servers (zero-internet camps). No browser session: the first two need the
// coordinator's / Super Admin's own email + password; the rest need the camp server's secret key.
//   POST camps     {email, password}            -> camps that can be moved to a camp server
//   POST link      {email, password, campId}    -> secret key + UHID block; camp becomes view-only online
//   POST download  {table, offset}  (key)       -> one page of the camp's data
//   POST upload    {tables, audit}  (key)       -> changed rows of the camp
//   POST file      bytes + x-file-* headers (key) -> one part of a report file
//   POST finish    (key)                        -> "Camp finished": unlock + return unused UHIDs
//   POST status    (key)                        -> is the link still active
import { NextResponse } from "next/server";
import { IS_CAMP_SERVER } from "@/lib/authz";
import {
  DOWNLOAD_TABLES,
  FILE_PART_BYTES,
  SyncError,
  applyUpload,
  createLink,
  downloadPage,
  finishLink,
  linkFromRequest,
  linkableCamps,
  receiveFilePart,
  verifyLinker,
  makeLinkPass,
} from "@/lib/camp-sync/main";

export const dynamic = "force-dynamic";

const ok = (data: unknown) => NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  try {
    // A camp server never hands out its own camps.
    if (IS_CAMP_SERVER) throw new SyncError(400, "This is a camp server, not the main system.");

    if (action === "file") {
      const link = await linkFromRequest(req);
      const meta = JSON.parse(Buffer.from(req.headers.get("x-file-row") || "", "base64").toString("utf8") || "{}");
      const part = Number(req.headers.get("x-file-part") || 0);
      const parts = Number(req.headers.get("x-file-parts") || 1);
      const bytes = Buffer.from(await req.arrayBuffer());
      if (bytes.length > FILE_PART_BYTES + 1024) throw new SyncError(413, "File part too large.");
      return ok(await receiveFilePart(link, meta, part, parts, bytes));
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    switch (action) {
      case "camps": {
        const u = await verifyLinker(String(body.email ?? ""), String(body.password ?? ""), { code: body.code ? String(body.code) : undefined });
        return ok({ camps: await linkableCamps(u), name: u.name, linkPass: await makeLinkPass(u) });
      }
      case "link": {
        const u = await verifyLinker(String(body.email ?? ""), String(body.password ?? ""), { code: body.code ? String(body.code) : undefined, linkPass: body.linkPass ? String(body.linkPass) : undefined });
        const link = await createLink(u, String(body.campId ?? ""));
        return ok({ ...link, tables: DOWNLOAD_TABLES.map((t) => t.table), linkedBy: u.name });
      }
      case "download": {
        const link = await linkFromRequest(req);
        return ok(await downloadPage(link, String(body.table ?? ""), Number(body.offset ?? 0)));
      }
      case "upload": {
        const link = await linkFromRequest(req);
        const counts = await applyUpload(
          link,
          (body.tables ?? {}) as Parameters<typeof applyUpload>[1],
          (Array.isArray(body.audit) ? body.audit : []) as Parameters<typeof applyUpload>[2]
        );
        // owner 09-12-2026: tests moved to their own desk on the laptop (pre-approved splits only)
        if (Array.isArray(body.campSplits) && body.campSplits.length) {
          const { applyUploadedSplits } = await import("@/lib/camp-powers-apply");
          const splits = (body.campSplits as { from?: unknown; to?: unknown }[]).map((x) => ({ from: String(x?.from ?? ""), to: String(x?.to ?? "") })).filter((x) => x.from && x.to);
          counts.camp_splits = await applyUploadedSplits(link.campId, splits, "Camp coordinator");
        }
        return ok({ ok: true, counts });
      }
      case "finish": {
        const link = await linkFromRequest(req);
        return ok({ ok: true, ...(await finishLink(link, String(body.by ?? "Camp server"))) });
      }
      case "status": {
        const link = await linkFromRequest(req);
        return ok({ ok: true, status: link.status, campId: link.campId, lastSyncAt: link.lastSyncAt });
      }
      default:
        throw new SyncError(404, "Unknown action.");
    }
  } catch (err) {
    const status = err instanceof SyncError ? err.status : 500;
    if (status === 500) console.error("[camp-sync]", action, err);
    return NextResponse.json({ error: err instanceof Error && status !== 500 ? err.message : "The main system could not complete this. Try again." }, { status });
  }
}
