"use client";
// Continuous camera barcode scanner (owner 17-12-2026, lab report handover). Phone's built-in BarcodeDetector first
// (fast), ZXing as fallback – same approach as the phlebotomy scanner. The same code read again within 3 s is
// ignored (the camera sees one report many times per second).
import React, { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader, type IScannerControls } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";

export function CameraScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const handler = useRef(onCode);
  handler.current = onCode;
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    let raf: number | null = null;
    let stream: MediaStream | null = null;
    let controls: IScannerControls | null = null;
    const emit = (raw: string) => {
      const code = String(raw ?? "").trim();
      if (!code) return;
      const t = Date.now();
      if (code === last.current.code && t - last.current.at < 3000) return;
      last.current = { code, at: t };
      handler.current(code);
    };
    (async () => {
      try {
        if (!window.isSecureContext && location.hostname !== "localhost") throw new Error("The camera needs a secure (https) page.");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (!alive) return stream.getTracks().forEach((t) => t.stop());
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play();
        setLoading(false);
        if ("BarcodeDetector" in window) {
          const Detector = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
          const detector = new Detector({ formats: ["code_128", "code_39", "ean_13", "ean_8", "qr_code", "codabar", "itf"] });
          const loop = async () => {
            if (!alive) return;
            try {
              if (v.readyState >= 2) {
                const r = await detector.detect(v);
                if (r?.[0]?.rawValue) emit(r[0].rawValue);
              }
            } catch {
              /* next frame */
            }
            raf = requestAnimationFrame(loop);
          };
          raf = requestAnimationFrame(loop);
          return;
        }
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.EAN_13, BarcodeFormat.QR_CODE, BarcodeFormat.ITF]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
        controls = await reader.decodeFromVideoElement(v, (res) => {
          if (res && alive) emit(res.getText());
        });
      } catch (e) {
        setLoading(false);
        setError(e instanceof Error ? e.message : "Camera not available.");
      }
    })();
    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      controls?.stop();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="relative rounded-2xl overflow-hidden bg-black">
      <video ref={videoRef} playsInline muted className="w-full max-h-[45vh] object-cover" />
      <div className="pointer-events-none absolute inset-x-8 top-1/2 -translate-y-1/2 h-24 border-2 border-emerald-400/80 rounded-xl" />
      {loading && <div className="absolute inset-0 flex items-center justify-center text-white text-sm">Starting camera…</div>}
      {error && <div className="absolute inset-0 flex items-center justify-center text-white text-sm p-4 text-center bg-black/70">{error}</div>}
      <button type="button" onClick={onClose} className="absolute top-2 right-2 px-3 py-1.5 rounded-lg bg-white/90 text-xs font-bold">Stop camera</button>
    </div>
  );
}

/** Short beep + vibration: high for OK, low for a problem. */
export function feedback(ok: boolean) {
  try {
    const Ctx = (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = ok ? 1250 : 320;
    g.gain.value = 0.12;
    o.connect(g);
    g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (ok ? 0.12 : 0.35));
    setTimeout(() => ctx.close(), 600);
  } catch {
    /* no sound */
  }
  try {
    navigator.vibrate?.(ok ? 60 : [120, 60, 120]);
  } catch {
    /* no vibration */
  }
}
