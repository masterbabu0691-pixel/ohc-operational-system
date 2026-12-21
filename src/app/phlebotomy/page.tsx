// src/app/phlebotomy/page.tsx
"use client";

import { PersonStrip } from "@/components/shared/PersonStrip";
import { CampServerNotice } from "@/components/shared/CampServerNotice";
import { runOrQueue, onQueueChange, queueItems, dismissItem, flushQueue, type QueueItem } from "@/lib/save-queue";
import { AddedDeskTabs } from "@/components/desk/AddedDeskTabs";
import React, { useState, useEffect, useRef } from "react";
import { getCampsList } from "@/actions/camp-actions";
import {
  getStationEmployeesWithStatus,
  getStationCounts,
  toggleEmployeeArrivalAtStation,
  checkBarcodeAvailability,
  submitPhlebotomyCollection,
  lookupAndVerifySampleByBarcode,
  submitPhlebotomyHandover,
  getPhlebotomyExportRoster,
  requestCorrectionUnlock,
} from "@/actions/clinical-actions";
import * as XLSX from "xlsx";
import { getHandoverBatches, getHandoverBatchSheet, getNotHandedOverSheet } from "@/actions/handover-actions";
import { downloadHandoverSheet } from "@/lib/handover-excel";
import { BrowserMultiFormatReader, IScannerControls } from "@zxing/browser";
import { listSamples } from "@/actions/sample-actions";
import { phleboComplete, type SampleDef } from "@/lib/samples";
import { checkKitBarcode, kitMain, type KitFormat } from "@/lib/kit-barcode";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import {
  Barcode,
  Camera,
  FileSpreadsheet,
  AlertTriangle,
  Building2,
  Search,
  CheckCircle2,
  Smartphone,
  Zap,
  X,
  Lock,
  Truck,
  FlaskConical,
} from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { StationAttendanceBar } from "@/components/shared/StationAttendanceBar";

import { useLiveRefresh } from "@/lib/use-live-refresh";
import { notify } from "@/lib/notify";
type PhleboMode = "COLLECTION" | "VERIFY_URINE" | "HANDOVER";

export default function PhlebotomyStationPage() {
  const [camps, setCamps] = useState<any[]>([]);
  const [selectedCampId, setSelectedCampId] = useState("");
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedEmp, setSelectedEmp] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [mode, setMode] = useState<PhleboMode>("COLLECTION");
  const [queueTab, setQueueTab] = useState<"pending" | "completed">("pending");
  // Big camps: only this tab + search (first 100) comes from the server; counts separately.
  const [counts, setCounts] = useState({ waiting: 0, done: 0 });

  const [barcodeInput, setBarcodeInput] = useState("");
  // Owner 09-12-2026: after Confirm, a big screen + sound says what really happened – LOCKED (server confirmed)
  // or NOT LOCKED (kept on this phone, no internet) – so the phlebotomist never guesses.
  const [confirmShow, setConfirmShow] = useState<{ kind: "locked" | "offline"; name: string; kit: string } | null>(null);
  useEffect(() => {
    if (!confirmShow) return;
    const t = setTimeout(() => setConfirmShow(null), confirmShow.kind === "locked" ? 3500 : 8000);
    return () => clearTimeout(t);
  }, [confirmShow]);
  // Phlebotomy saves still on this device (no network) or refused later by the server.
  const [phleboQueue, setPhleboQueue] = useState<QueueItem[]>([]);
  const alarmedRef = useRef<Set<string>>(new Set());
  const [bloodCollected, setBloodCollected] = useState(false);
  const [urineCollected, setUrineCollected] = useState(false);
  const [specialCollected, setSpecialCollected] = useState(false);
  // Samples added in Desks & Samples settings (Stool, ...)
  const [sampleDefs, setSampleDefs] = useState<SampleDef[]>([]);
  const [extraChecked, setExtraChecked] = useState<Record<string, boolean>>({});
  const [verifySample, setVerifySample] = useState("urine");
  const [kitFormat, setKitFormat] = useState<KitFormat>("ANY");
  // owner 21-12-2026: the refused scan is shown in orange until the next scan
  const [badScan, setBadScan] = useState<string | null>(null);
  useEffect(() => {
    listSamples().then((r) => {
      setSampleDefs(r.config.samples);
      setKitFormat(r.config.kitFormat ?? "ANY");
    });
  }, []);
  const sampleName = (k: string) => sampleDefs.find((d) => d.key === k)?.name ?? k;
  const dropSamples = sampleDefs.filter((d) => d.active && d.mode === "DROP_SCAN");
  const [errorBanner, setErrorBanner] = useState("");
  const [successBanner, setSuccessBanner] = useState("");
  // Success messages show as the card at the top (no green box lower down the page). Scans keep the
  // screen where it is; saves go back to the top for the next person.
  useEffect(() => {
    if (successBanner) notify(successBanner, { scrollTop: !/scann|received|added .* to handover|already/i.test(successBanner) });
  }, [successBanner]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  // Handover batches of this camp (each has its own Excel with only its people).
  const [batches, setBatches] = useState<{ batchNumber: number; handoverType: string; phleboName: string; riderName: string; count: number; handedOverAt: string }[]>([]);
  const loadBatches = async () => {
    if (!selectedCampId) return;
    const r = await getHandoverBatches(selectedCampId);
    setBatches(r.batches);
  };
  const downloadBatch = async (batchNumber: number) => {
    const r = await getHandoverBatchSheet(selectedCampId, batchNumber);
    if (!r.success) return setErrorBanner(r.error || "Could not prepare the batch Excel.");
    downloadHandoverSheet(r.sheet);
  };
  const downloadNotHandedOver = async () => {
    const r = await getNotHandedOverSheet(selectedCampId);
    if (!r.success) return setErrorBanner(r.error || "Could not prepare the list.");
    if (!r.sheet.rows.length) return setSuccessBanner("Everyone collected so far is already handed over.");
    downloadHandoverSheet(r.sheet);
  };

  const [quickScanInput, setQuickScanInput] = useState("");
  const [verifiedUrineEmp, setVerifiedUrineEmp] = useState<any | null>(null);
  const [phleboName, setPhleboName] = useState("");
  const [riderName, setRiderName] = useState("");
  const [phleboAck, setPhleboAck] = useState(false);
  const [riderAck, setRiderAck] = useState(false);
  const [handoverScannedEmps, setHandoverScannedEmps] = useState<any[]>([]);

  const [isLiveScanning, setIsLiveScanning] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerControlsRef = useRef<IScannerControls | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const barcodeRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const quickScanRef = useRef<HTMLInputElement | null>(null);

  // Continuous scanning (Urine verify + Handover): the camera stays open and reads container after
  // container, like a warehouse scanner. Same code again within a few seconds is ignored.
  type ScanLogItem = { code: string; status: "ok" | "warn" | "error"; text: string; at: number };
  const [scanLog, setScanLog] = useState<ScanLogItem[]>([]);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const scanBusyRef = useRef(false);
  const detectedHandlerRef = useRef<(raw: string) => Promise<void>>(async () => {});
  const isContinuous = mode === "VERIFY_URINE" || mode === "HANDOVER";
  const pushScanLog = (item: Omit<ScanLogItem, "at">) =>
    setScanLog((prev) => [{ ...item, at: Date.now() }, ...prev].slice(0, 200));

  const playScannerBeep = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(2000, ctx.currentTime);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch {}
  };

  // Low buzz = problem (not found / duplicate), so staff notice without looking at the screen.
  const playErrorBuzz = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {}
  };

  // Owner 09-12-2026: the phone SAYS the name and kit number after Confirm (eyes stay on the patient).
  const speak = (text: string) => {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-IN";
      u.rate = 0.95;
      synth.speak(u);
    } catch {}
  };
  // "397518453" → "3 9 7 5 1 8 4 5 3" so every digit / letter is read out on its own.
  const spellKit = (kit: string) => kit.replace(/[^A-Z0-9]/gi, "").split("").join(" ");

  // Batches list: loaded when the Handover tab opens or the camp changes.
  useEffect(() => {
    if (mode === "HANDOVER") loadBatches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedCampId]);

  // Keep the scan box focused on the Urine / Handover tabs so a handheld scanner works hands-free.
  useEffect(() => {
    if (isContinuous && !isLiveScanning) setTimeout(() => quickScanRef.current?.focus(), 100);
  }, [mode, isLiveScanning, isContinuous]);

  useEffect(() => {
    async function load() {
      const data = await getCampsList();
      setCamps(data);
      if (data.length > 0) setSelectedCampId(data[0].id);
    }
    load();
  }, []);

  const loadList = async (o?: { silent?: boolean }) => {
    try {
    if (!selectedCampId) return;
    // List + counts together (one wait instead of two).
    const [list, c] = await Promise.all([
      getStationEmployeesWithStatus(selectedCampId, "PHLEBOTOMY", { tab: queueTab, search: searchQuery, limit: 100 }),
      getStationCounts(selectedCampId, "PHLEBOTOMY"),
    ]);
    setCounts(c);
    setEmployees(list);
    if (selectedEmp && !o?.silent) {
      const updated = list.find((e) => e.id === selectedEmp.id);
      if (updated) setSelectedEmp(updated);
    }
    } catch {
      // No network: keep showing the current list (saves are kept and sent later).
      return undefined;
    }
  };

  // Live list: new arrivals / finished people show up by themselves (every few seconds).
  useLiveRefresh(loadList, { enabled: Boolean(selectedCampId), paused: isSubmitting });

  useEffect(() => {
    loadList();
  }, [selectedCampId]);
  // Tab change or search: ask the server again (search waits until typing stops).
  useEffect(() => {
    loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueTab]);
  useEffect(() => {
    const t = setTimeout(() => loadList(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  useEffect(() => {
    setScanLog([]);
    lastScanRef.current = { code: "", at: 0 };
  }, [mode, selectedCampId]);

  const loadListRef = useRef<(() => void) | null>(null);
  loadListRef.current = () => loadList();
  const handleSelectEmp = (emp: any) => {
    setSelectedEmp(emp);
    setBarcodeInput(emp.labKitBarcode || "");
    setBloodCollected(emp.bloodCollected || false);
    setUrineCollected(emp.urineCollected || false);
    setSpecialCollected(emp.specialContainerCollected || false);
    setExtraChecked(Object.fromEntries((emp.neededSamples ?? []).map((k: string) => [k, Boolean(emp.extraSamples?.[k])])));
    setErrorBanner("");
    setSuccessBanner("");
    setTimeout(() => barcodeRef.current?.focus(), 150);
  };

  const handleToggleArrived = async () => {
    if (!selectedEmp) return;
    // "Keep and retry": say which state is wanted, so a replayed press never flips it back.
    const want = selectedEmp.arrivalStatus === "ARRIVED" ? "PENDING" : "ARRIVED";
    const res = await runOrQueue<any>("toggleEmployeeArrivalAtStation", [{ employeeId: selectedEmp.id, campId: selectedCampId, station: "PHLEBOTOMY", want }], `Mark as arrived – ${selectedEmp.fullName}`, { arrivalStatus: want });
    if (res.success) {
      setSelectedEmp({ ...selectedEmp, arrivalStatus: res.arrivalStatus });
      if (!res.queued) loadList();
    } else {
      // Show why it was refused (previously failures were silently ignored).
      alert(res.error || "Could not update arrival status.");
    }
  };

  // Instant Duplicate Barcode Check (runs immediately on scan or change)
  const kitLenKey = () => `ohc.kitLen.${selectedCampId}`;
  const knownKitLength = () => {
    const n = Number(typeof window !== "undefined" ? window.localStorage.getItem(kitLenKey()) : 0);
    return n > 0 ? n : null;
  };
  const validateBarcodeInstant = async (code: string) => {
    if (!selectedEmp || !code.trim()) return;
    const check = await checkBarcodeAvailability({ barcode: code, employeeId: selectedEmp.id }).catch(() => null);
    if (!check) return; // no network: the phone checks again on Confirm
    if ("kitLength" in check && check.kitLength) window.localStorage.setItem(kitLenKey(), String(check.kitLength));
    if (!check.available) {
      setErrorBanner(check.error || "Duplicate barcode!");
    } else {
      setErrorBanner("");
      // owner 10-12-2026: the scanner added one extra digit → shown and removed
      if ("trimmed" in check && check.trimmed && check.code) {
        setBarcodeInput(check.code);
        setSuccessBanner(`Scanner added an extra digit "${check.trimmed}" – removed. Kit: ${check.code}`);
      }
    }
  };

  const handleBarcodeDetected = async (rawText: string) => {
    const cleanCode = rawText.trim().toUpperCase();
    if (!cleanCode) return;

    if (mode === "COLLECTION") {
      playScannerBeep();
      if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
      setIsLiveScanning(false);
      setBarcodeInput(cleanCode);
      setSuccessBanner(`✓ Scanned & Auto-Filled Barcode: ${cleanCode}`);
      await validateBarcodeInstant(cleanCode);
      return;
    }

    // Continuous modes (camera): ignore the same container while it stays in view; one lookup at a time
    // (the camera simply reads it again if it was busy).
    const now = Date.now();
    if (scanBusyRef.current) return;
    if (lastScanRef.current.code === cleanCode && now - lastScanRef.current.at < 2500) {
      lastScanRef.current.at = now;
      return;
    }
    lastScanRef.current = { code: cleanCode, at: now };
    scanBusyRef.current = true;
    try {
      await processContinuousScan(cleanCode);
    } finally {
      scanBusyRef.current = false;
    }
  };

  const processContinuousScan = async (cleanCode: string) => {
    const result =
      mode === "VERIFY_URINE" ? await handleVerifyUrineLookup(cleanCode, true) : await handleHandoverScanLookup(cleanCode);
    if (result.status === "error") {
      playErrorBuzz();
      if (navigator.vibrate) navigator.vibrate([300]);
    } else {
      playScannerBeep();
      if (navigator.vibrate) navigator.vibrate(result.status === "ok" ? [80] : [80, 60, 80]);
    }
  };

  // Handheld scanner / typed code + Enter: the box clears at once so the next scan starts clean, and
  // codes wait in line (a fast scanner can send the next one before the last lookup has finished).
  const manualQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastManualRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const handleManualScan = (raw: string) => {
    const cleanCode = raw.trim().toUpperCase();
    setQuickScanInput("");
    if (!cleanCode) return;
    const now = Date.now();
    if (lastManualRef.current.code === cleanCode && now - lastManualRef.current.at < 1500) {
      pushScanLog({ code: cleanCode, status: "warn", text: "Same code scanned twice – counted once" });
      return;
    }
    lastManualRef.current = { code: cleanCode, at: now };
    manualQueueRef.current = manualQueueRef.current.then(() => processContinuousScan(cleanCode)).catch(() => {});
  };
  detectedHandlerRef.current = handleBarcodeDetected;

  // Ultra-Fast Camera Loop: Native Hardware BarcodeDetector first (~20ms), ZXing targeted fallback
  useEffect(() => {
    if (!isLiveScanning) {
      if (scannerControlsRef.current) {
        scannerControlsRef.current.stop();
        scannerControlsRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) videoRef.current.srcObject = null;
      setTorchOn(false);
      setHasTorch(false);
      setCameraLoading(false);
      return;
    }

    let isSubscribed = true;
    let rafId: number | null = null;
    setCameraLoading(true);

    async function initFastCamera() {
      try {
        const isSecure =
          typeof window !== "undefined" &&
          (window.isSecureContext ||
            window.location.hostname === "localhost" ||
            window.location.hostname === "127.0.0.1");

        if (!isSecure && window.location.protocol === "http:" && window.location.hostname !== "localhost") {
          throw new Error("Camera stream requires HTTPS.");
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            // @ts-expect-error continuous autofocus hint for mobile rear cameras
            focusMode: "continuous",
          },
          audio: false,
        });

        if (!isSubscribed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraLoading(false);

          const track = stream.getVideoTracks()[0];
          const caps = (track as any)?.getCapabilities?.();
          if (caps?.torch) setHasTorch(true);
        }

        // Fast Path: Native Hardware BarcodeDetector
        if (typeof window !== "undefined" && "BarcodeDetector" in window) {
          const detector = new (window as any).BarcodeDetector({
            formats: ["code_128", "code_39", "ean_13", "ean_8", "qr_code", "codabar"],
          });
          const scanLoop = async () => {
            if (!isSubscribed || !videoRef.current) return;
            try {
              if (videoRef.current.readyState >= 2) {
                const results = await detector.detect(videoRef.current);
                if (results && results.length > 0 && isSubscribed) {
                  await detectedHandlerRef.current(results[0].rawValue);
                  // Collection closes the camera after one scan; Urine/Handover keep scanning.
                  if (!continuousRef.current) return;
                }
              }
            } catch {}
            rafId = requestAnimationFrame(scanLoop);
          };
          rafId = requestAnimationFrame(scanLoop);
          return;
        }

        // Fallback: Targeted ZXing (only common lab formats)
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.EAN_13,
          BarcodeFormat.QR_CODE,
        ]);
        const codeReader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 100 });
        const controls = await codeReader.decodeFromVideoElement(videoRef.current!, (result) => {
          if (result && isSubscribed) {
            detectedHandlerRef.current(result.getText());
          }
        });
        scannerControlsRef.current = controls;
      } catch (err: any) {
        if (isSubscribed) {
          setErrorBanner("Camera error: " + (err?.message || "Check camera permissions."));
          setIsLiveScanning(false);
          setCameraLoading(false);
        }
      }
    }

    const timer = setTimeout(initFastCamera, 80);
    return () => {
      isSubscribed = false;
      clearTimeout(timer);
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (scannerControlsRef.current) {
        scannerControlsRef.current.stop();
        scannerControlsRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [isLiveScanning]);

  const continuousRef = useRef(false);
  continuousRef.current = isContinuous;

  const toggleTorch = async () => {
    if (streamRef.current) {
      const track = streamRef.current.getVideoTracks()[0];
      const nextTorch = !torchOn;
      try {
        await (track as any).applyConstraints({ advanced: [{ torch: nextTorch }] });
        setTorchOn(nextTorch);
      } catch {}
    }
  };

  const handlePhotoCaptured = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (typeof window !== "undefined" && "BarcodeDetector" in window) {
        const detector = new (window as any).BarcodeDetector({
          formats: ["code_128", "code_39", "ean_13", "ean_8", "qr_code", "codabar"],
        });
        const bitmap = await createImageBitmap(file);
        const detected = await detector.detect(bitmap);
        if (detected?.length > 0) {
          await handleBarcodeDetected(detected[0].rawValue);
          e.target.value = "";
          return;
        }
      }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const codeReader = new BrowserMultiFormatReader();
          const result = await codeReader.decodeFromImageUrl(reader.result as string);
          if (result) await handleBarcodeDetected(result.getText());
          else setErrorBanner("Could not detect barcode from photo.");
        } catch {
          setErrorBanner("Could not read barcode. Ensure good lighting or type manually.");
        } finally {
          e.target.value = "";
        }
      };
      reader.readAsDataURL(file);
    } catch (err: any) {
      setErrorBanner("Photo process error: " + err.message);
      e.target.value = "";
    }
  };

  useEffect(() => {
    let lastWaiting = -1;
    const read = () => {
      const items = queueItems().filter((q) => q.action === "submitPhlebotomyCollection");
      setPhleboQueue(items);
      const w = items.filter((q) => q.state === "waiting").length;
      if (lastWaiting > w) loadListRef.current?.(); // something was sent: show it as locked
      lastWaiting = w;
      for (const q of items) {
        if (q.state === "failed" && !alarmedRef.current.has(q.id)) {
          alarmedRef.current.add(q.id);
          playErrorBuzz();
          setTimeout(playErrorBuzz, 450);
          setTimeout(() => speak(`Alert. Sample not saved. ${q.label.replace(/^Sample collection – /, "")}. Check the kit now.`), 900);
          if (navigator.vibrate) navigator.vibrate([400, 150, 400]);
        }
      }
    };
    read();
    const off = onQueueChange(read);
    const t = setInterval(read, 5000);
    return () => {
      off?.();
      clearInterval(t);
    };
  }, []);

  const handleSubmitCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp) return;
    if (selectedEmp.arrivalStatus === "PENDING") {
      setErrorBanner("Mandatory Rule: Please click 'Mark As Arrived' first before saving sample collection.");
      return;
    }
    if (!barcodeInput.trim()) {
      setErrorBanner("Please scan or enter the pre-applied lab kit barcode.");
      return;
    }

    // Same checks on the phone, so a wrong scan is stopped even with no internet (owner 09-12-2026).
    const local = selectedEmp.barcodeLocked && selectedEmp.labKitBarcode === barcodeInput.trim().toUpperCase()
      ? null
      : checkKitBarcode(barcodeInput, { uhid: selectedEmp.uhid, empCode: selectedEmp.empCode }, kitFormat, knownKitLength());
    if (local && !local.ok) {
      playErrorBuzz();
      speak("Wrong barcode. Scan the kit again.");
      setBadScan(barcodeInput.trim().toUpperCase());
      return setErrorBanner(local.error);
    }
    if (local?.ok && local.trimmed) setBarcodeInput(local.code); // extra scanner digit removed (also offline)
    // This person is already saved on this phone (waiting to send): no second entry (owner 09-12-2026).
    const mine = phleboQueue.find((q) => (q.args?.[0] as { employeeId?: string })?.employeeId === selectedEmp.id && q.state === "waiting");
    if (mine) {
      playErrorBuzz();
      return setErrorBanner(`${selectedEmp.fullName} is already saved on this phone (kit ${String((mine.args?.[0] as { scannedBarcode?: string })?.scannedBarcode ?? "")}) – waiting for the network. It is sent by itself; do not collect again.`);
    }
    // Kits saved on this phone but not sent yet are already "locked" here: the same kit for another person is refused.
    const main = kitMain(barcodeInput);
    const usedHere = phleboQueue.find((q) => {
      const a = (q.args?.[0] ?? {}) as { employeeId?: string; scannedBarcode?: string };
      return a.employeeId !== selectedEmp.id && kitMain(a.scannedBarcode) === main;
    });
    if (usedHere) {
      playErrorBuzz();
      speak("Duplicate kit. Use a new kit.");
      return setErrorBanner(`DUPLICATE KIT: ${barcodeInput} is already saved on this phone for ${usedHere.label.replace(/^Sample collection – /, "")} (not sent yet). Use a new kit.`);
    }

    setIsSubmitting(true);
    setErrorBanner("");

    const res = await runOrQueue<any>("submitPhlebotomyCollection", [{
      employeeId: selectedEmp.id,
      campId: selectedCampId,
      scannedBarcode: local?.ok ? local.code : barcodeInput,
      bloodCollected,
      urineCollected,
      specialContainerCollected: specialCollected,
      extraSamples: extraChecked,
    }], `Sample collection – ${selectedEmp.fullName}`);
    setIsSubmitting(false);

    if (res.success) {
      const kit = String(res.queued ? (local?.ok ? local.code : barcodeInput) : res.labKitBarcode || barcodeInput).trim().toUpperCase();
      setConfirmShow({ kind: res.queued ? "offline" : "locked", name: selectedEmp.fullName, kit });
      if (res.queued) {
        playErrorBuzz();
        if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
        setTimeout(() => speak(`No internet. Saved on phone. ${selectedEmp.fullName}. Kit ${spellKit(kit)}. Keep the kit aside.`), 400);
      } else {
        playScannerBeep();
        setTimeout(playScannerBeep, 180);
        if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
        setTimeout(() => speak(`${selectedEmp.fullName}. Kit ${spellKit(kit)}. Locked.`), 400);
      }
      setSelectedEmp(null);
      setBarcodeInput("");
      loadList();
    } else {
      playErrorBuzz();
      if (navigator.vibrate) navigator.vibrate([300]);
      speak(res.isDuplicate ? "Duplicate kit. Use a new kit." : "Not saved. Check the message.");
      setErrorBanner(res.error || "Collection failed.");
    }
  };

  const handleRequestBarcodeUnlock = async () => {
    if (!selectedEmp) return;
    const reason = prompt(`Why does ${selectedEmp.fullName}'s locked barcode (${selectedEmp.labKitBarcode}) need change?`);
    if (!reason?.trim()) return;
    const res = await requestCorrectionUnlock({
      campId: selectedCampId,
      employeeId: selectedEmp.id,
      station: "PHLEBOTOMY",
      reason,
    });
    if (res.success) setSuccessBanner("Barcode unlock request sent to Camp Coordinator Desk.");
  };

  type ScanResult = { status: "ok" | "warn" | "error" };

  const handleVerifyUrineLookup = async (code: string, markUrine: boolean): Promise<ScanResult> => {
    const clean = code.trim().toUpperCase();
    if (!clean || !selectedCampId) return { status: "error" };
    setErrorBanner("");
    setSuccessBanner("");
    setQuickScanInput("");
    const isUrine = verifySample === "urine";
    const res = await lookupAndVerifySampleByBarcode({
      campId: selectedCampId,
      scannedBarcode: clean,
      markUrineCollected: isUrine && markUrine,
      markSample: isUrine ? undefined : verifySample,
    });
    if (!isUrine) {
      const nm = sampleName(verifySample);
      if (res.success && res.employee) {
        setVerifiedUrineEmp(res.employee);
        if (res.sampleUpdated) {
          setSuccessBanner(`✓ ${nm} received for ${res.employee.fullName} (${res.employee.uhid})`);
          pushScanLog({ code: clean, status: "ok", text: `${res.employee.fullName} · ${nm.toLowerCase()} verified` });
          loadList();
          return { status: "ok" };
        }
        setSuccessBanner(`${res.employee.fullName} – ${nm} was already received earlier`);
        pushScanLog({ code: clean, status: "warn", text: `${res.employee.fullName} · already verified` });
        return { status: "warn" };
      }
      const err = res.error || "Barcode not found in this camp.";
      setErrorBanner(err);
      pushScanLog({ code: clean, status: "error", text: err });
      return { status: "error" };
    }
    if (res.success && res.employee) {
      setVerifiedUrineEmp(res.employee);
      if (res.urineUpdated) {
        const text = `✓ Urine marked COLLECTED for ${res.employee.fullName} (${res.employee.uhid})`;
        setSuccessBanner(text);
        pushScanLog({ code: clean, status: "ok", text: `${res.employee.fullName} · urine verified` });
        loadList();
        return { status: "ok" };
      }
      const text = `${res.employee.fullName} (${res.employee.uhid}) – urine was already verified earlier`;
      setSuccessBanner(text);
      pushScanLog({ code: clean, status: "warn", text: `${res.employee.fullName} · already verified` });
      return { status: "warn" };
    }
    const err = res.error || "Barcode not found in this camp.";
    setErrorBanner(err);
    pushScanLog({ code: clean, status: "error", text: err });
    return { status: "error" };
  };

  // Ids already in the current batch (a ref, so back-to-back camera scans see the latest list).
  const handoverIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    handoverIdsRef.current = new Set(handoverScannedEmps.map((e) => e.id));
  }, [handoverScannedEmps]);

  const handleHandoverScanLookup = async (code: string): Promise<ScanResult> => {
    const clean = code.trim().toUpperCase();
    if (!clean || !selectedCampId) return { status: "error" };
    setErrorBanner("");
    setSuccessBanner("");
    setQuickScanInput("");
    const res = await lookupAndVerifySampleByBarcode({
      campId: selectedCampId,
      scannedBarcode: clean,
      markUrineCollected: false,
    });
    if (res.success && res.employee) {
      if (handoverIdsRef.current.has(res.employee.id)) {
        const text = `${res.employee.fullName} (${clean}) is already in this batch.`;
        setErrorBanner(text);
        pushScanLog({ code: clean, status: "error", text: `${res.employee.fullName} · already in this batch` });
        return { status: "error" };
      }
      handoverIdsRef.current.add(res.employee.id);
      setHandoverScannedEmps((prev) => (prev.some((e) => e.id === res.employee.id) ? prev : [res.employee, ...prev]));
      if (res.employee.handoverVerified) {
        setErrorBanner(
          `⚠️ BATCH DUPLICATION FLAG: ${res.employee.fullName} (${clean}) was already handed over in Batch #${res.employee.handoverBatchNumber} (Rider: ${res.employee.handoverRiderName}).`
        );
        pushScanLog({ code: clean, status: "warn", text: `${res.employee.fullName} · added, but already in Batch #${res.employee.handoverBatchNumber}` });
        return { status: "warn" };
      }
      setSuccessBanner(`✓ Added ${res.employee.fullName} (${clean}) to Handover Batch.`);
      pushScanLog({ code: clean, status: "ok", text: `${res.employee.fullName} · added to batch` });
      return { status: "ok" };
    }
    const err = res.error || "Barcode not found in this camp.";
    setErrorBanner(err);
    pushScanLog({ code: clean, status: "error", text: err });
    return { status: "error" };
  };

  const handleConfirmHandover = async () => {
    if (!phleboName.trim() || !riderName.trim()) {
      setErrorBanner("Enter both Phlebotomist Name and Rider Name.");
      return;
    }
    if (!phleboAck || !riderAck) {
      setErrorBanner("Both Phlebotomist and Rider acknowledgment checkboxes are required.");
      return;
    }
    const res = await submitPhlebotomyHandover({
      campId: selectedCampId,
      phleboName,
      riderName,
      phleboAcknowledged: phleboAck,
      riderAcknowledged: riderAck,
      handoverType: "CAMP_TO_RIDER",
      verifiedEmployeeIds: handoverScannedEmps.map((e) => e.id),
    });
    if (res.success) {
      setSuccessBanner(`Handover Batch #${res.batchNumber} confirmed for ${handoverScannedEmps.length} sample(s) with Rider ${riderName}! Batch Excel downloading…`);
      setHandoverScannedEmps([]);
      setPhleboAck(false);
      setRiderAck(false);
      loadList();
      loadBatches();
      // This batch's own Excel downloads straight away; if the browser blocks it, use "Download" in Batches below.
      try {
        if (res.batchNumber) await downloadBatch(res.batchNumber);
      } catch {
        setErrorBanner(`Batch #${res.batchNumber} is saved, but the Excel did not download. Use "Download" next to it in Batches below.`);
      }
    } else {
      setErrorBanner(res.error || "Handover failed.");
    }
  };

  const handleExportExcel = async (carriedOnly: boolean) => {
    if (!selectedCampId) return;
    setIsExporting(true);
    try {
      const data = await getPhlebotomyExportRoster(selectedCampId, carriedOnly);
      if (!data || data.employees.length === 0) {
        alert(carriedOnly ? "No carried/collected samples found to export yet." : "No employee records found.");
        setIsExporting(false);
        return;
      }

      const exportRows = data.employees.map((row) => ({
        "Sr. No": row.srNo,
        "Employee Name": row.employeeName,
        Age: row.age,
        Sex: row.sex,
        "Contact No": row.contactNo,
        "Agency Name": row.agencyName,
        "Client Name": row.clientName,
        UHID: row.uhid,
        "Barcode Details": row.barcodeDetails,
        "Sample Type Collected": row.sampleType,
        Blood: row.bloodStatus,
        Urine: row.urineStatus,
        "Special Tube": row.specialTubeStatus,
        "Collection Timestamp (DDMMYYYY, HHMMSS)": row.collectedTimestamp,
        "Handover Status": row.handoverStatus,
        "Phlebo Name": row.phleboName,
        "Rider Name": row.riderName,
        "Handover Timestamp (DDMMYYYY, HHMMSS)": row.handoverTimestamp,
      }));

      const ws = XLSX.utils.json_to_sheet(exportRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, carriedOnly ? "Handover Carried Samples" : "Phlebo All Roster");
      const cleanCampName = data.campName.replace(/[^a-zA-Z0-9_-]/g, "_");
      XLSX.writeFile(
        wb,
        carriedOnly
          ? `Lab_Handover_Carried_Samples_${cleanCampName}.xlsx`
          : `Phlebotomy_Full_Roster_${cleanCampName}.xlsx`
      );
    } catch (err: any) {
      alert("Export failed: " + err.message);
    } finally {
      setIsExporting(false);
    }
  };

  const isEmpComplete = (emp: any) => phleboComplete(emp);

  const pendingList = employees.filter((e) => !isEmpComplete(e));
  const completedList = employees.filter((e) => isEmpComplete(e));
  const activeQueue = queueTab === "pending" ? pendingList : completedList;

  const filtered = activeQueue.filter(
    (e) =>
      e.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.empCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.uhid.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.agencyName && e.agencyName.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const isArrived = selectedEmp?.arrivalStatus === "ARRIVED";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-3 sm:p-6 space-y-5">
      <input ref={photoInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoCaptured} />

      {isLiveScanning && (
        <div className="fixed inset-0 z-50 bg-black flex flex-col justify-between p-4 sm:p-6">
          <div className="flex items-center justify-between text-white z-20">
            <div className="flex items-center space-x-2">
              <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-ping" />
              <span className="font-bold text-sm uppercase tracking-wider text-emerald-400">Ultra-Fast Barcode Scanner</span>
            </div>
            <div className="flex items-center space-x-2">
              {hasTorch && (
                <button type="button" onClick={toggleTorch} className={`p-2.5 rounded-full border ${torchOn ? "bg-amber-400 text-amber-950" : "bg-white/10 text-white"}`}>
                  <Zap className="w-5 h-5" />
                </button>
              )}
              <button type="button" onClick={() => setIsLiveScanning(false)} className="p-2.5 rounded-full bg-white/10 text-white border border-white/20">
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="relative w-full max-w-sm mx-auto aspect-[4/3] rounded-3xl overflow-hidden border-2 border-emerald-500 shadow-2xl bg-slate-950 flex items-center justify-center">
            <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            {cameraLoading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/70 text-white space-y-2 z-10">
                <div className="w-8 h-8 border-4 border-emerald-400 border-t-transparent rounded-full animate-spin" />
                <span className="text-xs font-bold">Connecting Camera...</span>
              </div>
            )}
            <div className="absolute inset-0 pointer-events-none p-6 flex flex-col justify-between z-10">
              <div className="flex justify-between">
                <div className="w-8 h-8 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg" />
                <div className="w-8 h-8 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg" />
              </div>
              <div className="w-full h-0.5 bg-red-500 shadow-[0_0_12px_#ef4444] animate-pulse" />
              <div className="flex justify-between">
                <div className="w-8 h-8 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg" />
                <div className="w-8 h-8 border-b-4 border-r-4 border-emerald-400 rounded-br-lg" />
              </div>
            </div>
          </div>

          {isContinuous ? (
            <div className="w-full max-w-sm mx-auto space-y-2 pb-1">
              {scanLog[0] && (
                <div
                  className={`rounded-2xl px-4 py-3 text-sm font-black ${
                    scanLog[0].status === "ok" ? "bg-emerald-500 text-white" : scanLog[0].status === "warn" ? "bg-amber-400 text-amber-950" : "bg-rose-600 text-white"
                  }`}
                >
                  <div className="font-mono text-[11px] opacity-80">{scanLog[0].code}</div>
                  <div>{scanLog[0].text}</div>
                </div>
              )}
              <div className="max-h-28 overflow-y-auto space-y-1">
                {scanLog.slice(1, 6).map((l) => (
                  <div key={l.at} className="flex items-center gap-2 text-[11px] text-white/80">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${l.status === "ok" ? "bg-emerald-400" : l.status === "warn" ? "bg-amber-300" : "bg-rose-500"}`} />
                    <span className="font-mono">{l.code}</span>
                    <span className="truncate">{l.text}</span>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="text-white text-xs font-bold">
                  {mode === "VERIFY_URINE"
                    ? `${scanLog.filter((l) => l.status === "ok").length} verified this session`
                    : `${handoverScannedEmps.length} in this batch`}
                  <div className="text-white/60 font-normal">Keep scanning – the camera stays on</div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsLiveScanning(false)}
                  className="px-6 py-3 rounded-xl bg-white text-[#002642] text-sm font-black"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <div className="text-center text-white/80 text-xs pb-2">Point camera at vial or zip-bag barcode</div>
          )}
        </div>
      )}

      <div className="max-w-6xl mx-auto space-y-5">
        <BackButton fallbackHref="/admin" label="Back to Dashboard" />
        {selectedCampId && <CampServerNotice campId={selectedCampId} />}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <div className="flex items-center space-x-2 text-rose-600 font-bold text-xs uppercase tracking-wider">
              <Barcode className="w-4 h-4" />
              <span>Phlebotomy & Lab Handover Station</span>
            </div>
            <h1 className="text-lg sm:text-2xl font-black text-[#002642] tracking-tight mt-0.5">
              Barcode Scanner, Sample Lock & Rider Handover
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StationAttendanceBar campId={selectedCampId} stationName="PHLEBOTOMY" />
            <select
              value={selectedCampId}
              onChange={(e) => setSelectedCampId(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-[#002642]"
            >
              {camps.map((c) => (
                <option key={c.id} value={c.id}>[{c.clientName}] {c.name}</option>
              ))}
            </select>

            <button
              onClick={() => handleExportExcel(false)}
              disabled={isExporting}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs flex items-center space-x-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>All Roster Excel</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 bg-slate-200/70 p-1 rounded-xl w-fit text-xs font-bold">
          <button onClick={() => { setMode("COLLECTION"); setErrorBanner(""); setSuccessBanner(""); }} className={`px-4 py-1.5 rounded-lg ${mode === "COLLECTION" ? "bg-white text-[#002642] shadow-xs" : "text-slate-600"}`}>
            1. Sample Collection
          </button>
          <button onClick={() => { setMode("VERIFY_URINE"); setErrorBanner(""); setSuccessBanner(""); }} className={`px-4 py-1.5 rounded-lg flex items-center space-x-1 ${mode === "VERIFY_URINE" ? "bg-white text-amber-700 shadow-xs" : "text-slate-600"}`}>
            <FlaskConical className="w-3.5 h-3.5" />
            <span>{dropSamples.length ? "2. Scan-to-Verify Samples" : "2. Scan-to-Verify Urine"}</span>
          </button>
          <button onClick={() => { setMode("HANDOVER"); setErrorBanner(""); setSuccessBanner(""); }} className={`px-4 py-1.5 rounded-lg flex items-center space-x-1 ${mode === "HANDOVER" ? "bg-white text-indigo-700 shadow-xs" : "text-slate-600"}`}>
            <Truck className="w-3.5 h-3.5" />
            <span>3. Lab Handover (Rider)</span>
          </button>
        </div>

        {errorBanner && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center space-x-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorBanner}</span>
          </div>
        )}

        {confirmShow && (
          <div onClick={() => setConfirmShow(null)} className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/40">
            <div className={`w-full max-w-md rounded-2xl p-6 text-center shadow-2xl ${confirmShow.kind === "locked" ? "bg-emerald-600 text-white" : "bg-amber-100 border-4 border-amber-500 text-amber-900"}`}>
              {confirmShow.kind === "locked" ? (
                <>
                  <div className="text-4xl font-black">LOCKED ✓</div>
                  <div className="mt-2 text-lg font-black">{confirmShow.name}</div>
                  <div className="mt-1 text-2xl font-mono font-black tracking-wider">{confirmShow.kit}</div>
                  <div className="mt-2 text-sm font-semibold">Saved in the system.</div>
                </>
              ) : (
                <>
                  <div className="text-3xl font-black">NOT LOCKED – no internet</div>
                  <div className="mt-2 text-lg font-black">{confirmShow.name}</div>
                  <div className="mt-1 text-2xl font-mono font-black tracking-wider">{confirmShow.kit}</div>
                  <div className="mt-2 text-sm font-bold">Kept on this phone – it locks by itself when the internet returns. Keep this kit aside with the person&apos;s slip.</div>
                </>
              )}
              <div className="mt-4 text-xs opacity-80">Tap to close</div>
            </div>
          </div>
        )}
        {phleboQueue.some((q) => q.state === "failed") && (
          <div className="p-3.5 bg-rose-600 text-white rounded-xl text-sm space-y-2 font-bold animate-pulse">
            <div className="flex items-center gap-2"><AlertTriangle className="w-5 h-5 shrink-0" /> SAMPLE NOT SAVED – the system refused it. Check the kit and the person NOW (before the batch goes to the lab).</div>
            {phleboQueue.filter((q) => q.state === "failed").map((q) => (
              <div key={q.id} className="bg-white/15 rounded-lg p-2 text-xs flex items-start gap-2">
                <span className="flex-1">{q.label} · kit {String((q.args?.[0] as { scannedBarcode?: string })?.scannedBarcode ?? "")} → {q.error}</span>
                <button type="button" onClick={() => dismissItem(q.id)} className="px-2 py-1 bg-white text-rose-700 rounded-md shrink-0">Fixed – remove</button>
              </div>
            ))}
          </div>
        )}
        {phleboQueue.some((q) => q.state === "waiting") && (
          <div className="p-3 bg-amber-100 border-2 border-amber-400 text-amber-900 rounded-xl text-xs font-bold space-y-1">
            <div className="flex items-start justify-between gap-2">
              <span>⏳ {phleboQueue.filter((q) => q.state === "waiting").length} sample(s) NOT LOCKED YET – kept on this phone, sent by itself when the network returns. Keep these kits aside with their slips:</span>
              <button type="button" onClick={() => flushQueue()} className="px-2 py-1 rounded-md bg-amber-600 text-white shrink-0">Send now</button>
            </div>
            <div className="font-semibold">{phleboQueue.filter((q) => q.state === "waiting").map((q) => `${q.label.replace(/^Sample collection – /, "")} (kit ${String((q.args?.[0] as { scannedBarcode?: string })?.scannedBarcode ?? "")})`).join(" · ")}</div>
          </div>
        )}

        {/* MODE 1: COLLECTION */}
        {mode === "COLLECTION" && (
<AddedDeskTabs parent="PHLEBOTOMY" campId={selectedCampId} mainLabel="Sample collection">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Queue (phone: shown until a patient is opened) */}
            <div className={`bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 ${selectedEmp ? "hidden lg:block" : ""}`}>
              <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
                <button onClick={() => setQueueTab("pending")} className={`flex-1 py-1.5 rounded-lg ${queueTab === "pending" ? "bg-white text-[#002642] shadow-xs" : "text-slate-500"}`}>
                  Waiting ({counts.waiting})
                </button>
                <button onClick={() => setQueueTab("completed")} className={`flex-1 py-1.5 rounded-lg ${queueTab === "completed" ? "bg-white text-emerald-700 shadow-xs" : "text-slate-500"}`}>
                  Secured ({counts.done})
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input type="text" placeholder="Search patient, code, or agency..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-xl text-xs outline-none" />
              </div>

              <div className="space-y-2 lg:max-h-[500px] lg:overflow-y-auto pr-1">
                {filtered.map((emp) => (
                  <div key={emp.id} onClick={() => handleSelectEmp(emp)} className={`p-3.5 lg:p-3 rounded-xl border text-sm lg:text-xs cursor-pointer transition space-y-1 ${selectedEmp?.id === emp.id ? "border-rose-500 bg-rose-50/50" : "border-slate-200 bg-white"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-[#002642] truncate">{emp.fullName}</div>
                      {phleboQueue.some((q) => (q.args?.[0] as { employeeId?: string })?.employeeId === emp.id) ? (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-bold">On phone – not locked</span>
                      ) : emp.arrivalStatus === "ARRIVED" && <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-bold">Arrived</span>}
                    </div>
                    <div className="text-[11px] font-mono text-teal-700">{emp.uhid}</div>
                    <div className="text-[10px] font-bold text-indigo-700 flex items-center space-x-1">
                      <Building2 className="w-3 h-3" />
                      <span>{emp.agencyName || "Direct Payroll"}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className={`lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs ${selectedEmp ? "" : "hidden lg:block"}`}>
              {selectedEmp ? (
                <form onSubmit={handleSubmitCollection} className="space-y-5 pb-24 lg:pb-0">
                  <button type="button" onClick={() => setSelectedEmp(null)} className="lg:hidden -mt-1 text-sm font-bold text-rose-700">
                    ← Back to list
                  </button>
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <div className="font-black text-[#002642] text-sm">{selectedEmp.fullName}</div>
                      <div className="text-slate-500 font-mono">UHID: {selectedEmp.uhid} | Code: {selectedEmp.empCode}</div>
                      <div className="text-indigo-700 font-bold mt-0.5">Agency: {selectedEmp.agencyName || "Direct Payroll"}</div>
                      <PersonStrip p={selectedEmp} className="mt-1.5" />
                    </div>
                    <button type="button" onClick={handleToggleArrived} className={`px-3.5 py-1.5 text-white text-xs font-bold rounded-lg shadow-xs ${isArrived ? "bg-blue-600" : "bg-[#002642]"}`}>
                      {isArrived ? "Arrived" : "Mark As Arrived"}
                    </button>
                  </div>

                  {!isArrived && selectedEmp.arrivalStatus === "PENDING" && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900 flex items-center space-x-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Mandatory: Click &quot;Mark As Arrived&quot; above before saving samples.</span>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center space-x-1.5">
                        <Barcode className="w-4 h-4 text-rose-600" />
                        <span>Pre-Applied Kit Barcode *</span>
                      </label>
                      {!selectedEmp.barcodeLocked && (
                        <div className="flex items-center space-x-2">
                          <button type="button" onClick={() => setIsLiveScanning(true)} className="px-3.5 py-1.5 bg-rose-600 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5">
                            <Smartphone className="w-3.5 h-3.5" />
                            <span>Open Live Scanner</span>
                          </button>
                          <button type="button" onClick={() => photoInputRef.current?.click()} className="px-3 py-1.5 bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold flex items-center space-x-1.5">
                            <Camera className="w-3.5 h-3.5" />
                            <span>Snap Photo</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {selectedEmp.barcodeLocked && (
                      <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs">
                        <span className="flex items-center space-x-1.5 font-bold text-amber-900">
                          <Lock className="w-3.5 h-3.5 text-amber-600" />
                          <span>Barcode Locked to {selectedEmp.labKitBarcode}</span>
                        </span>
                        <button type="button" onClick={handleRequestBarcodeUnlock} className="px-2.5 py-1 bg-amber-600 text-white rounded-lg font-bold text-[11px]">
                          Request Coordinator Unlock
                        </button>
                      </div>
                    )}

                    <input
                      ref={barcodeRef}
                      type="text"
                      required
                      readOnly={selectedEmp.barcodeLocked}
                      placeholder="Scan or type barcode..."
                      value={barcodeInput}
                      onKeyDown={(e) => {
                        // a handheld scanner sends Enter after the code: never submit before the samples are ticked
                        if (e.key === "Enter") e.preventDefault();
                      }}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setBarcodeInput(val);
                        setBadScan(null);
                        if (val.length >= 4) validateBarcodeInstant(val);
                      }}
                      className={`w-full px-4 py-2.5 border-2 rounded-xl text-sm font-mono font-black uppercase read-only:bg-slate-100 read-only:border-slate-300 ${badScan ? "border-orange-500 bg-orange-100 text-orange-800" : "border-rose-500 text-[#002642]"}`}
                    />
                    {badScan ? <div className="mt-1 rounded-lg bg-orange-500 text-white text-sm font-black px-3 py-2">⚠ Wrong barcode “{badScan}” – SCAN AGAIN (the kit sticker, exact length)</div> : null}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label onClick={() => setBloodCollected(!bloodCollected)} className={`cursor-pointer border-2 rounded-xl p-4 flex items-center space-x-3 ${bloodCollected ? "border-rose-600 bg-rose-50/70" : "border-slate-200"}`}>
                      <input type="checkbox" checked={bloodCollected} onChange={() => {}} className="w-5 h-5" />
                      <div>
                        <div className="font-black text-sm">Blood Sample Collected</div>
                        <div className="text-[10px] text-slate-500">EDTA / Plain / Fluoride tubes</div>
                      </div>
                    </label>
                    <label onClick={() => setUrineCollected(!urineCollected)} className={`cursor-pointer border-2 rounded-xl p-4 flex items-center space-x-3 ${urineCollected ? "border-amber-600 bg-amber-50/70" : "border-slate-200"}`}>
                      <input type="checkbox" checked={urineCollected} onChange={() => {}} className="w-5 h-5" />
                      <div>
                        <div className="font-black text-sm">Urine Sample Collected</div>
                        <div className="text-[10px] text-slate-500">Leave unchecked if pending</div>
                      </div>
                    </label>
                    {(selectedEmp.neededSamples ?? []).map((k: string) => (
                      <label
                        key={k}
                        onClick={() => setExtraChecked((x) => ({ ...x, [k]: !x[k] }))}
                        className={`cursor-pointer border-2 rounded-xl p-4 flex items-center space-x-3 ${extraChecked[k] ? "border-teal-600 bg-teal-50/70" : "border-slate-200"}`}
                      >
                        <input type="checkbox" checked={Boolean(extraChecked[k])} onChange={() => {}} className="w-5 h-5" />
                        <div>
                          <div className="font-black text-sm">{sampleName(k)} Sample Collected</div>
                          <div className="text-[10px] text-slate-500">
                            {sampleDefs.find((d) => d.key === k)?.mode === "DROP_SCAN" ? "Leave unchecked if it will be dropped later" : "Needed for this package"}
                          </div>
                        </div>
                      </label>
                    ))}
                    {selectedEmp.specialContainerRequired && (
                      <label onClick={() => setSpecialCollected(!specialCollected)} className={`sm:col-span-2 cursor-pointer border-2 rounded-xl p-4 flex items-center space-x-3 ${specialCollected ? "border-purple-600 bg-purple-50/70" : "border-slate-200"}`}>
                        <input type="checkbox" checked={specialCollected} onChange={() => {}} className="w-5 h-5" />
                        <div>
                          <div className="font-black text-sm">Special Container: {selectedEmp.specialContainerName || "Heavy Metal Tube"}</div>
                        </div>
                      </label>
                    )}
                  </div>

                  {/* Phone: fixed thumb bar; laptop: normal button row */}
                  <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 p-3 lg:static lg:z-auto lg:bg-transparent lg:border-0 lg:p-0 flex justify-end">
                    <button type="submit" disabled={isSubmitting} className="disabled:opacity-50 w-full lg:w-auto px-6 py-3.5 lg:py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-base lg:text-xs font-bold shadow-md">
                      {isSubmitting ? "Securing..." : "Confirm Collection & Lock Barcode"}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="text-center py-20 text-slate-400 text-xs">Select a patient from the queue.</div>
              )}
            </div>
          </div>
</AddedDeskTabs>
        )}

        {/* MODE 2: SCAN-TO-VERIFY URINE */}
        {mode === "VERIFY_URINE" && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4 max-w-2xl">
            <h2 className="text-base sm:text-lg font-black text-[#002642]">
              Scan-to-Verify Dropped {verifySample === "urine" ? "Urine" : sampleName(verifySample)} (Selected Camp Only)
            </h2>
            {dropSamples.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {[{ key: "urine", name: "Urine" }, ...dropSamples].map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => {
                      setVerifySample(d.key);
                      setScanLog([]);
                      setVerifiedUrineEmp(null);
                    }}
                    className={`px-4 py-2.5 sm:py-1.5 rounded-xl border text-sm sm:text-xs font-bold ${verifySample === d.key ? "bg-amber-600 text-white border-amber-600" : "bg-white text-slate-700 border-slate-300"}`}
                  >
                    {d.name}
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs text-slate-500">
              Open the camera once and scan container after container, or use a handheld scanner – the box below stays ready.
            </p>
            <button
              type="button"
              onClick={() => setIsLiveScanning(true)}
              className="w-full sm:w-auto px-5 py-3.5 bg-rose-600 text-white rounded-xl text-sm font-black flex items-center justify-center space-x-2"
            >
              <Smartphone className="w-5 h-5" />
              <span>Start continuous scanning</span>
            </button>
            <div className="flex flex-wrap gap-2">
              <input
                ref={quickScanRef}
                type="text"
                placeholder="Handheld scanner / type barcode + Enter"
                value={quickScanInput}
                onChange={(e) => setQuickScanInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleManualScan(e.currentTarget.value);
                  }
                }}
                className="flex-1 min-w-[200px] px-3 py-2.5 border-2 border-amber-500 rounded-xl text-sm font-mono font-bold uppercase"
              />
              <button type="button" onClick={() => handleManualScan(quickScanInput)} className="px-4 py-2.5 bg-amber-600 text-white rounded-xl text-xs font-bold">
                Verify & Mark {verifySample === "urine" ? "Urine" : sampleName(verifySample)}
              </button>
            </div>
            {verifiedUrineEmp && (
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs">
                <div className="font-black text-sm">{verifiedUrineEmp.fullName} ({verifiedUrineEmp.uhid})</div>
                <div>
                  Agency: {verifiedUrineEmp.agencyName} • Blood: {verifiedUrineEmp.bloodCollected ? "DONE" : "PENDING"} • Urine: {verifiedUrineEmp.urineCollected ? "DONE" : "PENDING"}
                  {(verifiedUrineEmp.neededSamples ?? []).map((k: string) => ` • ${sampleName(k)}: ${verifiedUrineEmp.extraSamples?.[k] ? "DONE" : "PENDING"}`).join("")}
                </div>
              </div>
            )}
            {scanLog.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-600">
                  This session: {scanLog.filter((l) => l.status === "ok").length} verified
                  {scanLog.some((l) => l.status === "error") && ` · ${scanLog.filter((l) => l.status === "error").length} problem(s)`}
                </div>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-64 overflow-y-auto">
                  {scanLog.map((l) => (
                    <div key={l.at} className="px-3 py-2 flex items-center gap-2 text-xs">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${l.status === "ok" ? "bg-emerald-500" : l.status === "warn" ? "bg-amber-400" : "bg-rose-600"}`} />
                      <span className="font-mono text-slate-500">{l.code}</span>
                      <span className={`truncate ${l.status === "error" ? "text-rose-700 font-bold" : "text-slate-700"}`}>{l.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* MODE 3: LAB HANDOVER (MULTI-BATCH + CARRIED SAMPLES EXCEL) */}
        {mode === "HANDOVER" && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-black text-[#002642]">Bulk Lab Handover (Multi-Batch + Dual Ack)</h2>
                <p className="text-xs text-slate-500">Each confirmed batch gets its own Excel with only the people in that batch.</p>
              </div>
              <button
                type="button"
                onClick={downloadNotHandedOver}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Collected, not yet handed over (Excel)</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-bold text-slate-600 mb-1">Phlebotomist Name *</label>
                <input type="text" value={phleboName} onChange={(e) => setPhleboName(e.target.value)} placeholder="e.g. Rahul Parmar" className="w-full px-3 py-2 border rounded-xl" />
                <label className="flex items-center space-x-2 mt-2 font-bold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={phleboAck} onChange={(e) => setPhleboAck(e.target.checked)} />
                  <span>Phlebotomist Acknowledges Samples Handed Over</span>
                </label>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">Lab Rider Name *</label>
                <input type="text" value={riderName} onChange={(e) => setRiderName(e.target.value)} placeholder="e.g. Mahesh Solanki" className="w-full px-3 py-2 border rounded-xl" />
                <label className="flex items-center space-x-2 mt-2 font-bold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={riderAck} onChange={(e) => setRiderAck(e.target.checked)} />
                  <span>Rider Acknowledges Physical Receipt</span>
                </label>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsLiveScanning(true)}
              className="w-full sm:w-auto px-5 py-3.5 bg-rose-600 text-white rounded-xl text-sm font-black flex items-center justify-center space-x-2"
            >
              <Smartphone className="w-5 h-5" />
              <span>Start continuous scanning</span>
            </button>
            <div className="flex flex-wrap gap-2">
              <input
                ref={quickScanRef}
                type="text"
                placeholder="Handheld scanner / type barcode + Enter"
                value={quickScanInput}
                onChange={(e) => setQuickScanInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleManualScan(e.currentTarget.value);
                  }
                }}
                className="flex-1 min-w-[200px] px-3 py-2.5 border-2 border-indigo-500 rounded-xl text-sm font-mono font-bold uppercase"
              />
              <button type="button" onClick={() => handleManualScan(quickScanInput)} className="px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-bold">
                Add to Handover
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {handoverScannedEmps.map((emp) => (
                <div key={emp.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-[#002642]">{emp.fullName}</span>{" "}
                    <span className="font-mono text-slate-500">({emp.labKitBarcode})</span>
                    {emp.handoverVerified && (
                      <span className="ml-2 px-2 py-0.5 bg-amber-100 text-amber-800 rounded text-[10px] font-bold">
                        FLAG: Prev Batch #{emp.handoverBatchNumber}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-1.5 font-mono text-[10px] font-bold">
                    <span className={`px-2 py-0.5 rounded ${emp.bloodCollected ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-700"}`}>
                      Blood: {emp.bloodCollected ? "OK" : "MISSING"}
                    </span>
                    <span className={`px-2 py-0.5 rounded ${emp.urineCollected ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                      Urine: {emp.urineCollected ? "OK" : "MISSING"}
                    </span>
                    {(emp.neededSamples ?? []).map((k: string) => (
                      <span key={k} className={`px-2 py-0.5 rounded ${emp.extraSamples?.[k] ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                        {sampleName(k)}: {emp.extraSamples?.[k] ? "OK" : "MISSING"}
                      </span>
                    ))}
                    {emp.specialContainerRequired && (
                      <span className={`px-2 py-0.5 rounded ${emp.specialContainerCollected ? "bg-purple-100 text-purple-800" : "bg-rose-100 text-rose-700"}`}>
                        {emp.specialContainerName || "Special"}: {emp.specialContainerCollected ? "OK" : "MISSING"}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleConfirmHandover}
                disabled={handoverScannedEmps.length === 0}
                className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md disabled:opacity-40"
              >
                Confirm Handover Batch ({handoverScannedEmps.length} Samples)
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2 bg-slate-50 text-xs font-black text-[#002642] flex items-center justify-between">
                <span>Batches ({batches.length})</span>
                <button type="button" onClick={loadBatches} className="text-[11px] font-bold text-indigo-700">Refresh</button>
              </div>
              {batches.length === 0 ? (
                <div className="px-4 py-3 text-xs text-slate-500">No batch handed over yet.</div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                  {batches.map((b) => (
                    <div key={b.batchNumber} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-slate-700">
                        <span className="font-black text-[#002642]">Batch #{b.batchNumber}</span> · {b.count} people · {b.handedOverAt} · Rider {b.riderName}
                        {b.handoverType === "RIDER_TO_LAB" ? " · to Laboratory" : ""}
                      </div>
                      <button
                        type="button"
                        onClick={() => downloadBatch(b.batchNumber)}
                        className="px-3 py-1.5 border border-indigo-300 text-indigo-700 rounded-lg font-bold flex items-center gap-1"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" /> Download
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}