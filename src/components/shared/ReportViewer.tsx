"use client";
// Shows a report inside the page (no new tab): PDF pages drawn with the app's own PDF reader, so it
// works on phones too (phone browsers often cannot show a PDF inside a page). Images are shown as is.
import React, { useEffect, useRef, useState } from "react";
import { fileUrl } from "@/lib/upload-client";

export function ReportViewer({ fileId, name, mimeType }: { fileId: string; name: string; mimeType?: string | null }) {
  const isPdf = (mimeType || "").includes("pdf") || name.toLowerCase().endsWith(".pdf");
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");

  useEffect(() => {
    if (!isPdf) return;
    let cancelled = false;
    const box = holder.current;
    if (!box) return;
    box.innerHTML = "";
    setState("loading");
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
        const data = await (await fetch(fileUrl(fileId), { credentials: "same-origin" })).arrayBuffer();
        const task = pdfjs.getDocument({ data });
        const pdf = await task.promise;
        const width = Math.max(320, Math.min(box.clientWidth || 800, 1100));
        for (let n = 1; n <= pdf.numPages && !cancelled; n++) {
          const page = await pdf.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const ratio = window.devicePixelRatio || 1;
          const vp = page.getViewport({ scale: (width / base.width) * ratio });
          const canvas = document.createElement("canvas");
          canvas.width = vp.width;
          canvas.height = vp.height;
          canvas.style.width = "100%";
          canvas.className = "block bg-white border border-slate-200 rounded-lg mb-2";
          box.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp, canvas }).promise;
        }
        await task.destroy();
        if (!cancelled) setState("ok");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fileId, isPdf]);

  return (
    <div className="space-y-1">
      {isPdf ? (
        <>
          {state === "loading" && <div className="text-xs text-slate-500 py-6 text-center">Opening report…</div>}
          {state === "error" && (
            <div className="text-xs text-rose-700 py-3">
              Could not show this file here.{" "}
              <a href={fileUrl(fileId)} target="_blank" rel="noreferrer" className="font-bold underline">
                Open it in a new tab ↗
              </a>
            </div>
          )}
          <div ref={holder} />
        </>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fileUrl(fileId)} alt={name} className="w-full rounded-lg border border-slate-200 bg-white" />
      )}
      <a href={fileUrl(fileId)} target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-teal-700">
        {name} — open in new tab ↗
      </a>
    </div>
  );
}
