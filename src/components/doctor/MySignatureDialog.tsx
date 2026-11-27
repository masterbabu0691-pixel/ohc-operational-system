"use client";
// src/components/doctor/MySignatureDialog.tsx
// "My signature": the doctor draws (mouse / finger / pen) or uploads a signature ONCE; it is then
// reused at every sign-off. Changing it is logged.
import { useEffect, useRef, useState } from "react";
import { saveMySignature } from "@/actions/signature-actions";
import { fileUrl } from "@/lib/upload-client";

export function MySignatureDialog({
  currentFileId,
  pendingFileId,
  onClose,
  onSaved,
}: {
  currentFileId: string | null;
  pendingFileId?: string | null;
  onClose: () => void;
  onSaved: (fileId: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [upload, setUpload] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    canvasRef.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const p = point(e);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#002642";
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const p = point(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setHasInk(true);
  };
  const up = () => {
    drawing.current = false;
  };
  const clear = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    setHasInk(false);
    setUpload(null);
  };

  const pickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return alert("Choose a PNG or JPG image of your signature.");
    if (f.size > 1024 * 1024) return alert("The image is larger than 1 MB.");
    const reader = new FileReader();
    reader.onload = () => setUpload(String(reader.result));
    reader.readAsDataURL(f);
  };

  const save = async () => {
    const dataUrl = upload ?? (hasInk ? canvasRef.current?.toDataURL("image/png") : null);
    if (!dataUrl) return alert("Draw your signature in the box, or upload a photo of it.");
    setSaving(true);
    const res = await saveMySignature({ imageDataUrl: dataUrl });
    setSaving(false);
    if (res.success && res.fileId) onSaved(res.fileId);
    else alert(res.error || "Could not save the signature.");
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true">
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-[#002642]">My signature</h2>
          <button type="button" onClick={onClose} className="px-2 py-1 border rounded-lg">
            Close
          </button>
        </div>
        {currentFileId && (
          <div className="flex items-center gap-2">
            <span className="font-semibold text-emerald-700">Approved:</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(currentFileId)} alt="Approved signature" className="h-10 border rounded bg-white" />
          </div>
        )}
        {pendingFileId && (
          <div className="flex items-center gap-2">
            <span className="font-semibold text-amber-700">Waiting for Super Admin approval:</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(pendingFileId)} alt="Pending signature" className="h-10 border rounded bg-white" />
          </div>
        )}
        <p className="text-slate-500">
          Sign once below (mouse, finger or pen), or upload a photo. A Super Admin approves it, then it is used for every report you
          sign, with your name, degree, registration no. and the company name printed under it. You never need to add a stamp.
        </p>
        {upload ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={upload} alt="Uploaded signature" className="w-full h-32 object-contain border rounded-xl bg-white" />
        ) : (
          <canvas
            ref={canvasRef}
            width={600}
            height={200}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerLeave={up}
            className="w-full h-32 border border-slate-300 rounded-xl bg-white touch-none cursor-crosshair"
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <button type="button" onClick={clear} className="px-3 py-1.5 border rounded-lg">
              Clear
            </button>
            <label className="px-3 py-1.5 border rounded-lg cursor-pointer">
              Upload photo
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={pickFile} className="hidden" />
            </label>
          </div>
          <button type="button" onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-[#008C8C] text-white font-bold disabled:opacity-50">
            {saving ? "Sending..." : "Send for approval"}
          </button>
        </div>
      </div>
    </div>
  );
}
