// Last Updated: 20-11-2026 17:25 IST
// src/app/doctor/office/page.tsx
"use client";

import React, { useState, useEffect, useCallback } from "react";
import { getCampsList } from "@/actions/camp-actions";
import { getSignOffQueue } from "@/actions/doctor-actions";
import { getMySignature } from "@/actions/signature-actions";
import { MySignatureDialog } from "@/components/doctor/MySignatureDialog";
import { OneClickSignPanel } from "@/components/doctor/OneClickSignPanel";
import { ReportFollowsButton } from "@/components/doctor/ReportFollowsPanel";
import { FinalLabReviewButton } from "@/components/doctor/FinalLabReviewPanel";
import { LabNotProcessedButton } from "@/components/lab/LabNotProcessedButton";
import { getSignOffWaiting } from "@/actions/signoff-bulk-actions";
import { submitOfficeDoctorReview, requestCorrectionUnlock } from "@/actions/clinical-actions";
import {
  getEmployeeFullDossier,
  officeDoctorUpdateEmployeeData,
  getLabParameterAliases,
} from "@/actions/diagnostic-actions";
import { Search, Printer, X } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { PreviousVisitsPanel } from "@/components/persons/PreviousVisitsPanel";
import { fileUrl } from "@/lib/upload-client";
import { LEGACY_KEY_ALIASES, displayUnit, isParamAbnormal, isUrineKey, urineSummary } from "@/lib/lab-params";
import { printDate } from "@/lib/validity";
import { listDesks } from "@/actions/desk-actions";
import { deskResultText, type CustomDesk } from "@/lib/desks";
import { getCms } from "@/actions/cms-actions";
import { DEFAULT_CMS, stationName, type CmsContent } from "@/lib/cms";
import { liveIdleState, useLiveRefresh } from "@/lib/use-live-refresh";
import { notify } from "@/lib/notify";
import {
  TemplateBanner,
  TemplateNote,
  templateInputClass,
  useNormalTemplates,
  useTemplateTracker,
} from "@/components/shared/useNormalTemplates";

type FitnessOption = "FIT" | "FIT_WITH_CONDITION" | "TEMPORARILY_UNFIT_FOLLOW_UP" | "UNFIT";
// Data shapes come straight from the server actions, so the editor catches mismatches.
type Camp = Awaited<ReturnType<typeof getCampsList>>[number];
type LabAlias = Awaited<ReturnType<typeof getLabParameterAliases>>[number];
type ListEmployee = Awaited<ReturnType<typeof getSignOffQueue>>[number];
type Dossier = NonNullable<Awaited<ReturnType<typeof getEmployeeFullDossier>>>;
type DiagnosticRow = Dossier["diagnostics"][number];

type RemarkKey = "vitalsRemark" | "labRemark" | "xrayRemark" | "pftRemark" | "audioRemark";
type RemarkStatus = "ok" | "not done" | "abnormal" | "pending";

/** Which remarks may be "normal": only tests that were done, have their report, and are not abnormal. */
function remarkStatuses(d: Dossier | null): Record<RemarkKey, RemarkStatus> {
  const latest = new Map<string, DiagnosticRow>();
  [...(d?.diagnostics || [])]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .forEach((x) => {
      if (!latest.has(x.station)) latest.set(x.station, x);
    });
  const st = (station: string): RemarkStatus => {
    const x = latest.get(station);
    if (!x) return "not done";
    if (x.reportStatus === "REPORT_PENDING") return "pending";
    return x.isAbnormal ? "abnormal" : "ok";
  };
  return {
    vitalsRemark: d?.fieldExam ? "ok" : "not done",
    labRemark: st("PATHOLOGY_LAB"),
    xrayRemark: st("CHEST_XRAY"),
    pftRemark: st("SPIROMETRY_PFT"),
    audioRemark: st("AUDIOMETRY"),
  };
}

function FileLinks({ d }: { d: DiagnosticRow }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {(d.files || []).map((f: { id: string; originalName: string }) => (
        <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="px-1.5 py-0.5 rounded border border-teal-200 bg-teal-50 text-[10px] font-semibold text-teal-800">
          Open ↗
        </a>
      ))}
      {Array.from({ length: d.legacyAttachmentCount || 0 }, (_, i) => (
        <a key={i} href={`/api/legacy-attachments/${encodeURIComponent(d.id)}/${i}`} target="_blank" rel="noreferrer" className="px-1.5 py-0.5 rounded border border-slate-300 bg-slate-50 text-[10px] font-semibold text-slate-700">
          Photo {i + 1} ↗
        </a>
      ))}
    </span>
  );
}

/** A result block: always open on desktop; tap-to-expand card on phone / tablet. */
function Block({ desk, title, summary, alert, children }: { desk: boolean; title: string; summary?: React.ReactNode; alert?: boolean; children: React.ReactNode }) {
  return desk ? (
    <div className={`py-1.5 border-b border-slate-100 grid grid-cols-[88px_1fr] gap-2 ${alert ? "bg-rose-50/60" : ""}`}>
      <div className={`text-[10px] font-black uppercase tracking-wide pt-0.5 ${alert ? "text-rose-700" : "text-slate-400"}`}>{title}</div>
      <div className="text-xs text-slate-800 min-w-0">{children}</div>
    </div>
  ) : (
    <details className={`rounded-xl border bg-white ${alert ? "border-rose-300" : "border-slate-200"}`}>
      <summary className="px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer list-none">
        <span className={`text-xs font-black ${alert ? "text-rose-700" : "text-[#002642]"}`}>{title}</span>
        <span className="text-xs text-slate-600 truncate">{summary}</span>
        <span className="text-slate-400">▸</span>
      </summary>
      <div className="px-3 pb-3 text-xs text-slate-800">{children}</div>
    </details>
  );
}

/** Desktop / laptop (≥1024 px wide) gets the 3-column cockpit; phones and tablets the card layout. */
function useIsDesktop() {
  const [desk, setDesk] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setDesk(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return desk;
}

export default function OfficeDoctorPortal() {
  const [camps, setCamps] = useState<Camp[]>([]);
  const [aliases, setAliases] = useState<LabAlias[]>([]);
  const [selectedCampId, setSelectedCampId] = useState("");
  const [employees, setEmployees] = useState<ListEmployee[]>([]);
  const [selectedEmp, setSelectedEmp] = useState<ListEmployee | null>(null);
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [addedDesks, setAddedDesks] = useState<CustomDesk[]>([]);
  // Names chosen by Super Admin in Lists & Content.
  const [content, setContent] = useState<CmsContent>(DEFAULT_CMS);
  useEffect(() => {
    listDesks().then((r) => setAddedDesks(r.desks));
    getCms().then(setContent);
  }, []);
  const [searchQuery, setSearchQuery] = useState("");

  // Editable Clinical Fields (Office Doctor Override)
  const [pastHistory, setPastHistory] = useState("");
  const [coMorbidities, setCoMorbidities] = useState("");
  const [bloodGroup, setBloodGroup] = useState("");
  const [editBpSys, setEditBpSys] = useState("");
  const [editBpDia, setEditBpDia] = useState("");
  const [editPulse, setEditPulse] = useState("");
  const [editSpo2, setEditSpo2] = useState("");

  // Office Doctor Review State
  // Phase 1: the signing doctor's identity comes from their own account on the server
  // (never a shared/hardcoded name). Remarks and the fitness outcome start EMPTY.
  const [signer, setSigner] = useState<{ name: string; regNo: string } | null>(null);
  const [vitalsRemark, setVitalsRemark] = useState("");
  const [labRemark, setLabRemark] = useState("");
  const [xrayRemark, setXrayRemark] = useState("");
  const [pftRemark, setPftRemark] = useState("");
  const [audioRemark, setAudioRemark] = useState("");
  const [fitnessStatus, setFitnessStatus] = useState<FitnessOption | "">("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [adviceSummary, setAdviceSummary] = useState("");
  const [allNormalNote, setAllNormalNote] = useState("");
  // Phase 3C: remarks pre-filled from the normal template (only for tests done & not abnormal).
  const templates = useNormalTemplates();
  const tpl = useTemplateTracker();

  const [showReportModal, setShowReportModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // One-screen cockpit (26-11-2026)
  const isDesktop = useIsDesktop();
  const [queueTab, setQueueTab] = useState<"todo" | "pending" | "done" | "all">("todo");
  // Owner 17-12-2026: unsigned people who cannot be signed yet (report not attached, specialist not signed, lab
  // incomplete, test not done) – kept out of "To sign" so the doctor is never confused. null = still checking.
  const [waiting, setWaiting] = useState<Record<string, string[]> | null>(null);
  // clients that allow signing with tests not done: those tests print blank (shown as a note)
  const [blanks, setBlanks] = useState<Record<string, string[]>>({});
  const [showQueue, setShowQueue] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSignatureDialog, setShowSignatureDialog] = useState(false);
  // Owner 16-12-2026: one-click FIT for normal employees.
  const [showOneClick, setShowOneClick] = useState(false);
  const [mySignatureId, setMySignatureId] = useState<string | null>(null);
  const [myPendingSignatureId, setMyPendingSignatureId] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const [data, aliasList, sig] = await Promise.all([
        getCampsList(),
        getLabParameterAliases(),
        getMySignature(),
      ]);
      setMySignatureId(sig.fileId);
      setMyPendingSignatureId(sig.pendingFileId);
      setCamps(data);
      setAliases(aliasList);
      if (data.length > 0) setSelectedCampId(data[0].id);
    }
    load();
  }, []);

  const loadList = useCallback(async () => {
    if (!selectedCampId) return;
    setEmployees(await getSignOffQueue(selectedCampId));
  }, [selectedCampId]);

  // Live sign-off queue: people becoming ready to sign show up by themselves.
  useLiveRefresh(loadList, { enabled: Boolean(selectedCampId), paused: isSubmitting });

  // What is still missing per person: heavier check, so on camp change, every 3 minutes while the page is on
  // screen, and after one-click signing (owner 17-12-2026: every minute on a 500-person camp slowed live).
  const loadWaiting = useCallback(async () => {
    if (!selectedCampId) return;
    const r = await getSignOffWaiting(selectedCampId);
    if (r.success) {
      setWaiting(r.waiting);
      setBlanks(r.blanks);
    }
  }, [selectedCampId]);
  useEffect(() => {
    setWaiting(null);
    void loadWaiting();
    const t = setInterval(() => {
      // owner 19-12-2026 (cost): not while the screen is paused (untouched for an hour)
      if (document.visibilityState === "visible" && liveIdleState() !== "paused") void loadWaiting();
    }, 180000);
    return () => clearInterval(t);
  }, [loadWaiting]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    async function loadDossier() {
      if (selectedEmp && selectedCampId) {
        const d = await getEmployeeFullDossier(selectedEmp.id, selectedCampId);
        setDossier(d);
        if (d?.employee) {
          setPastHistory(d.employee.pastHistory || "");
          setCoMorbidities(d.employee.coMorbidities || "");
          setBloodGroup(d.employee.bloodGroup || "");
          setEditBpSys(d.employee.doctorBpSystolic || d.employee.nurseBpSystolic || "");
          setEditBpDia(d.employee.doctorBpDiastolic || d.employee.nurseBpDiastolic || "");
          setEditPulse(d.employee.doctorPulseBpm || d.employee.nursePulseBpm || "");
          setEditSpo2(d.employee.doctorSpo2 || d.employee.nurseSpo2 || "");
        }
        // Load the existing review (if any) for THIS employee; never carry over another employee's remarks.
        const r = d?.review;
        setVitalsRemark(r?.vitalsRemark || "");
        setLabRemark(r?.labRemark || "");
        setXrayRemark(r?.xrayRemark || "");
        setPftRemark(r?.pftRemark || "");
        setAudioRemark(r?.audioRemark || "");
        setAllNormalNote("");
        tpl.mark([]);
        if (!r) {
          const status = remarkStatuses(d);
          const setters: Record<RemarkKey, (v: string) => void> = {
            vitalsRemark: setVitalsRemark,
            labRemark: setLabRemark,
            xrayRemark: setXrayRemark,
            pftRemark: setPftRemark,
            audioRemark: setAudioRemark,
          };
          const filled: string[] = [];
          (Object.keys(setters) as RemarkKey[]).forEach((k) => {
            const text = templates.OFFICE_DOCTOR_REVIEW[k];
            if (status[k] === "ok" && text) {
              setters[k](text);
              filled.push(k);
            }
          });
          tpl.mark(filled);
        }
        setFitnessStatus((r?.fitnessStatus as FitnessOption) || "");
        setFollowUpDate(r?.followUpDate || "");
        setAdviceSummary(r?.recommendations || "");
        setSigner(r?.isSigned ? { name: r.doctorName, regNo: r.doctorRegNo } : null);
        setShowEdit(false);
        setShowHistory(false);
      }
    }
    setDossier(null);
    loadDossier();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEmp, selectedCampId]);

  // Signed reports are locked; the doctor asks a Super Admin to reopen with a reason.
  const handleRequestReopen = async () => {
    if (!selectedEmp) return;
    const reason = prompt(`Why does the signed report for ${selectedEmp.fullName} need to be amended?`);
    if (!reason?.trim()) return;
    const res = await requestCorrectionUnlock({
      campId: selectedCampId,
      employeeId: selectedEmp.id,
      station: "OFFICE_DOCTOR_REVIEW",
      reason,
    });
    alert(res.success ? "Reopen request sent to Super Admin." : res.error || "Request failed.");
  };

  const handleSaveDoctorEdits = async () => {
    if (!selectedEmp) return;
    const res = await officeDoctorUpdateEmployeeData({
      employeeId: selectedEmp.id,
      pastHistory,
      coMorbidities,
      bloodGroup,
      bpSystolic: editBpSys,
      bpDiastolic: editBpDia,
      pulseBpm: editPulse,
      spo2: editSpo2,
    });
    if (res.success) {
      notify("Clinical details updated & logged.");
    } else {
      alert(res.error);
    }
  };

  const handleSign = async () => {
    if (!selectedEmp || signer) return;
    if (!fitnessStatus) return alert("Select the fitness result (FIT / CONDITION / FOLLOW-UP / UNFIT) before signing.");
    if (fitnessStatus !== "FIT" && !adviceSummary.trim()) {
      return alert("Conclusion / advice is required for Fit with Condition, Follow-Up or Unfit.");
    }
    if (fitnessStatus === "TEMPORARILY_UNFIT_FOLLOW_UP" && !followUpDate) return alert("Enter the follow-up date.");
    if (!mySignatureId) {
      if (myPendingSignatureId) return alert("Your signature is waiting for Super Admin approval. You can sign once it is approved.");
      setShowSignatureDialog(true);
      return;
    }
    setIsSubmitting(true);
    const res = await submitOfficeDoctorReview({
      employeeId: selectedEmp.id,
      campId: selectedCampId,
      vitalsRemark,
      labRemark,
      xrayRemark,
      pftRemark,
      audioRemark,
      templateFields: tpl.templated,
      fitnessStatus,
      followUpDate: fitnessStatus === "TEMPORARILY_UNFIT_FOLLOW_UP" ? followUpDate : undefined,
      adviceSummary,
    });
    setIsSubmitting(false);
    if (!res.success) return alert("Error: " + res.error);
    // Sign & Next: mark signed in the queue and move to the next patient still to sign.
    const signedId = selectedEmp.id;
    setEmployees((list) => list.map((q) => (q.id === signedId ? { ...q, isSigned: true, fitnessStatus } : q)));
    goNext(signedId);
  };

  const filtered = employees.filter(
    (e) =>
      e.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.empCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.uhid.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.agencyName && e.agencyName.toLowerCase().includes(searchQuery.toLowerCase()))
  );
  const isWaiting = (e: { id: string; isSigned: boolean }) => !e.isSigned && Boolean(waiting?.[e.id]?.length);
  const todoCount = employees.filter((e) => !e.isSigned && !isWaiting(e)).length;
  const pendingListCount = employees.filter(isWaiting).length;
  const doneCount = employees.filter((e) => e.isSigned).length;
  const visibleQueue = filtered.filter((e) =>
    queueTab === "all" ? true : queueTab === "done" ? e.isSigned : queueTab === "pending" ? isWaiting(e) : !e.isSigned && !isWaiting(e),
  );

  /** Next patient still to sign after the given one (wraps around); stays put when none left. */
  function goNext(afterId?: string) {
    const list = employees;
    const start = Math.max(0, list.findIndex((q) => q.id === (afterId ?? selectedEmp?.id)));
    for (let i = 1; i <= list.length; i++) {
      const q = list[(start + i) % list.length];
      if (q && !q.isSigned && !isWaiting(q) && q.id !== afterId) {
        setSelectedEmp(q);
        return;
      }
    }
    alert("All patients in this camp are signed.");
  }
  function goStep(delta: number) {
    if (visibleQueue.length === 0) return;
    const i = visibleQueue.findIndex((q) => q.id === selectedEmp?.id);
    const next = visibleQueue[(i + delta + visibleQueue.length) % visibleQueue.length] ?? visibleQueue[0];
    setSelectedEmp(next);
  }

  // Keyboard shortcuts (less mouse work): F/C/R/U fitness, A All Normal, Ctrl+Enter sign, ↑/↓ patients.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showReportModal || showSignatureDialog) return;
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        handleSign();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toUpperCase();
      const map: Record<string, FitnessOption> = { F: "FIT", C: "FIT_WITH_CONDITION", R: "TEMPORARILY_UNFIT_FOLLOW_UP", U: "UNFIT" };
      if (map[k] && !signer && selectedEmp) {
        e.preventDefault();
        setFitnessStatus(map[k]);
      } else if (k === "A" && !signer && dossier) {
        e.preventDefault();
        fillAllNormal();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        goStep(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        goStep(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Latest lab result (a correction after unlock adds a newer row).
  const labDiag = [...(dossier?.diagnostics || [])]
    .filter((d) => d.station === "PATHOLOGY_LAB")
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  const labData = (labDiag?.structuredData || {}) as Record<string, string>;
  const labKey = (k: string) => LEGACY_KEY_ALIASES[k] ?? k;
  const gender = dossier?.employee?.gender;
  // Urine routine prints one line: "Normal", or only the abnormal items (owner decision).
  const urineLine = urineSummary(
    Object.fromEntries(Object.entries(labData).map(([k, v]) => [labKey(k), String(v ?? "")])),
    aliases,
    gender
  );
  const activeCamp = camps.find((c) => c.id === selectedCampId);
  const nonLabDiagnostics = (dossier?.diagnostics || []).filter((d) => d.station !== "PATHOLOGY_LAB");
  const filledLabEntries = Object.entries(labData).filter(
    ([key, val]) => String(val || "").trim() !== "" && !isUrineKey(labKey(key))
  );

  // One-tap "All Normal": fills only EMPTY remark boxes, and only for tests that were actually
  // done with a final result that is NOT flagged abnormal. Everything else is left for the doctor.
  const fillAllNormal = () => {
    const status = remarkStatuses(dossier);
    const rows: { key: RemarkKey; label: string; value: string; set: (v: string) => void }[] = [
      { key: "vitalsRemark", label: "Vitals / Physical Exam", value: vitalsRemark, set: setVitalsRemark },
      { key: "labRemark", label: "Lab", value: labRemark, set: setLabRemark },
      { key: "xrayRemark", label: "X-Ray", value: xrayRemark, set: setXrayRemark },
      { key: "pftRemark", label: "PFT", value: pftRemark, set: setPftRemark },
      { key: "audioRemark", label: "Audiometry", value: audioRemark, set: setAudioRemark },
    ];
    const skipped: string[] = [];
    let filled = 0;
    for (const r of rows) {
      if (status[r.key] === "ok") {
        // The doctor's tap confirms normal: pre-filled template text counts as checked.
        if (tpl.isTemplated(r.key)) tpl.touch(r.key);
        if (r.value.trim()) continue; // never overwrite what the doctor typed
        r.set(templates.OFFICE_DOCTOR_REVIEW[r.key] || "Normal");
        filled++;
      } else if (status[r.key] !== "not done" && !r.value.trim()) {
        skipped.push(`${r.label} (${status[r.key] === "abnormal" ? "abnormal" : "report pending"})`);
      }
    }
    setAllNormalNote(
      `${filled} remark(s) set to Normal.` +
        (skipped.length ? ` Please write these yourself: ${skipped.join(", ")}.` : "") +
        " Tests not done were left blank."
    );
  };

  // ---------------------------------------------------------------- one-screen cockpit helpers
  const contractedStations = new Set((dossier?.contractedServices || []).map((s) => s.station));
  const latestByStation = new Map<string, DiagnosticRow>();
  [...(dossier?.diagnostics || [])]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .forEach((d) => {
      if (!latestByStation.has(d.station)) latestByStation.set(d.station, d);
    });
  const DIAG_STATIONS: { station: string; label: string; desk?: CustomDesk }[] = [
    { station: "CHEST_XRAY", label: stationName(content, "CHEST_XRAY", "short") },
    { station: "ECG", label: stationName(content, "ECG", "short") },
    { station: "SPIROMETRY_PFT", label: stationName(content, "SPIROMETRY_PFT", "short") },
    { station: "AUDIOMETRY", label: stationName(content, "AUDIOMETRY") },
    // Desks added in Desks & Samples settings.
    ...addedDesks.map((d) => ({ station: d.code as string, label: d.name, desk: d })),
  ];
  // Only tests in this patient's package; a test done anyway is shown marked "not in package".
  const shownDiag = DIAG_STATIONS.filter((d) => contractedStations.has(d.station) || latestByStation.has(d.station));
  const showVision =
    contractedStations.has("VISION_SCREENING") ||
    Boolean(dossier?.employee?.nurseVisionDistanceRight || dossier?.employee?.nurseVisionDistanceLeft || dossier?.employee?.nurseColorVision);
  const showLab = contractedStations.has("PATHOLOGY_LAB") || Boolean(labDiag);
  const remarkStatus = remarkStatuses(dossier);
  const REMARKS: { key: RemarkKey; label: string; value: string; set: (v: string) => void; show: boolean }[] = [
    { key: "vitalsRemark", label: "Vitals / Exam", value: vitalsRemark, set: setVitalsRemark, show: true },
    { key: "labRemark", label: "Lab", value: labRemark, set: setLabRemark, show: showLab },
    { key: "xrayRemark", label: "X-Ray", value: xrayRemark, set: setXrayRemark, show: shownDiag.some((d) => d.station === "CHEST_XRAY") },
    { key: "pftRemark", label: "PFT", value: pftRemark, set: setPftRemark, show: shownDiag.some((d) => d.station === "SPIROMETRY_PFT") },
    { key: "audioRemark", label: "Audiometry", value: audioRemark, set: setAudioRemark, show: shownDiag.some((d) => d.station === "AUDIOMETRY") },
  ];
  const FITNESS: { value: FitnessOption; label: string; short: string; key: string; on: string }[] = [
    { value: "FIT", label: content.fitnessLabels.FIT, short: "FIT", key: "F", on: "bg-emerald-600 text-white border-emerald-600" },
    { value: "FIT_WITH_CONDITION", label: content.fitnessLabels.FIT_WITH_CONDITION, short: "COND", key: "C", on: "bg-teal-600 text-white border-teal-600" },
    { value: "TEMPORARILY_UNFIT_FOLLOW_UP", label: content.fitnessLabels.TEMPORARILY_UNFIT_FOLLOW_UP, short: "F-UP", key: "R", on: "bg-amber-500 text-white border-amber-500" },
    { value: "UNFIT", label: content.fitnessLabels.UNFIT, short: "UNFIT", key: "U", on: "bg-rose-600 text-white border-rose-600" },
  ];
  const specialistPending = (dossier?.specialistSignoffs ?? []).filter((x) => !x.signed);
  const selectedWaiting = selectedEmp && !selectedEmp.isSigned ? waiting?.[selectedEmp.id] ?? [] : [];
  const pendingCount = (dossier?.pendingReports.length ?? 0) > 0 || specialistPending.length > 0 || selectedWaiting.length > 0;
  const canSign = Boolean(selectedEmp && dossier && !signer && !pendingCount && !isSubmitting);
  const fx = dossier?.fieldExam;
  const emp = dossier?.employee;
  const bp = emp ? `${emp.doctorBpSystolic || emp.nurseBpSystolic || "–"}/${emp.doctorBpDiastolic || emp.nurseBpDiastolic || "–"}` : "–";
  const tplFx = new Set<string>((fx?.templateFields as string[] | undefined) || []);
  const EXAM: [string, string | null | undefined][] = fx
    ? [
        ["ENT", fx.entFinding], ["Oral", fx.oralFinding], ["Head & Neck", fx.headNeckFinding], ["CVS", fx.cvsFinding],
        ["RS", fx.rsFinding], ["Abdomen", fx.abdomenFinding], ["CNS", fx.cnsFinding], ["Musculoskeletal", fx.musculoskeletal],
        ["Skin", fx.skinInspection], ["Hernia", fx.herniaHydrocele],
      ]
    : [];
  const EXAM_KEYS = ["entFinding", "oralFinding", "headNeckFinding", "cvsFinding", "rsFinding", "abdomenFinding", "cnsFinding", "musculoskeletal", "skinInspection", "herniaHydrocele"];

  const results = dossier && emp && (
    <div className={isDesktop ? "" : "space-y-2"}>
      <Block desk={isDesktop} title="Vitals" summary={`${emp.age ? `${emp.age} y · ` : ""}BP ${bp} · BMI ${emp.bmi || "–"}`}>
        Age <b>{emp.age ? `${emp.age} y` : "–"}</b> · Sex <b>{emp.gender ? emp.gender[0] + emp.gender.slice(1).toLowerCase() : "–"}</b> · BP <b>{bp}</b> · Pulse <b>{emp.doctorPulseBpm || emp.nursePulseBpm || "–"}</b> · SpO2 <b>{emp.doctorSpo2 || emp.nurseSpo2 || "–"}</b> · Ht{" "}
        <b>{emp.heightCm || "–"}</b> cm · Wt <b>{emp.weightKg || "–"}</b> kg · BMI <b>{emp.bmi || "–"}</b>
        {emp.doctorVitalsRewritten ? <span className="ml-1 text-[10px] text-amber-700">(re-measured by doctor)</span> : null}
        <button type="button" onClick={() => setShowEdit((v) => !v)} className="ml-2 text-[10px] font-bold text-[#008C8C] underline">
          {showEdit ? "Close edit" : "Edit"}
        </button>
        {showEdit && (
          <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <input placeholder="BP Sys" value={editBpSys} onChange={(e) => setEditBpSys(e.target.value)} className="px-2 py-1 border rounded" />
            <input placeholder="BP Dia" value={editBpDia} onChange={(e) => setEditBpDia(e.target.value)} className="px-2 py-1 border rounded" />
            <input placeholder="Pulse" value={editPulse} onChange={(e) => setEditPulse(e.target.value)} className="px-2 py-1 border rounded" />
            <input placeholder="Blood Group" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="px-2 py-1 border rounded" />
            <input placeholder="Past History" value={pastHistory} onChange={(e) => setPastHistory(e.target.value)} className="col-span-2 px-2 py-1 border rounded" />
            <input placeholder="Co-Morbidities" value={coMorbidities} onChange={(e) => setCoMorbidities(e.target.value)} className="col-span-2 px-2 py-1 border rounded" />
            <button type="button" onClick={handleSaveDoctorEdits} className="col-span-2 sm:col-span-4 py-1 rounded bg-[#008C8C] text-white font-bold">
              Save edits (logged)
            </button>
          </div>
        )}
      </Block>
      {showVision && (
        <Block desk={isDesktop} title="Vision" summary={`${emp.nurseVisionDistanceRight || "–"} · ${emp.nurseVisionDistanceLeft || "–"}`}>
          Distance R <b>{emp.nurseVisionDistanceRight || "–"}</b> L <b>{emp.nurseVisionDistanceLeft || "–"}</b> · Near R <b>{emp.nurseVisionNearRight || "–"}</b> L{" "}
          <b>{emp.nurseVisionNearLeft || "–"}</b> · Colour <b>{emp.nurseColorVision || "Not tested"}</b>
        </Block>
      )}
      <Block desk={isDesktop} title="History" alert={Boolean(fx?.hasComorbidities)} summary={fx?.hasComorbidities ? "Co-morbidity ⚠" : fx ? "No co-morbidity" : "Not recorded"}>
        {fx ? (
          <>
            <div>
              <b>Past:</b> {(fx.pastHistory || []).map((p: { item: string; note?: string }) => (p.note ? `${p.item}: ${p.note}` : p.item)).join("; ") || "Not recorded"}
            </div>
            <div>
              <b>Complaints:</b> {fx.presentComplaints || "Not recorded"}
            </div>
            <div className={fx.hasComorbidities ? "font-bold text-rose-700" : ""}>
              <b>Co-morbidities:</b>{" "}
              {fx.hasComorbidities
                ? (fx.comorbidities || []).map((c: { name: string; medicine: string; durationValue: number; durationUnit: string }) => `${c.name} (${c.medicine}, ${c.durationValue} ${c.durationUnit})`).join("; ")
                : fx.hasComorbidities === false
                ? "None"
                : "Not recorded"}
            </div>
          </>
        ) : (
          <span className="text-slate-500">Field doctor has not examined yet.</span>
        )}
      </Block>
      <Block desk={isDesktop} title="Exam" summary={fx ? (tplFx.size ? `${tplFx.size} left as template` : "Recorded") : "Not examined"}>
        {fx ? (
          <span className="leading-relaxed">
            {EXAM.map(([label, val], i) => (
              <span key={label} className="mr-2">
                <span className="text-slate-500">{label}:</span>{" "}
                <span className={tplFx.has(EXAM_KEYS[i]) ? "bg-amber-100 text-amber-900 px-0.5 rounded" : ""} title={tplFx.has(EXAM_KEYS[i]) ? "Saved as the template text (not changed by the doctor)" : undefined}>
                  {val || "–"}
                </span>
              </span>
            ))}
            {fx.clinicalRemarks && <div className="mt-0.5"><b>Notes:</b> {fx.clinicalRemarks}</div>}
          </span>
        ) : (
          <span className="text-slate-500">Not examined</span>
        )}
      </Block>
      {showLab && (
        <Block desk={isDesktop}
          title="Lab"
          alert={Boolean(labDiag?.isAbnormal)}
          summary={labDiag ? (labDiag.isAbnormal ? "Abnormal ⚠" : "Normal") : "Not done"}
        >
          {labDiag ? (
            <>
              <span className="inline-flex flex-wrap gap-x-3 gap-y-0.5">
                {filledLabEntries.map(([key, val]) => {
                  const alias = aliases.find((a) => a.canonicalKey === labKey(key));
                  const abnormal = (labDiag.abnormalKeys ?? []).includes(key) || isParamAbnormal(String(val), alias, gender);
                  return (
                    <span key={key} className={abnormal ? "font-black text-rose-700" : ""}>
                      <span className="text-slate-500 font-normal">{alias?.displayLabel || key}</span> {String(val)}
                      {displayUnit(labKey(key), String(val), alias?.unit) ? <span className="text-[10px] text-slate-400"> {displayUnit(labKey(key), String(val), alias?.unit)}</span> : null}
                      {abnormal ? " *" : ""}
                    </span>
                  );
                })}
              </span>
              {urineLine && <div className={urineLine === "Normal" ? "" : "font-bold text-rose-700"}>Urine R/M: {urineLine}</div>}
              {(dossier.labExtraTests?.length ?? 0) > 0 && <div className="text-[10px] font-bold text-amber-700">Extra (not in package): {dossier.labExtraTests.join(", ")}</div>}
              {labDiag.identityMismatch && <div className="text-[10px] font-bold text-rose-700">⚠ Report name/UHID mismatch flagged by the lab</div>}
              <FileLinks d={labDiag} />
            </>
          ) : (
            <span className="text-amber-700 font-semibold">Lab result not entered yet</span>
          )}
        </Block>
      )}
      {shownDiag.map(({ station, label, desk }) => {
        const d = latestByStation.get(station);
        const text = d && desk ? deskResultText(desk, d) : d?.findingsSummary;
        return (
          <Block desk={isDesktop} key={station} title={label} alert={Boolean(d?.isAbnormal)} summary={!d ? "Not done" : d.reportStatus === "REPORT_PENDING" ? "Report pending" : d.isAbnormal ? "Abnormal ⚠" : text}>
            {!d ? (
              <span className="text-slate-500">Not done</span>
            ) : d.reportStatus === "REPORT_PENDING" ? (
              <span className="font-bold text-amber-700">Test done – report not attached yet</span>
            ) : (
              <span>
                <span className={d.isAbnormal ? "font-bold text-rose-700" : ""}>{text}</span>{" "}
                {((d.templateFields as string[] | undefined) || []).length > 0 && <span className="text-[10px] text-amber-700">(template text)</span>}{" "}
                <FileLinks d={d} />
              </span>
            )}
            {!contractedStations.has(station) && <span className="ml-1 text-[10px] font-bold text-amber-700">not in package</span>}
          </Block>
        );
      })}
      {(dossier.specialistSignoffs?.length ?? 0) > 0 && (
        <Block desk={isDesktop} title="Specialists" alert={specialistPending.length > 0} summary={specialistPending.length ? `${specialistPending.length} waiting` : "All signed ✓"}>
          <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
            {dossier.specialistSignoffs.map((x) => (
              <span key={x.station}>
                <span className="text-slate-500">{x.station.replace(/_/g, " ")}:</span>{" "}
                {x.signed ? (
                  <a href={x.signedFileId ? fileUrl(x.signedFileId) : "#"} target="_blank" rel="noreferrer" className="font-bold text-emerald-700 underline">
                    Signed ✓ (open signed copy)
                  </a>
                ) : (
                  <span className="font-bold text-amber-700">Waiting for {x.specialty}</span>
                )}
              </span>
            ))}
          </span>
        </Block>
      )}
      <div className="pt-2">
        <button type="button" onClick={() => setShowHistory((v) => !v)} className="text-[11px] font-bold text-[#008C8C] underline">
          {showHistory ? "Hide previous visits" : "Previous visits ▸"}
        </button>
        {showHistory && selectedEmp && <PreviousVisitsPanel employeeId={selectedEmp.id} />}
      </div>
    </div>
  );

  const header = selectedEmp && (
    <div className="p-2.5 rounded-xl bg-[#002642] text-white text-xs">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-sm font-black">{selectedEmp.fullName}</span>
        <span className="font-mono text-teal-200">{selectedEmp.uhid}</span>
      </div>
      <div className="text-slate-300">
        {[emp?.gender, emp?.age ? `${emp.age} y` : null, selectedEmp.empCode, selectedEmp.agencyName || "Direct Payroll"].filter(Boolean).join(" · ")}
      </div>
      {dossier && (
        <div className="text-slate-300">
          Exam {printDate(dossier.certificate.examinationDate)} · Valid till {printDate(dossier.certificate.validTill)} ({dossier.certificate.validityMonths} m)
        </div>
      )}
      {fx?.hasComorbidities && <div className="mt-0.5 font-bold text-rose-300">⚠ Co-morbidity – see History</div>}
    </div>
  );

  const remarksPanel = selectedEmp && (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">Remarks</span>
        <button type="button" onClick={fillAllNormal} disabled={!dossier || Boolean(signer)} className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40" title="Shortcut: A">
          ✓ All Normal <kbd className="ml-1 text-[9px] opacity-80">A</kbd>
        </button>
      </div>
      {allNormalNote && <div className="text-[10px] text-slate-600">{allNormalNote}</div>}
      <TemplateBanner count={tpl.templated.length} onConfirmAll={tpl.confirmAll} />
      {REMARKS.filter((r) => r.show).map((r) => (
        <label key={r.key} className="grid grid-cols-[78px_1fr] items-center gap-1.5">
          <span className="text-slate-600 font-semibold truncate">
            {r.label}
            {remarkStatus[r.key] === "abnormal" && <span className="text-rose-600"> ⚠</span>}
          </span>
          <span className="flex items-center gap-1">
            <input
              type="text"
              value={r.value}
              disabled={Boolean(signer)}
              placeholder={remarkStatus[r.key] === "not done" ? "not done" : remarkStatus[r.key] === "pending" ? "report pending" : ""}
              onChange={(e) => {
                tpl.touch(r.key);
                r.set(e.target.value);
              }}
              className={`w-full px-2 py-1 border border-slate-300 rounded-lg ${templateInputClass(tpl.isTemplated(r.key))}`}
            />
            <TemplateNote on={tpl.isTemplated(r.key)} onConfirm={() => tpl.touch(r.key)} />
          </span>
        </label>
      ))}
      <div className="pt-1">
        <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">
          Conclusion / Advice {fitnessStatus && fitnessStatus !== "FIT" && <span className="text-rose-600">* required</span>}
        </span>
        <textarea
          rows={2}
          value={adviceSummary}
          disabled={Boolean(signer)}
          onChange={(e) => setAdviceSummary(e.target.value)}
          placeholder="Reason for condition / follow-up / unfit, or advice"
          className="w-full px-2 py-1 border border-slate-300 rounded-lg"
        />
      </div>
      {fitnessStatus === "TEMPORARILY_UNFIT_FOLLOW_UP" && (
        <label className="flex items-center gap-2">
          <span className="font-semibold text-slate-600">Follow-up date *</span>
          <input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} className="px-2 py-1 border rounded-lg" />
        </label>
      )}
      {dossier?.hideJudgementOnReports && <div className="text-[10px] text-slate-500">This client&apos;s reports hide the fitness judgement &amp; remarks.</div>}
    </div>
  );

  const fitnessButtons = (compact: boolean) => (
    <div className={`grid grid-cols-4 gap-1.5 ${compact ? "" : "sm:grid-cols-2"}`}>
      {FITNESS.map((f) => (
        <button
          key={f.value}
          type="button"
          disabled={Boolean(signer)}
          onClick={() => setFitnessStatus(f.value)}
          title={`Shortcut: ${f.key}`}
          className={`py-2 rounded-lg border-2 text-[11px] font-black ${fitnessStatus === f.value ? f.on : "border-slate-200 bg-white text-slate-700"} disabled:opacity-50`}
        >
          {compact ? f.short : f.label}
          {!compact && <kbd className="ml-1 text-[9px] opacity-70">{f.key}</kbd>}
        </button>
      ))}
    </div>
  );

  const signBlock = (compact: boolean) =>
    selectedEmp && (
      <div className="space-y-1.5 text-xs">
        {pendingCount && (
          <div className="px-2 py-1.5 rounded-lg bg-amber-50 border border-amber-300 font-bold text-amber-900">
            Cannot sign yet:{" "}
            {(selectedWaiting.length
              ? selectedWaiting
              : [
                  ...(dossier?.pendingReports ?? []).map((s: string) => `${s.replace(/_/g, " ")} report pending`),
                  ...specialistPending.map((x) => `waiting for ${x.specialty} (${x.station.replace(/_/g, " ")})`),
                ]
            ).join(", ")}
            .
            {selectedEmp && selectedCampId && (
              <div className="mt-1">
                <LabNotProcessedButton key={selectedEmp.id} employeeId={selectedEmp.id} campId={selectedCampId} compact onChanged={() => void loadWaiting()} />
              </div>
            )}
          </div>
        )}
        {signer ? (
          <div className="space-y-1">
            <div className="px-2 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
              ✓ Signed {fitnessStatus.replace(/_/g, " ")} by {signer.name}
            </div>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => goNext()} className="flex-1 py-2 rounded-lg bg-[#002642] text-white font-bold">
                Next patient ▶
              </button>
              <button type="button" onClick={handleRequestReopen} className="px-2 py-2 rounded-lg border border-amber-300 text-amber-900 font-bold">
                Request reopen
              </button>
            </div>
          </div>
        ) : (
          <>
            {!compact && (
              <div className="flex items-center justify-between text-[11px]">
                {mySignatureId ? (
                  <span className="text-emerald-700 font-semibold">Signature approved ✓{myPendingSignatureId ? " (new one pending)" : ""}</span>
                ) : myPendingSignatureId ? (
                  <span className="text-amber-700 font-bold">Signature waiting for approval</span>
                ) : (
                  <span className="text-rose-700 font-bold">No signature saved</span>
                )}
                <button type="button" onClick={() => setShowSignatureDialog(true)} className="underline text-[#008C8C] font-semibold">
                  My signature
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => handleSign()}
              disabled={!canSign}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black disabled:opacity-40"
              title="Shortcut: Ctrl+Enter"
            >
              {isSubmitting ? "Signing..." : "SIGN & NEXT ▶"} {!compact && <kbd className="ml-1 text-[9px] opacity-80">Ctrl+Enter</kbd>}
            </button>
          </>
        )}
        {!compact && (
          <>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setShowReportModal(true)} disabled={!dossier} className="flex-1 py-1.5 rounded-lg border border-slate-300 font-semibold text-[#002642] flex items-center justify-center gap-1 disabled:opacity-40">
              <Printer className="w-3.5 h-3.5" /> Preview
            </button>
            <a
              href={`/print/summary?camp=${encodeURIComponent(selectedCampId)}&ids=${encodeURIComponent(selectedEmp.id)}&lh=1`}
              target="_blank"
              rel="noreferrer"
              className="flex-1 py-1.5 rounded-lg bg-[#002642] text-white font-semibold flex items-center justify-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" /> Summary
            </a>
            <a
              href={`/print/card?camp=${encodeURIComponent(selectedCampId)}&ids=${encodeURIComponent(selectedEmp.id)}&layout=a4`}
              target="_blank"
              rel="noreferrer"
              className="flex-1 py-1.5 rounded-lg bg-[#0e8f8a] text-white font-semibold flex items-center justify-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" /> Card
            </a>
          </div>
          {signer && (
            <a
              href={`/api/reports/employee-pdf?camp=${encodeURIComponent(selectedCampId)}&employee=${encodeURIComponent(selectedEmp.id)}`}
              className="block w-full py-1.5 rounded-lg border border-indigo-300 text-indigo-800 font-semibold text-center"
            >
              Download full PDF (summary + all reports)
            </a>
          )}
          </>
        )}
      </div>
    );

  const queueList = (
    <div className="flex flex-col min-h-0 h-full">
      <select value={selectedCampId} onChange={(e) => setSelectedCampId(e.target.value)} className="mb-1.5 w-full px-2 py-1 border border-slate-300 rounded-lg text-[11px] font-bold bg-white">
        {camps.map((c) => (
          <option key={c.id} value={c.id}>
            [{c.clientName}] {c.name}
          </option>
        ))}
      </select>
      <div className="relative mb-1.5">
        <Search className="w-3 h-3 absolute left-2 top-2 text-slate-400" />
        <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search name / UHID" className="w-full pl-6 pr-2 py-1 border border-slate-300 rounded-lg text-[11px]" />
      </div>
      <div className="grid grid-cols-2 gap-1 mb-1.5 text-[10px] font-bold">
        {(["todo", "pending", "done", "all"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setQueueTab(t)}
            title={t === "pending" ? "Cannot be signed yet: report not attached, specialist not signed, lab incomplete or a test not done" : undefined}
            className={`py-1 rounded ${queueTab === t ? (t === "pending" ? "bg-amber-600 text-white" : "bg-[#002642] text-white") : t === "pending" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-600"}`}
          >
            {t === "todo"
              ? `To sign ${waiting ? todoCount : "…"}`
              : t === "pending"
                ? `Reports pending ${waiting ? pendingListCount : "…"}`
                : t === "done"
                  ? `Signed ${doneCount}`
                  : "All"}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1">
        {visibleQueue.map((q) => (
          <button
            key={q.id}
            type="button"
            onClick={() => {
              setSelectedEmp(q);
              setShowQueue(false);
            }}
            className={`w-full text-left px-2 py-1.5 rounded-lg border text-[11px] ${selectedEmp?.id === q.id ? "border-[#008C8C] bg-teal-50" : "border-slate-200 bg-white"}`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-bold text-[#002642] truncate">{q.fullName}</span>
              <span className={q.isSigned ? "text-emerald-600" : "text-slate-300"}>{q.isSigned ? "✓" : "○"}</span>
            </div>
            <div className="font-mono text-[10px] text-teal-700 truncate">{q.uhid}</div>
            {isWaiting(q) && <div className="text-[10px] text-amber-800 leading-snug">{waiting![q.id].join(" · ")}</div>}
            {!q.isSigned && !isWaiting(q) && blanks[q.id]?.length ? <div className="text-[10px] text-slate-500 leading-snug">Signing with blanks: {blanks[q.id].join(", ")}</div> : null}
          </button>
        ))}
        {visibleQueue.length === 0 && <div className="text-[11px] text-slate-400 text-center py-4">No patients</div>}
      </div>
    </div>
  );

  return (
    <div className={isDesktop ? "h-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden" : "min-h-screen bg-slate-50 text-slate-900 pb-36"}>
      {/* Top bar */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 bg-white border-b border-slate-200">
        <div className="flex items-center gap-2 min-w-0">
          {isDesktop ? (
            <BackButton fallbackHref="/admin" label="Back" />
          ) : (
            <button type="button" onClick={() => setShowQueue(true)} className="px-2.5 py-1.5 rounded-lg bg-[#002642] text-white text-xs font-bold">
              ☰ Queue ({todoCount})
            </button>
          )}
          <h1 className="text-sm font-black text-[#002642] truncate">Office Doctor Sign-Off</h1>
          {selectedCampId && (
            <button type="button" onClick={() => setShowOneClick(true)} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold whitespace-nowrap" title="Sign every normal employee FIT in one click">
              Sign normal reports
            </button>
          )}
          {selectedCampId && isDesktop && <ReportFollowsButton key={selectedCampId} campId={selectedCampId} />}
          {selectedCampId && <FinalLabReviewButton key={`fl-${selectedCampId}`} campId={selectedCampId} />}
        </div>
        <div className="flex items-center gap-1.5 text-[11px]">
          <button type="button" onClick={() => goStep(-1)} className="px-2 py-1 border rounded-lg" title="Previous patient (↑)">◀</button>
          <button type="button" onClick={() => goStep(1)} className="px-2 py-1 border rounded-lg" title="Next patient (↓)">▶</button>
          {isDesktop && (
            <>
              <button type="button" onClick={() => setShowSignatureDialog(true)} className="px-2 py-1 border rounded-lg font-semibold">My signature</button>
              <a href="/templates" className="px-2 py-1 border rounded-lg font-semibold">Templates</a>
              <span className="hidden xl:inline text-slate-400">Keys: F C R U · A · Ctrl+Enter · ↑↓</span>
            </>
          )}
        </div>
      </div>

      {isDesktop ? (
        <div className="flex-1 min-h-0 grid grid-cols-[200px_1fr_320px] xl:grid-cols-[230px_1fr_360px] gap-2 p-2">
          <aside className="min-h-0 bg-white border border-slate-200 rounded-xl p-2 flex flex-col">{queueList}</aside>
          <main className="min-h-0 bg-white border border-slate-200 rounded-xl p-2 flex flex-col">
            {selectedEmp ? (
              <>
                {header}
                <div className="flex-1 min-h-0 overflow-y-auto pt-1">{dossier ? results : <div className="p-6 text-center text-xs text-slate-400">Loading…</div>}</div>
              </>
            ) : (
              <div className="m-auto text-xs text-slate-400">Select a patient from the queue.</div>
            )}
          </main>
          <section className="min-h-0 bg-white border border-slate-200 rounded-xl p-2 flex flex-col gap-2">
            <div className="flex-1 min-h-0 overflow-y-auto">{remarksPanel}</div>
            {selectedEmp && (
              <div className="shrink-0 space-y-2 border-t border-slate-100 pt-2">
                <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">Fitness</span>
                {fitnessButtons(false)}
                {signBlock(false)}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="p-2 space-y-2">
          {selectedEmp ? (
            <>
              {header}
              {dossier ? results : <div className="p-6 text-center text-xs text-slate-400">Loading…</div>}
              <div className="bg-white border border-slate-200 rounded-xl p-2">{remarksPanel}</div>
              <div className="flex gap-2 text-xs">
                <a href={`/print/summary?camp=${encodeURIComponent(selectedCampId)}&ids=${encodeURIComponent(selectedEmp.id)}&lh=1`} target="_blank" rel="noreferrer" className="flex-1 py-2 rounded-lg border border-slate-300 font-semibold text-center">Print summary</a>
                <a href={`/print/card?camp=${encodeURIComponent(selectedCampId)}&ids=${encodeURIComponent(selectedEmp.id)}&layout=a4`} target="_blank" rel="noreferrer" className="flex-1 py-2 rounded-lg border border-slate-300 font-semibold text-center">Print card</a>
                <button type="button" onClick={() => setShowSignatureDialog(true)} className="flex-1 py-2 rounded-lg border border-slate-300 font-semibold">
                  My signature {mySignatureId ? "✓" : myPendingSignatureId ? "(pending approval)" : "(not saved)"}
                </button>
              </div>
            </>
          ) : (
            <div className="p-8 text-center text-xs text-slate-400">Tap ☰ Queue to choose a patient.</div>
          )}
          {/* Fixed thumb bar */}
          {selectedEmp && (
            <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 p-2 space-y-1.5 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
              {fitnessButtons(true)}
              {signBlock(true)}
            </div>
          )}
          {/* Slide-in queue */}
          {showQueue && (
            <div className="fixed inset-0 z-50 flex">
              <div className="w-[85%] max-w-sm h-full bg-white p-2 flex flex-col">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-black text-[#002642]">Patients</span>
                  <button type="button" onClick={() => setShowQueue(false)} className="px-2 py-1 border rounded-lg text-xs">Close</button>
                </div>
                {queueList}
              </div>
              <button type="button" aria-label="Close queue" onClick={() => setShowQueue(false)} className="flex-1 bg-black/40" />
            </div>
          )}
        </div>
      )}

      {showOneClick && selectedCampId && (
        <OneClickSignPanel
          campId={selectedCampId}
          onClose={() => setShowOneClick(false)}
          onSigned={() => {
            void loadList();
            void loadWaiting();
          }}
          onOpenPatient={(id) => {
            const q = employees.find((x) => x.id === id);
            if (q) setSelectedEmp(q);
          }}
        />
      )}

      {showSignatureDialog && (
        <MySignatureDialog
          currentFileId={mySignatureId}
          pendingFileId={myPendingSignatureId}
          onClose={() => setShowSignatureDialog(false)}
          onSaved={(id) => {
            setMyPendingSignatureId(id);
            setShowSignatureDialog(false);
            alert("Signature sent to Super Admin for approval.");
          }}
        />
      )}

      {/* Printable Dynamic Medical Examination Report Modal */}
      {showReportModal && dossier?.employee && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white max-w-3xl w-full p-8 rounded-xl shadow-2xl space-y-4 text-xs text-slate-900">
            <div className="flex justify-between items-center print:hidden border-b pb-3">
              <span className="font-bold text-sm text-[#002642]">Medical Examination Report (A4 Print Preview)</span>
              <div className="flex space-x-2">
                <button onClick={() => window.print()} className="px-4 py-1.5 bg-[#002642] text-white rounded-lg font-bold flex items-center space-x-1">
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Report</span>
                </button>
                <button onClick={() => setShowReportModal(false)} className="p-1.5 border rounded-lg">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Letterhead Top Spacer */}
            <div className="pt-8">
              <table className="w-full border-collapse border border-slate-800 text-[11px]">
                <tbody>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold w-1/4">Medical Exam Date :</td>
                    <td className="border border-slate-800 p-1.5 w-1/4">{printDate(dossier.certificate.examinationDate)}</td>
                    <td className="border border-slate-800 p-1.5 font-semibold w-1/4">Valid Till :</td>
                    <td className="border border-slate-800 p-1.5 w-1/4">
                      {printDate(dossier.certificate.validTill)} ({dossier.certificate.validityMonths} months)
                      {dossier.certificate.provisional && <span className="text-[9px] text-slate-500 print:hidden"> – fixed at sign-off</span>}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold">Serial No :</td>
                    <td className="border border-slate-800 p-1.5 font-mono" colSpan={3}>{dossier.employee.uhid}</td>
                  </tr>
                  {/* Client settings: names left off the client's copy; the row closes up when both are hidden. */}
                  {!(dossier.reportOptions.hideClientName && dossier.reportOptions.hideAgencyName) && (
                    <tr>
                      {!dossier.reportOptions.hideClientName && (
                        <>
                          <td className="border border-slate-800 p-1.5 font-semibold">Client Name :</td>
                          <td className="border border-slate-800 p-1.5" colSpan={dossier.reportOptions.hideAgencyName ? 3 : 1}>
                            {dossier.reportOptions.clientName || activeCamp?.clientName || "-"}
                          </td>
                        </>
                      )}
                      {!dossier.reportOptions.hideAgencyName && (
                        <>
                          <td className="border border-slate-800 p-1.5 font-semibold">Agency :</td>
                          <td className="border border-slate-800 p-1.5" colSpan={dossier.reportOptions.hideClientName ? 3 : 1}>{dossier.agencyName}</td>
                        </>
                      )}
                    </tr>
                  )}
                </tbody>
              </table>

              <h2 className="text-center font-black text-sm underline my-3">{content.texts.summaryTitle}</h2>

              <table className="w-full border-collapse border border-slate-800 text-[11px]">
                <tbody>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold">Name :</td>
                    <td className="border border-slate-800 p-1.5 font-bold" colSpan={2}>{dossier.employee.fullName}</td>
                    <td className="border border-slate-800 p-1.5"><strong>Age:</strong> {dossier.employee.age} Y</td>
                    <td className="border border-slate-800 p-1.5"><strong>Sex:</strong> {dossier.employee.gender}</td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold">Emp Code :</td>
                    <td className="border border-slate-800 p-1.5">{dossier.employee.empCode}</td>
                    <td className="border border-slate-800 p-1.5 font-semibold">Dept / Desig :</td>
                    <td className="border border-slate-800 p-1.5" colSpan={2}>
                      {dossier.employee.department || "-"} / {dossier.employee.designation || "-"}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold">Height :</td>
                    <td className="border border-slate-800 p-1.5">{dossier.employee.heightCm || "-"} cm</td>
                    <td className="border border-slate-800 p-1.5"><strong>Weight:</strong> {dossier.employee.weightKg || "-"} kg</td>
                    <td className="border border-slate-800 p-1.5" colSpan={2}><strong>BMI:</strong> {dossier.employee.bmi || "-"} kg/m²</td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold">Past History :</td>
                    <td className="border border-slate-800 p-1.5" colSpan={4}>{pastHistory || "Not recorded"}</td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold">Co-Morbidities :</td>
                    <td className="border border-slate-800 p-1.5" colSpan={4}>{coMorbidities || "Not recorded"}</td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 p-1.5 font-semibold">Eyes (R / L / Color) :</td>
                    <td className="border border-slate-800 p-1.5" colSpan={2}>
                      R: {dossier.employee.nurseVisionDistanceRight || "Not tested"} | L: {dossier.employee.nurseVisionDistanceLeft || "Not tested"} | {dossier.employee.nurseColorVision || "Not tested"}
                    </td>
                    <td className="border border-slate-800 p-1.5 font-semibold">Vitals (HR / SpO2 / BP) :</td>
                    <td className="border border-slate-800 p-1.5">
                      {editPulse || "-"} bpm | {editSpo2 || "-"}% | {editBpSys || "-"}/{editBpDia || "-"}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="grid grid-cols-2 border border-t-0 border-slate-800 text-[11px]">
                <div className="border-r border-slate-800">
                  <div className="p-1.5 font-bold text-center border-b border-slate-800 bg-slate-100">Physical Examination</div>
                  <div className="p-1.5 border-b border-slate-300"><strong>ENT:</strong> {dossier.fieldExam?.entFinding || "Not examined"}</div>
                  <div className="p-1.5 border-b border-slate-300"><strong>Oral:</strong> {dossier.fieldExam?.oralFinding || "Not examined"}</div>
                  <div className="p-1.5 border-b border-slate-300"><strong>Head & Neck:</strong> {dossier.fieldExam?.headNeckFinding || "Not examined"}</div>
                  <div className="p-1.5 border-b border-slate-300"><strong>Lungs & Chest:</strong> {dossier.fieldExam?.rsFinding || "Not examined"}</div>
                  <div className="p-1.5 border-b border-slate-300"><strong>CardioVascular:</strong> {dossier.fieldExam?.cvsFinding || "Not examined"}</div>
                  <div className="p-1.5 border-b border-slate-300"><strong>Skin & Varicose:</strong> {dossier.fieldExam?.skinInspection || "Not examined"}</div>
                  <div className="p-2 font-black text-xs">Blood Group : {bloodGroup || "-"}</div>
                </div>

                <div>
                  <div className="p-1.5 font-bold text-center border-b border-slate-800 bg-slate-100">Pathology / Lab Investigation</div>
                  {filledLabEntries.map(([key, val]) => {
                    const alias = aliases.find((a) => a.canonicalKey === labKey(key));
                    const label = alias?.displayLabel || key.toUpperCase();
                    const abnormal = (labDiag?.abnormalKeys ?? []).includes(key) || isParamAbnormal(String(val), alias, gender);
                    return (
                      <div key={key} className="p-1.5 border-b border-slate-300 flex justify-between gap-2">
                        <span>{label}:</span>
                        <span className={abnormal ? "font-black text-slate-950 underline" : "font-normal text-slate-800"}>
                          {String(val)} {displayUnit(String(key), String(val), alias?.unit)}
                        </span>
                      </div>
                    );
                  })}
                  {urineLine && (
                    <div className="p-1.5 border-b border-slate-300 flex justify-between gap-2">
                      <span>Urine R/M:</span>
                      <span className={urineLine === "Normal" ? "font-normal text-slate-800" : "font-black text-slate-950 underline"}>{urineLine}</span>
                    </div>
                  )}
                  {(dossier.labExtraTests?.length ?? 0) > 0 && (
                    <div className="p-1.5 border-b border-slate-300 text-[10px] font-bold">
                      Extra (not in package): {dossier.labExtraTests.join(", ")}
                    </div>
                  )}
                  {filledLabEntries.length === 0 && !urineLine && (
                    <div className="p-2 text-slate-500 italic">No pathology results recorded.</div>
                  )}
                </div>
              </div>

              {nonLabDiagnostics.length > 0 && (
                <div className="border border-t-0 border-slate-800 text-[11px]">
                  <div className="p-1.5 font-bold bg-slate-100 border-b border-slate-800">
                    Diagnostic Investigations
                  </div>
                  {nonLabDiagnostics.map((diag) => (
                    <div key={diag.id} className="p-1.5 border-b border-slate-300 last:border-b-0 flex justify-between gap-3">
                      <span className="font-semibold">{diag.station.replace(/_/g, " ")}:</span>
                      <span className={diag.isAbnormal ? "font-black text-slate-950" : "font-normal text-slate-800"}>
                        {diag.findingsSummary}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="border border-t-0 border-slate-800 p-2 flex justify-between items-center text-[11px]">
                <div>
                  {dossier.hideJudgementOnReports ? (
                    // Client setting: the client's copy leaves out the judgement and remarks (no gap).
                    <div className="text-[10px] italic text-slate-500 print:hidden">
                      Fitness judgement &amp; remarks are recorded but hidden on this client&apos;s reports (client setting).
                    </div>
                  ) : (
                    <>
                      <strong>Conclusion / Remark:</strong>{" "}
                      <span className="font-bold uppercase">{fitnessStatus ? fitnessStatus.replace(/_/g, " ") : "NOT DETERMINED"}</span>
                      {adviceSummary ? ` — ${adviceSummary}` : ""}
                    </>
                  )}
                  <div className="mt-1">
                    <strong>Examining / Certifying Doctor:</strong>{" "}
                    {signer ? `${signer.name} — Reg. No. ${signer.regNo}` : "Not yet signed"}
                  </div>
                </div>
                {/* Saved signature of the signing doctor (opened on demand, private). */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {dossier.review?.signatureFileId && <img src={fileUrl(dossier.review.signatureFileId)} alt="Doctor Signature" className="h-10 object-contain" />}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}