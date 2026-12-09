// src/app/diagnostics/page.tsx
"use client";

import { PersonStrip } from "@/components/shared/PersonStrip";
import { CampServerNotice } from "@/components/shared/CampServerNotice";
import { IdentityCheckBanner } from "@/components/shared/IdentityCheckBanner";
import { checkPdfIdentityMatch, readLabReportText } from "@/lib/lab-reader";
import { runOrQueue } from "@/lib/save-queue";
import { AddedDeskTabs } from "@/components/desk/AddedDeskTabs";
import { recheckArrival, DONE_LOCKED_MSG } from "@/lib/desk-recheck";
import React, { useState, useEffect, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { getCampsList } from "@/actions/camp-actions";
import {
  getDiagnosticTechnicianScope,
  getStationQueue,
  lookupEmployeeByBarcode,
  markDiagnosticArrived,
  saveDiagnosticResult,
  getPendingReports,
  getStationRecord,
  attachDiagnosticReport,
  replaceDiagnosticFile,
} from "@/actions/diagnostic-actions";
import { TemplateNote, templateInputClass, useNormalTemplates, useTemplateTracker } from "@/components/shared/useNormalTemplates";
import type { TemplateDesk } from "@/lib/templates";
import { fileUrl, uploadClinicalFile, type UploadedFile } from "@/lib/upload-client";
import { requestCorrectionUnlock } from "@/actions/clinical-actions";
import {
  Stethoscope,
  Barcode,
  Activity,
  FileText,
  Heart,
  Headphones,
  Camera,
  Upload,
  Check,
  X,
  Building2,
  CheckCircle2,
  Clock,
  Lock,
} from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";

import { useLiveRefresh } from "@/lib/use-live-refresh";
import { notify } from "@/lib/notify";
type StationKey = "SPIROMETRY_PFT" | "AUDIOMETRY" | "ECG" | "CHEST_XRAY";

const VALID_STATIONS: StationKey[] = ["SPIROMETRY_PFT", "AUDIOMETRY", "ECG", "CHEST_XRAY"];

function DiagnosticsContent() {
  const searchParams = useSearchParams();
  const urlStation = searchParams.get("station") as StationKey | null;

  const [camps, setCamps] = useState<any[]>([]);
  const [selectedCampId, setSelectedCampId] = useState("");
  const [activeStation, setActiveStation] = useState<StationKey>(
    urlStation && VALID_STATIONS.includes(urlStation) ? urlStation : "SPIROMETRY_PFT"
  );
  // A technician's own desk(s); null = every diagnostic desk (Super Admin, coordinator, unassigned).
  const [allowedStations, setAllowedStations] = useState<StationKey[] | null>(null);
  const allowedStation = allowedStations?.[0] ?? null;
  const [queueSearch, setQueueSearch] = useState("");
  const [queue, setQueue] = useState<any[]>([]);
  const [selectedEmp, setSelectedEmp] = useState<any | null>(null);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [successBanner, setSuccessBanner] = useState("");
  // Success messages show as the card at the top (no green box lower down the page). Scans keep the
  // screen where it is; saves go back to the top for the next person.
  useEffect(() => {
    if (successBanner) notify(successBanner, { scrollTop: !/scann|received|added .* to handover|already/i.test(successBanner) });
  }, [successBanner]);
  // Phase 3C: findings pre-filled from the desk's normal template; yellow until checked.
  const templates = useNormalTemplates();
  const tpl = useTemplateTracker();
  const prefillFindings = () => {
    const text = templates[activeStation as TemplateDesk]?.findingsSummary || "";
    setFindingsSummary(text);
    tpl.mark(text ? ["findingsSummary"] : []);
  };

  // Media Capture / Upload State
  // Phase 3A: files go to file storage (via /api/files), not into the database as text.
  const [attached, setAttached] = useState<UploadedFile[]>([]);
  // Wrong-person report check of the uploaded file(s) (owner 30-11-2026).
  const [idCheck, setIdCheck] = useState({ checking: false, mismatch: false, note: "" });
  const [idConfirmed, setIdConfirmed] = useState(false);
  const idForRef = useRef("");
  const resetIdCheck = () => {
    idForRef.current = "";
    setIdCheck({ checking: false, mismatch: false, note: "" });
    setIdConfirmed(false);
  };
  const [uploading, setUploading] = useState(false);
  const [queueTab, setQueueTab] = useState<"queue" | "pending">("queue");
  const [pendingList, setPendingList] = useState<any[]>([]);
  const [stationRecord, setStationRecord] = useState<any | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [findingsSummary, setFindingsSummary] = useState("");
  // Peak Flow (PFR, L/min) — only for patients whose package includes it (PFT desk).
  const [pfr, setPfr] = useState("");
  const [isAbnormal, setIsAbnormal] = useState(false);
  const [capturedAfterCamp, setCapturedAfterCamp] = useState(false);
  const [isArrived, setIsArrived] = useState(false);

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (urlStation && VALID_STATIONS.includes(urlStation) && (!allowedStations || allowedStations.includes(urlStation))) {
      setActiveStation(urlStation);
    }
  }, [urlStation, allowedStations]);

  useEffect(() => {
    async function load() {
      const [campData, scope] = await Promise.all([
        getCampsList(),
        getDiagnosticTechnicianScope(),
      ]);
      setCamps(campData);
      if (campData.length > 0 && !selectedCampId) {
        setSelectedCampId(campData[0].id);
      }
      const mine = (scope.desks || []).filter((d): d is StationKey => VALID_STATIONS.includes(d as StationKey));
      // technicians, and other staff given a diagnostic desk by the Coordinator (0027), see only their desks
      if (!["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"].includes(scope.role) && mine.length) {
        setAllowedStations(mine);
        setActiveStation((cur) => (mine.includes(cur) ? cur : mine[0]));
      }
    }
    load();
  }, []);

  const loadQueue = async (o?: { silent?: boolean }) => {
    try {
    if (!selectedCampId) return;
    const [q, pending] = await Promise.all([
      getStationQueue(selectedCampId, activeStation),
      getPendingReports(selectedCampId, activeStation),
    ]);
    setQueue(q);
    setPendingList(pending);
    if (selectedEmp && !o?.silent) {
      const updated = q.find(
        (item) => item.employeeId === (selectedEmp.employeeId || selectedEmp.id)
      );
      if (updated) handleSelectEmployee(updated);
    }
    } catch {
      // No network: keep showing the current list (saves are kept and sent later).
      return undefined;
    }
  };

  useEffect(() => {
    loadQueue();
    barcodeInputRef.current?.focus();
  }, [selectedCampId, activeStation]);

  // Phase 1: no pre-written "normal" findings. The technician records the actual result.
  useEffect(() => {
    setFindingsSummary("");
    setAttached([]);
    resetIdCheck();
    setStationRecord(null);
  }, [activeStation]);

  // Live queue (silent: never resets the report being entered).
  useLiveRefresh(loadQueue, { enabled: Boolean(selectedCampId), paused: isSaving });

  const handleSelectEmployee = async (emp: any) => {
    setSelectedEmp(emp);
    setFindingsSummary("");
    setPfr("");
    tpl.mark([]);
    if (emp.checklistStatus !== "COMPLETED" && !emp.isLocked) prefillFindings();
    setIsAbnormal(false);
    setAttached([]);
    resetIdCheck();
    setStationRecord(null);
    const arrived = emp.arrivalStatus === "ARRIVED" || emp.checklistStatus === "COMPLETED";
    setIsArrived(arrived);
    if (emp.checklistStatus === "COMPLETED") {
      const rec = await getStationRecord(emp.employeeId || emp.id, selectedCampId, activeStation);
      setStationRecord(rec);
      // Report attached later: its findings box is pre-filled too.
      if (rec?.record?.reportStatus === "REPORT_PENDING" && !rec.finalReviewLocked) prefillFindings();
    }
  };

  // Uploads each file straight to file storage; the result only keeps the file ids.
  const uploadFiles = async (blobs: { blob: Blob; name: string }[]): Promise<UploadedFile[]> => {
    if (!selectedEmp) return [];
    setUploading(true);
    const done: UploadedFile[] = [];
    try {
      for (const b of blobs) {
        done.push(
          await uploadClinicalFile(b.blob, {
            kind: "DIAGNOSTIC_REPORT",
            station: activeStation,
            campId: selectedCampId,
            employeeId: selectedEmp.employeeId || selectedEmp.id,
            name: b.name,
          })
        );
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
    return done;
  };

  const handleToggleArrivedClick = async () => {
    if (!selectedEmp) return;
    const want = isArrived ? "PENDING" : "ARRIVED";
    const res = await runOrQueue<any>("markDiagnosticArrived", [selectedEmp.id || selectedEmp.employeeId, selectedCampId, activeStation, want], `Mark as arrived – ${selectedEmp.fullName}`, { arrivalStatus: want });
    if (res.success) {
      const nowArrived = res.arrivalStatus === "ARRIVED";
      setIsArrived(nowArrived);
      setSuccessBanner(
        nowArrived
          ? `${selectedEmp.fullName} marked as ARRIVED! Uploader unlocked.`
          : `${selectedEmp.fullName} reverted to Pending.`
      );
      loadQueue();
    } else {
      // Show why it was refused (previously failures were silently ignored).
      alert(res.error || "Could not update arrival status.");
    }
  };

  const handleRequestUnlock = async () => {
    if (!selectedEmp) return;
    const reason = prompt(`Why does ${selectedEmp.fullName}'s ${activeStation} entry need correction?`);
    if (!reason?.trim()) return;
    const res = await requestCorrectionUnlock({
      campId: selectedCampId,
      employeeId: selectedEmp.id || selectedEmp.employeeId,
      station: activeStation,
      reason,
    });
    if (res.success) {
      setSuccessBanner("Unlock request sent to Camp Coordinator Desk.");
    }
  };

  const handleBarcodeScan = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && barcodeInput.trim()) {
      e.preventDefault();
      const emp = await lookupEmployeeByBarcode(selectedCampId, barcodeInput.trim());
      if (emp) {
        handleSelectEmployee(emp);
        setBarcodeInput("");
        setSuccessBanner(`Scanned & Loaded: ${emp.fullName} (${emp.uhid})`);
      } else {
        alert("Employee not found for barcode: " + barcodeInput);
      }
    }
  };

  const startCamera = async () => {
    try {
      setCameraActive(true);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: "environment" },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      alert("Unable to open device camera. You can browse and upload a file directly.");
      setCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, 640, 480);
      stopCamera();
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const up = await uploadFiles([{ blob, name: `${activeStation.toLowerCase()}-photo-${Date.now()}.jpg` }]);
        setAttached((a) => [...a, ...up]);
      }, "image/jpeg", 0.85);
    }
  };

  // Reads the name on each uploaded report and compares it with the open patient.
  const checkIdentity = async (files: File[]) => {
    if (!selectedEmp || !files.length) return;
    const empId = selectedEmp.employeeId || selectedEmp.id;
    idForRef.current = empId;
    setIdConfirmed(false);
    setIdCheck({ checking: true, mismatch: false, note: "" });
    const notes: string[] = [];
    for (const f of files) {
      try {
        const { text } = await readLabReportText(f, () => {});
        if (text.replace(/---\s*Page\s*\d+\s*---/g, "").replace(/\s/g, "").length < 20) {
          notes.push(`${f.name}: no name could be read on this file. Check it is ${selectedEmp.fullName}'s report.`);
          continue;
        }
        const r = checkPdfIdentityMatch(text, { fullName: selectedEmp.fullName, uhid: selectedEmp.uhid, labKitBarcode: selectedEmp.labKitBarcode });
        if (r.mismatch) notes.push(`${f.name}: ${r.note}`);
      } catch {
        notes.push(`${f.name}: could not be read. Check it is ${selectedEmp.fullName}'s report.`);
      }
    }
    if (idForRef.current !== empId) return; // another patient was opened meanwhile
    setIdCheck({ checking: false, mismatch: notes.length > 0, note: notes.join(" ") });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!picked.length) return;
    const up = await uploadFiles(picked.map((f) => ({ blob: f, name: f.name })));
    setAttached((a) => [...a, ...up]);
    if (up.length) checkIdentity(picked);
  };

  // Blocks a save while the name is being checked, or on a mismatch that is not ticked.
  const identityBlocks = () => {
    if (idCheck.checking) {
      alert("Still checking the name on the report. Please wait a moment.");
      return true;
    }
    if (idCheck.mismatch && !idConfirmed) {
      alert(`MISMATCH: the report does not match ${selectedEmp?.fullName}. Check it and tick "I checked, it's correct", or remove it and upload the right report.`);
      return true;
    }
    return false;
  };
  const identityFields = () =>
    idCheck.mismatch ? { identityMismatch: true, identityMismatchNote: idCheck.note, identityConfirmed: idConfirmed } : {};

  // Attach report + findings to a test that was marked "done, report later".
  const handleAttachReport = async () => {
    if (!stationRecord?.record) return;
    if (!attached.length) return alert("Attach at least one report file or photo.");
    if (!findingsSummary.trim()) return alert("Enter the findings for this report.");
    if (identityBlocks()) return;
    setIsSaving(true);
    const res = await attachDiagnosticReport({
      recordId: stationRecord.record.id,
      fileIds: attached.map((f) => f.id),
      findingsSummary,
      isAbnormal,
      templateFields: tpl.templated,
      ...identityFields(),
    });
    setIsSaving(false);
    if (res.success) {
      setSuccessBanner(`Report attached for ${selectedEmp.fullName}.`);
      await handleSelectEmployee({ ...selectedEmp, checklistStatus: "COMPLETED" });
      loadQueue();
    } else alert(res.error);
  };

  // Replace a wrong file (old file is kept, with the reason).
  const handleReplacePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !replaceTarget || !stationRecord?.record) return;
    const reason = window.prompt("Reason for replacing this file (kept in the history):");
    if (!reason?.trim()) return;
    const [up] = await uploadFiles([{ blob: f, name: f.name }]);
    if (!up) return;
    const res = await replaceDiagnosticFile({ recordId: stationRecord.record.id, oldFileId: replaceTarget, newFileId: up.id, reason });
    setReplaceTarget(null);
    if (res.success) {
      setSuccessBanner("File replaced. The old file is kept in the history.");
      await handleSelectEmployee({ ...selectedEmp, checklistStatus: "COMPLETED" });
    } else alert(res.error);
  };

  const handleSaveAndNext = async (attachLater = false) => {
    if (!selectedEmp) return;
    if (!isArrived) {
      const fresh = selectedEmp.arrivalStatus === "COMPLETED" || selectedEmp.checklistStatus === "COMPLETED" ? await recheckArrival("diagnostic", selectedEmp.id || selectedEmp.employeeId, selectedCampId, activeStation) : null;
      if (fresh === "ARRIVED") setIsArrived(true);
      else {
        alert(fresh === "COMPLETED" ? DONE_LOCKED_MSG : "Please click 'Mark As Arrived' before saving test results.");
        return;
      }
    }
    const needsPfr = Boolean(selectedEmp.needsPfr);
    // PEFR only (no spirometry for this person): the PEFR value is enough.
    const pefrOnly = needsPfr && selectedEmp.needsSpirometry === false;
    if (!attachLater && !findingsSummary.trim() && !(pefrOnly && pfr.trim())) {
      alert(pefrOnly ? "Enter the Peak Flow (PEFR) in L/min." : "Enter the findings, or use 'Done – attach report later'.");
      return;
    }
    if (needsPfr && !attachLater && !pfr.trim()) {
      alert("Enter the Peak Flow (PFR) in L/min — it is part of this client's package.");
      return;
    }

    if (!attachLater && attached.length && identityBlocks()) return;

    setIsSaving(true);
    setSuccessBanner("");

    const res = await runOrQueue<any>("saveDiagnosticResult", [{
      employeeId: selectedEmp.id || selectedEmp.employeeId,
      campId: selectedCampId,
      station: activeStation,
      serviceCode: `SRV_${activeStation}`,
      // "Attach later": no report yet, so never store the untouched template as findings.
      findingsSummary: attachLater && tpl.isTemplated("findingsSummary") ? "" : findingsSummary,
      isAbnormal,
      fileIds: attachLater ? [] : attached.map((f) => f.id),
      attachLater,
      capturedAfterCamp,
      templateFields: attachLater ? [] : tpl.templated,
      ...(attachLater ? {} : identityFields()),
      ...(selectedEmp.needsPfr && pfr.trim() ? { structuredData: { pfr: pfr.trim() } } : {}),
    }], `${activeStation.replace(/_/g, " ")} – ${selectedEmp.fullName}`);

    setIsSaving(false);

    if (res.success) {
      setSuccessBanner(
        attachLater
          ? `${selectedEmp.fullName}: test done, report to be attached later (see "Reports pending").`
          : res.queued
          ? `${selectedEmp.fullName}: Saved on this device (no network) – it will be sent automatically when the network returns.`
          : `Saved for ${selectedEmp.fullName}. Next patient…`
      );
      const currentIndex = queue.findIndex(
        (item) => item.employeeId === (selectedEmp.id || selectedEmp.employeeId)
      );
      const nextPending = queue.slice(currentIndex + 1).find((item) => item.checklistStatus === "PENDING");
      if (nextPending) {
        handleSelectEmployee(nextPending);
      } else {
        setSelectedEmp(null);
        setIsArrived(false);
      }
      loadQueue();
      barcodeInputRef.current?.focus();
    } else {
      alert(res.error || "Error saving result");
    }
  };

  const allStations: { key: StationKey; name: string; icon: any }[] = [
    { key: "SPIROMETRY_PFT", name: "Spirometry (PFT)", icon: Activity },
    { key: "AUDIOMETRY", name: "Audiometry (Audio)", icon: Headphones },
    { key: "ECG", name: "12-Lead ECG", icon: Heart },
    { key: "CHEST_XRAY", name: "Chest X-Ray", icon: FileText },
  ];

  const visibleStations = allowedStations
    ? allStations.filter((s) => allowedStations.includes(s.key as StationKey))
    : allStations;
  // Name / Emp ID / UHID / agency search over this desk's lists.
  const term = queueSearch.trim().toLowerCase();
  const matches = (e: { fullName?: string; empCode?: string; uhid?: string; agencyName?: string | null }) =>
    !term || [e.fullName, e.empCode, e.uhid, e.agencyName].some((v) => String(v ?? "").toLowerCase().includes(term));
  const shownQueue = queue.filter(matches);
  const shownPending = pendingList.filter(matches);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-3 sm:p-6 md:p-8 space-y-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <BackButton fallbackHref="/admin" label="Back to Dashboard" />
        {selectedCampId && <CampServerNotice campId={selectedCampId} />}

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <div className="flex items-center space-x-2 text-[#008C8C] font-bold text-xs uppercase tracking-wider">
              <Stethoscope className="w-4 h-4" />
              <span>Diagnostic Operations Desk</span>
            </div>
            <h1 className="text-lg sm:text-2xl font-black text-[#002642] tracking-tight mt-0.5">
              Diagnostic Stations (PFT, Audio, ECG, X-Ray)
            </h1>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 w-full md:w-auto">
            <a href="/diagnostics/bulk" className="px-3 py-2 rounded-xl bg-[#008C8C] text-white text-xs font-bold text-center" title="Many X-ray / PFT / Audio reports at once – matched to each person automatically">Bulk upload reports</a>
            <div className="relative w-full sm:w-auto">
              <Barcode className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
              <input
                ref={barcodeInputRef}
                type="text"
                placeholder="Scan Barcode / UHID (Enter)..."
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                onKeyDown={handleBarcodeScan}
                className="pl-9 pr-3 py-2 bg-white border-2 border-indigo-500 rounded-xl text-xs font-mono font-bold focus:outline-none w-full sm:w-60 shadow-xs"
              />
            </div>

            <select
              value={selectedCampId}
              onChange={(e) => setSelectedCampId(e.target.value)}
              className="w-full sm:w-auto max-w-full min-w-0 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-[#002642] outline-none"
            >
              {camps.map((camp) => (
                <option key={camp.id} value={camp.id}>
                  [{camp.clientName}] {camp.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Station Navigation Tabs (RBAC Filtered) */}
        {/* Phones: the desk buttons wrap onto a second line (no hidden buttons off to the side). */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {visibleStations.map((stn) => {
            const Icon = stn.icon;
            const isActive = activeStation === stn.key;
            return (
              <button
                key={stn.key}
                type="button"
                onClick={() => {
                  setActiveStation(stn.key);
                  setSelectedEmp(null);
                  setIsArrived(false);
                }}
                className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                  isActive
                    ? "bg-[#002642] text-white shadow-xs"
                    : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{stn.name}</span>
              </button>
            );
          })}
        </div>

<AddedDeskTabs parent={activeStation} campId={selectedCampId} mainLabel={allStations.find((s) => s.key === activeStation)?.name ?? "Desk"}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Queue (phone: shown until a patient is opened) */}
          <div className={`bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 ${selectedEmp ? "hidden lg:block" : ""}`}>
            <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
              <button
                type="button"
                onClick={() => setQueueTab("queue")}
                className={`flex-1 py-2 rounded-lg ${queueTab === "queue" ? "bg-white text-[#002642] shadow-xs" : "text-slate-500"}`}
              >
                Queue ({queue.length}) · {queue.filter((q) => q.checklistStatus === "COMPLETED").length} done
              </button>
              <button
                type="button"
                onClick={() => setQueueTab("pending")}
                className={`flex-1 py-2 rounded-lg ${queueTab === "pending" ? "bg-white text-amber-700 shadow-xs" : "text-slate-500"}`}
              >
                Reports pending ({pendingList.length})
              </button>
            </div>

            <input
              type="search"
              value={queueSearch}
              onChange={(e) => setQueueSearch(e.target.value)}
              placeholder="Search name / Emp ID / UHID / agency"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-900 bg-white focus:outline-none focus:border-[#008C8C]"
            />
            {term && (
              <p className="text-[11px] text-slate-500">
                {queueTab === "pending" ? shownPending.length : shownQueue.length} found
              </p>
            )}

            {queueTab === "pending" && (
              <div className="space-y-2 lg:max-h-[550px] lg:overflow-y-auto pr-1">
                {shownPending.length === 0 && <p className="text-xs text-slate-500 p-2">{term ? "Nobody matches the search." : "No reports pending at this desk."}</p>}
                {shownPending.map((p) => (
                  <div
                    key={p.recordId}
                    onClick={() =>
                      handleSelectEmployee(
                        queue.find((q) => q.employeeId === p.employeeId) ?? {
                          employeeId: p.employeeId,
                          fullName: p.fullName,
                          uhid: p.uhid,
                          empCode: p.empCode,
                          agencyName: p.agencyName,
                          checklistStatus: "COMPLETED",
                        }
                      )
                    }
                    className="p-3 rounded-xl border border-amber-200 bg-amber-50/50 text-xs cursor-pointer"
                  >
                    <div className="font-bold text-[#002642]">{p.fullName}</div>
                    <div className="font-mono text-teal-700">{p.uhid}</div>
                    <div className="text-[10px] text-amber-800">
                      Test done {new Date(p.createdAt).toLocaleString()} by {p.enteredBy}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className={`space-y-2 lg:max-h-[550px] lg:overflow-y-auto pr-1 ${queueTab === "queue" ? "" : "hidden"}`}>
              {term && shownQueue.length === 0 && <p className="text-xs text-slate-500 p-2">Nobody matches the search.</p>}
              {shownQueue.map((item) => {
                const isSelected = (selectedEmp?.id || selectedEmp?.employeeId) === item.employeeId;
                const isDone = item.checklistStatus === "COMPLETED";
                const isItemArrived = item.arrivalStatus === "ARRIVED";

                return (
                  <div
                    key={item.employeeId || item.uhid}
                    onClick={() => handleSelectEmployee(item)}
                    className={`p-3 rounded-xl border text-xs cursor-pointer transition flex items-center justify-between ${
                      isSelected ? "border-[#008C8C] bg-teal-50/50" : "border-slate-200 hover:border-slate-300 bg-white"
                    }`}
                  >
                    <div className="space-y-0.5 truncate max-w-[170px]">
                      <div className="font-bold text-[#002642] truncate">{item.fullName}</div>
                      <div className="text-[11px] font-mono text-teal-700">{item.uhid}</div>
                      <div className="text-[10px] font-bold text-indigo-700 flex items-center space-x-1 truncate">
                        <Building2 className="w-3 h-3 shrink-0" />
                        <span className="truncate">{item.agencyName || "Direct Payroll"}</span>
                      </div>
                    </div>

                    <div>
                      {isDone ? (
                        <span className="text-emerald-600 font-bold flex items-center text-[10px]">
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Done
                        </span>
                      ) : isItemArrived ? (
                        <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-bold flex items-center text-[10px]">
                          Arrived
                        </span>
                      ) : (
                        <span className="text-slate-400 flex items-center text-[10px]">
                          <Clock className="w-3 h-3 mr-1" /> Pending
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Workstation */}
          <div className={`lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs flex flex-col justify-between space-y-6 ${selectedEmp ? "pb-28 lg:pb-6" : "hidden lg:flex"}`}>
            {selectedEmp ? (
              <div className="space-y-5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEmp(null);
                    setIsArrived(false);
                  }}
                  className="lg:hidden -mt-1 text-sm font-bold text-[#008C8C]"
                >
                  ← Back to list
                </button>
                <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                  <div>
                    <div className="text-sm font-bold text-[#002642]">{selectedEmp.fullName}</div>
                    <div className="text-slate-500 font-mono">
                      UHID: <span className="font-semibold text-teal-700">{selectedEmp.uhid}</span> | Code: {selectedEmp.empCode}
                    </div>
                    <div className="text-indigo-700 font-bold flex items-center space-x-1 mt-0.5">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Agency: {selectedEmp.agencyName || "Direct Payroll"}</span>
                    </div>
                  </div>

                  {selectedEmp.checklistStatus !== "COMPLETED" && (
                    <button
                      type="button"
                      onClick={handleToggleArrivedClick}
                      className={`px-4 py-2 text-white text-xs font-bold rounded-xl shadow-xs transition ${
                        isArrived ? "bg-blue-600 hover:bg-blue-700" : "bg-[#002642] hover:bg-[#001e38]"
                      }`}
                    >
                      {isArrived ? "Arrived" : "Mark As Arrived"}
                    </button>
                  )}
                </div>

                {/* Age, sex and reception's height / weight / BMI (owner 03-12-2026: on every desk) */}
                <PersonStrip p={selectedEmp} />

                {selectedEmp.isLocked && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs">
                    <span className="flex items-center space-x-2 font-bold text-amber-900">
                      <Lock className="w-4 h-4 text-amber-600" />
                      <span>Entry Locked after save.</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleRequestUnlock}
                      className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold"
                    >
                      Request Coordinator Unlock
                    </button>
                  </div>
                )}

                {selectedEmp.checklistStatus === "COMPLETED" ? (
                  <div className="space-y-4">
                    {!stationRecord ? (
                      <p className="text-xs text-slate-500">Loading result…</p>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold uppercase text-slate-500">Saved result</span>
                          {stationRecord.record.reportStatus === "REPORT_PENDING" ? (
                            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-bold">Done – report pending</span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">Complete</span>
                          )}
                        </div>
                        {stationRecord.record.findingsSummary && (
                          <div className="text-sm text-slate-800 bg-slate-50 border rounded-xl p-3">
                            {stationRecord.record.findingsSummary}
                            {stationRecord.record.isAbnormal && <span className="ml-2 text-rose-700 font-bold">(Abnormal)</span>}
                          </div>
                        )}
                        <div className="space-y-1">
                          {stationRecord.files.map((f: any) => (
                            <div
                              key={f.id}
                              className={`flex items-center justify-between gap-2 text-xs border rounded-lg px-3 py-2 ${
                                f.status === "REPLACED" ? "bg-slate-50 text-slate-400 line-through" : "bg-white"
                              }`}
                            >
                              <a href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="font-semibold text-[#008C8C] truncate">
                                {f.originalName}
                              </a>
                              <span className="text-slate-400 shrink-0">
                                {f.status === "REPLACED" ? `replaced: ${f.replaceReason}` : f.uploadedByName}
                              </span>
                              {f.status === "ACTIVE" && !stationRecord.finalReviewLocked && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplaceTarget(f.id);
                                    replaceInputRef.current?.click();
                                  }}
                                  className="px-2 py-1 border rounded-md font-semibold text-slate-700 shrink-0"
                                >
                                  Replace
                                </button>
                              )}
                            </div>
                          ))}
                          <input ref={replaceInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleReplacePicked} />
                        </div>
                        {stationRecord.finalReviewLocked && (
                          <p className="text-xs text-amber-800">The final report is signed. A Super Admin must reopen it before files can change.</p>
                        )}
                        {stationRecord.record.reportStatus === "REPORT_PENDING" && !stationRecord.finalReviewLocked && (
                          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                            <div className="text-xs font-bold text-amber-900">Attach the report now</div>
                            <textarea
                              rows={3}
                              value={findingsSummary}
                              onChange={(e) => {
                                tpl.touch("findingsSummary");
                                setFindingsSummary(e.target.value);
                              }}
                              placeholder="Findings / impression from the report *"
                              className={`w-full px-3 py-2 border border-slate-300 rounded-xl text-sm ${templateInputClass(tpl.isTemplated("findingsSummary"))}`}
                            />
                            <TemplateNote on={tpl.isTemplated("findingsSummary")} onConfirm={() => tpl.touch("findingsSummary")} />
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              {attached.map((f) => (
                                <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="px-2 py-1 bg-white border rounded-lg text-[#008C8C] font-semibold">
                                  {f.name}
                                </a>
                              ))}
                              <button type="button" onClick={startCamera} className="px-3 py-2 bg-teal-50 border border-teal-200 rounded-xl font-bold text-teal-800 inline-flex items-center gap-1">
                                <Camera className="w-4 h-4" /> Photo
                              </button>
                              <label className="px-3 py-2 bg-slate-100 border border-slate-300 rounded-xl font-bold cursor-pointer inline-flex items-center gap-1">
                                <Upload className="w-4 h-4" /> {uploading ? "Uploading…" : "Choose files"}
                                <input type="file" multiple accept="image/*,application/pdf" onChange={handleFileUpload} className="hidden" />
                              </label>
                              <label className="flex items-center gap-1.5 ml-auto">
                                <input type="checkbox" checked={isAbnormal} onChange={(e) => setIsAbnormal(e.target.checked)} />
                                <span className="font-bold text-rose-700">Abnormal</span>
                              </label>
                            </div>
                            {cameraActive && (
                              <div className="relative aspect-video bg-black rounded-xl overflow-hidden max-w-md">
                                <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
                                <div className="absolute bottom-3 inset-x-0 flex justify-center gap-2">
                                  <button type="button" onClick={capturePhoto} className="px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold">Snap</button>
                                  <button type="button" onClick={stopCamera} className="px-3 py-1.5 bg-slate-800 text-white rounded-lg text-xs">Cancel</button>
                                </div>
                              </div>
                            )}
                            <IdentityCheckBanner checking={idCheck.checking} mismatch={idCheck.mismatch} note={idCheck.note} confirmed={idConfirmed} onConfirm={setIdConfirmed} />
                            <button
                              type="button"
                              disabled={isSaving || uploading}
                              onClick={handleAttachReport}
                              className="px-5 py-2.5 bg-[#008C8C] text-white rounded-xl text-sm font-bold disabled:opacity-50"
                            >
                              {isSaving ? "Saving…" : "Attach report"}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : !isArrived ? (
                  <div className="p-8 border-2 border-dashed border-slate-200 rounded-xl text-center space-y-3 bg-slate-50/60">
                    <Clock className="w-8 h-8 text-slate-400 mx-auto" />
                    <div className="text-xs font-bold text-slate-700">Waiting for Employee Arrival</div>
                    <button
                      type="button"
                      onClick={handleToggleArrivedClick}
                      className="px-5 py-2 bg-[#008C8C] hover:bg-[#006e6e] text-white text-xs font-bold rounded-xl shadow-xs"
                    >
                      Mark As Arrived
                    </button>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                        {activeStation.replace("_", " ")} Findings (required unless the report is attached later)
                      </label>
                      <textarea
                        rows={3}
                        disabled={selectedEmp.isLocked}
                        value={findingsSummary}
                        onChange={(e) => {
                                tpl.touch("findingsSummary");
                                setFindingsSummary(e.target.value);
                              }}
                        placeholder="Record the actual findings / impression for this test"
                        className={`w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-900 font-medium outline-none ${templateInputClass(tpl.isTemplated("findingsSummary"))}`}
                      />
                      <TemplateNote on={tpl.isTemplated("findingsSummary")} onConfirm={() => tpl.touch("findingsSummary")} />
                    </div>
                    {selectedEmp.needsPfr && (
                      <div className="space-y-1">
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Peak Flow – PFR (L/min) *</label>
                        <input
                          type="number"
                          min={50}
                          max={1000}
                          disabled={selectedEmp.isLocked}
                          value={pfr}
                          onChange={(e) => setPfr(e.target.value)}
                          placeholder="e.g. 420"
                          className="w-40 px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold"
                        />
                        <p className="text-[11px] font-semibold text-teal-800">PFR required for this client (chosen in Client Manager) – enter it before saving. It prints on the health card.</p>
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                        Attach Film / Waveform / Report Slip
                      </label>
                      {cameraActive ? (
                        <div className="relative aspect-video bg-black rounded-xl overflow-hidden max-w-md mx-auto">
                          <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
                          <div className="absolute bottom-3 inset-x-0 flex justify-center space-x-2">
                            <button type="button" onClick={capturePhoto} className="px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold">
                              Snap Photo
                            </button>
                            <button type="button" onClick={stopCamera} className="px-3 py-1.5 bg-slate-800 text-white rounded-lg text-xs font-semibold">
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row flex-wrap items-center gap-3">
                          {attached.map((f) => (
                            <span key={f.id} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-teal-300 bg-teal-50 rounded-lg text-xs">
                              <a href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="font-semibold text-teal-800">{f.name}</a>
                              <button
                                type="button"
                                onClick={() => {
                                  const left = attached.filter((x) => x.id !== f.id);
                                  setAttached(left);
                                  if (!left.length) resetIdCheck();
                                }}
                                title="Remove from this result"
                              >
                                <X className="w-3.5 h-3.5 text-rose-600" />
                              </button>
                            </span>
                          ))}
                          <button
                            type="button"
                            disabled={selectedEmp.isLocked}
                            onClick={startCamera}
                            className="w-full sm:w-auto px-4 py-2.5 bg-teal-50 border border-teal-200 text-teal-800 rounded-xl text-xs font-bold flex items-center justify-center space-x-2"
                          >
                            <Camera className="w-4 h-4 text-teal-600" />
                            <span>Take Photo with Camera</span>
                          </button>
                          <label className="w-full sm:w-auto px-4 py-2.5 bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center space-x-2 cursor-pointer">
                            <Upload className="w-4 h-4 text-slate-500" />
                            <span>{uploading ? "Uploading…" : "Choose files (PDF / image)"}</span>
                            <input type="file" multiple accept="image/*,application/pdf" onChange={handleFileUpload} className="hidden" />
                          </label>
                        </div>
                      )}
                    </div>

                    {attached.length > 0 && <IdentityCheckBanner checking={idCheck.checking} mismatch={idCheck.mismatch} note={idCheck.note} confirmed={idConfirmed} onConfirm={setIdConfirmed} />}

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs">
                      <label className="flex items-center space-x-2 cursor-pointer">
                        <input type="checkbox" checked={isAbnormal} onChange={(e) => setIsAbnormal(e.target.checked)} className="w-4 h-4 rounded text-rose-600" />
                        <span className="font-bold text-rose-700">Flag as Abnormal for Doctor Review</span>
                      </label>
                      <label className="flex items-center space-x-2 cursor-pointer text-slate-500">
                        <input type="checkbox" checked={capturedAfterCamp} onChange={(e) => setCapturedAfterCamp(e.target.checked)} className="w-4 h-4 rounded text-indigo-600" />
                        <span className="text-[11px]">Uploaded Post-Camp (Batch Sync)</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-20 text-slate-400 text-xs">
                Select an employee from the queue or scan a barcode to begin.
              </div>
            )}

            {/* Phone: fixed thumb bar (only with a patient open); laptop: normal button row */}
            <div className={`${selectedEmp ? "fixed" : "hidden lg:flex"} bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 p-3 lg:static lg:z-auto lg:bg-transparent lg:p-0 lg:pt-4 flex items-center justify-end gap-2 lg:gap-3`}>
              <button
                type="button"
                onClick={() => {
                  setSelectedEmp(null);
                  setIsArrived(false);
                }}
                className="hidden lg:block px-4 py-2 border border-slate-300 rounded-xl text-xs font-medium text-slate-600"
              >
                Clear
              </button>
              {selectedEmp?.checklistStatus !== "COMPLETED" && (
                <>
                  <button
                    type="button"
                    onClick={() => handleSaveAndNext(true)}
                    disabled={!selectedEmp || !isArrived || isSaving || uploading || selectedEmp?.isLocked}
                    className="flex-1 lg:flex-none px-3 lg:px-4 py-3 lg:py-2 border border-amber-300 bg-amber-50 text-amber-900 rounded-xl text-sm lg:text-xs font-bold disabled:opacity-50"
                    title="The test is done now; attach the report file later from 'Reports pending'"
                  >
                    Done – attach report later
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveAndNext(false)}
                    disabled={!selectedEmp || !isArrived || isSaving || uploading || selectedEmp?.isLocked}
                    className="flex-1 lg:flex-none justify-center px-6 py-3 lg:py-2 bg-[#008C8C] hover:bg-[#006e6e] text-white rounded-xl text-sm lg:text-xs font-bold shadow-sm disabled:opacity-50 flex items-center space-x-1.5"
                  >
                    <Check className="w-4 h-4" />
                    <span>{isSaving ? "Saving..." : "Save & Next"}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
</AddedDeskTabs>
      </div>
    </div>
  );
}

export default function DiagnosticsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-slate-500">Loading Diagnostic Desk...</div>}>
      <DiagnosticsContent />
    </Suspense>
  );
}