// Last Updated: 20-11-2026 17:25 IST
// src/app/doctor/office/page.tsx
"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { getCampsList } from "@/actions/camp-actions";
import { getCampReceptionList } from "@/actions/reception-actions";
import { submitOfficeDoctorReview, requestCorrectionUnlock } from "@/actions/clinical-actions";
import {
  getEmployeeFullDossier,
  officeDoctorUpdateEmployeeData,
  getLabParameterAliases,
} from "@/actions/diagnostic-actions";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Building2,
  Search,
  RotateCcw,
  Printer,
  ShieldCheck,
  Edit3,
  X,
} from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { PreviousVisitsPanel } from "@/components/persons/PreviousVisitsPanel";
import { fileUrl } from "@/lib/upload-client";
import { LEGACY_KEY_ALIASES, isParamAbnormal, isUrineKey, urineSummary } from "@/lib/lab-params";
import { printDate } from "@/lib/validity";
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
type ListEmployee = Awaited<ReturnType<typeof getCampReceptionList>>[number];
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

export default function OfficeDoctorPortal() {
  const [camps, setCamps] = useState<Camp[]>([]);
  const [aliases, setAliases] = useState<LabAlias[]>([]);
  const [selectedCampId, setSelectedCampId] = useState("");
  const [employees, setEmployees] = useState<ListEmployee[]>([]);
  const [selectedEmp, setSelectedEmp] = useState<ListEmployee | null>(null);
  const [dossier, setDossier] = useState<Dossier | null>(null);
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

  // Signature Canvas
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [signatureData, setSignatureData] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    async function load() {
      const [data, aliasList] = await Promise.all([
        getCampsList(),
        getLabParameterAliases(),
      ]);
      setCamps(data);
      setAliases(aliasList);
      if (data.length > 0) setSelectedCampId(data[0].id);
    }
    load();
  }, []);

  const loadList = useCallback(async () => {
    if (!selectedCampId) return;
    const list = await getCampReceptionList(selectedCampId);
    setEmployees(list.filter((e) => e.checkInStatus === "CHECKED_IN"));
  }, [selectedCampId]);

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
      }
    }
    loadDossier();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEmp, selectedCampId]);

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    setIsDrawing(true);
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#002642";
    const rect = canvas.getBoundingClientRect();
    ctx.beginPath();
    ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
    ctx.stroke();
  };

  const stopDrawing = () => {
    if (isDrawing && canvasRef.current) {
      setIsDrawing(false);
      setSignatureData(canvasRef.current.toDataURL("image/png"));
    }
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      setSignatureData(null);
    }
  };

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
      alert("Clinical details updated & logged.");
    } else {
      alert(res.error);
    }
  };

  const handleSubmitSignOff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp) return;

    if (!fitnessStatus) {
      alert("Select a final fitness determination before signing.");
      return;
    }
    if (fitnessStatus !== "FIT" && !adviceSummary.trim()) {
      alert("Remark / Reason is mandatory when selecting Fit with Condition, Follow-Up, or Unfit.");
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
      doctorSignatureUrl: signatureData || undefined,
    });

    setIsSubmitting(false);

    if (res.success) {
      if (res.doctorName) setSigner({ name: res.doctorName, regNo: res.doctorRegNo || "" });
      alert(`Certified as ${fitnessStatus} for ${selectedEmp.fullName}!`);
      setShowReportModal(true);
      loadList();
    } else {
      alert("Error: " + res.error);
    }
  };

  const filtered = employees.filter(
    (e) =>
      e.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.empCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.uhid.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.agencyName && e.agencyName.toLowerCase().includes(searchQuery.toLowerCase()))
  );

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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-6 space-y-5">
      <div className="max-w-7xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-2">
          <BackButton fallbackHref="/admin" label="Back to Dashboard" />
          <a href="/templates" className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[#002642]">
            Edit normal templates
          </a>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h1 className="text-2xl font-black text-[#002642]">Office Doctor Review & Legal Sign-Off</h1>
            <p className="text-xs text-slate-500">
              Review all station reports, attached media, edit clinical details if needed, and issue final fitness.
            </p>
          </div>

          <select
            value={selectedCampId}
            onChange={(e) => setSelectedCampId(e.target.value)}
            className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold"
          >
            {camps.map((c) => (
              <option key={c.id} value={c.id}>
                [{c.clientName}] {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Dossier Queue */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search patient or agency..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-xl text-xs outline-none"
              />
            </div>

            <div className="space-y-2 max-h-[600px] overflow-y-auto">
              {filtered.map((emp) => (
                <div
                  key={emp.id}
                  onClick={() => setSelectedEmp(emp)}
                  className={`p-3 rounded-xl border text-xs cursor-pointer transition space-y-1 ${
                    selectedEmp?.id === emp.id
                      ? "border-[#008C8C] bg-teal-50/50"
                      : "border-slate-200 hover:border-slate-300 bg-white"
                  }`}
                >
                  <div className="font-bold text-[#002642] truncate">{emp.fullName}</div>
                  <div className="text-[11px] font-mono text-teal-700">{emp.uhid}</div>
                  <div className="text-[10px] font-bold text-indigo-700 flex items-center space-x-1">
                    <Building2 className="w-3 h-3" />
                    <span>{emp.agencyName || "Direct Payroll"}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Full Review + Edit + Sign-Off */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
            {selectedEmp ? (
              <>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <div className="font-black text-[#002642] text-sm">{selectedEmp.fullName}</div>
                    <div className="text-slate-500 font-mono">
                      UHID: {selectedEmp.uhid} | Code: {selectedEmp.empCode}
                    </div>
                    <div className="text-indigo-700 font-bold mt-0.5">
                      Agency: {selectedEmp.agencyName || "Direct Payroll"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowReportModal(true)}
                    className="px-3.5 py-1.5 bg-[#002642] hover:bg-[#001e38] text-white rounded-lg font-bold flex items-center space-x-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Preview Report</span>
                  </button>
                </div>

                {/* Phase 2: this person's earlier visits (any client), Vyora doctors only */}
                <PreviousVisitsPanel employeeId={selectedEmp.id} />

                {/* Reception + Nurse + Field Exam + Media Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl">
                    <div className="font-bold text-teal-900">Anthropometry & Vision</div>
                    <div className="mt-1 text-teal-800">
                      Ht: {dossier?.employee?.heightCm || "-"} cm • Wt: {dossier?.employee?.weightKg || "-"} kg • BMI: {dossier?.employee?.bmi || "-"}
                    </div>
                    <div className="text-teal-800">
                      Vision: R {dossier?.employee?.nurseVisionDistanceRight || "-"} / L {dossier?.employee?.nurseVisionDistanceLeft || "-"} ({dossier?.employee?.nurseColorVision || "Not tested"})
                    </div>
                  </div>
                  <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl">
                    <div className="font-bold text-indigo-900">Field Doctor Exam</div>
                    <div className="mt-1 text-indigo-800">
                      CVS: {dossier?.fieldExam?.cvsFinding || "Not examined"} • RS: {dossier?.fieldExam?.rsFinding || "Not examined"}
                    </div>
                    {dossier?.fieldExam && (
                      <div className="mt-1 space-y-0.5 text-indigo-900">
                        <div>
                          <strong>Past history:</strong>{" "}
                          {(dossier.fieldExam.pastHistory || []).map((p: { item: string; note?: string }) => (p.note ? `${p.item}: ${p.note}` : p.item)).join("; ") || "Not recorded"}
                        </div>
                        <div>
                          <strong>Complaints:</strong> {dossier.fieldExam.presentComplaints || "Not recorded"}
                        </div>
                        <div className={dossier.fieldExam.hasComorbidities ? "font-bold text-rose-700" : ""}>
                          <strong>Co-morbidities:</strong>{" "}
                          {dossier.fieldExam.hasComorbidities
                            ? (dossier.fieldExam.comorbidities || [])
                                .map((c: { name: string; medicine: string; durationValue: number; durationUnit: string }) => `${c.name} (${c.medicine}, ${c.durationValue} ${c.durationUnit})`)
                                .join("; ")
                            : dossier.fieldExam.hasComorbidities === false
                            ? "None"
                            : "Not recorded"}
                        </div>
                      </div>
                    )}
                    <div className="text-indigo-800">
                      Kit Barcode: {dossier?.employee?.labKitBarcode || "Not Scanned"}
                    </div>
                  </div>
                </div>

                {/* Uploaded Diagnostic & Lab Media Viewer */}
                {dossier && dossier.diagnostics.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Uploaded Diagnostic Reports & Films ({dossier.diagnostics.length})
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {dossier.diagnostics.map((diag) => (
                        <div key={diag.id} className="p-3 border border-slate-200 rounded-xl text-xs space-y-2">
                          <div className="flex justify-between font-bold text-[#002642]">
                            <span>{diag.station.replace("_", " ")}</span>
                            {diag.isAbnormal && <span className="text-rose-600">ABNORMAL</span>}
                          </div>
                          {diag.reportStatus === "REPORT_PENDING" ? (
                            <div className="font-bold text-amber-700">Test done – report not attached yet</div>
                          ) : (
                            <div className="text-slate-600">{diag.findingsSummary}</div>
                          )}
                          {/* Phase 3A: files open on demand as links (not reloaded every time) */}
                          {Array.isArray(diag.files) && diag.files.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {diag.files.map((f: { id: string; originalName: string }) => (
                                <a
                                  key={f.id}
                                  href={fileUrl(f.id)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="px-2 py-1 rounded-md border border-teal-200 bg-teal-50 font-semibold text-teal-800"
                                >
                                  Open {f.originalName}
                                </a>
                              ))}
                            </div>
                          )}
                          {diag.legacyAttachmentCount > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {Array.from({ length: diag.legacyAttachmentCount }, (_, idx) => (
                                <a
                                  key={idx}
                                  href={`/api/legacy-attachments/${encodeURIComponent(diag.id)}/${idx}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="px-2 py-1 rounded-md border border-slate-300 bg-slate-50 font-semibold text-slate-700"
                                >
                                  Open photo {idx + 1}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Office Doctor Editable Clinical Data */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#002642] flex items-center space-x-1.5">
                      <Edit3 className="w-3.5 h-3.5 text-[#008C8C]" />
                      <span>Office Doctor Clinical Edit (Optional Override)</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveDoctorEdits}
                      className="px-3 py-1 bg-[#008C8C] text-white rounded-lg font-bold"
                    >
                      Save Edits
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <input type="text" placeholder="BP Sys" value={editBpSys} onChange={(e) => setEditBpSys(e.target.value)} className="px-2.5 py-1.5 bg-white border rounded-lg" />
                    <input type="text" placeholder="BP Dia" value={editBpDia} onChange={(e) => setEditBpDia(e.target.value)} className="px-2.5 py-1.5 bg-white border rounded-lg" />
                    <input type="text" placeholder="Pulse" value={editPulse} onChange={(e) => setEditPulse(e.target.value)} className="px-2.5 py-1.5 bg-white border rounded-lg" />
                    <input type="text" placeholder="Blood Group" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="px-2.5 py-1.5 bg-white border rounded-lg" />
                    <input type="text" placeholder="Past History" value={pastHistory} onChange={(e) => setPastHistory(e.target.value)} className="col-span-2 px-2.5 py-1.5 bg-white border rounded-lg" />
                    <input type="text" placeholder="Co-Morbidities" value={coMorbidities} onChange={(e) => setCoMorbidities(e.target.value)} className="col-span-2 px-2.5 py-1.5 bg-white border rounded-lg" />
                  </div>
                </div>

                {/* Sign-Off Form */}
                <form onSubmit={handleSubmitSignOff} className="space-y-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={fillAllNormal}
                      disabled={!dossier}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 disabled:opacity-50"
                    >
                      ✓ All Normal
                    </button>
                    {allNormalNote && <span className="text-slate-600">{allNormalNote}</span>}
                  </div>
                  <TemplateBanner count={tpl.templated.length} onConfirmAll={tpl.confirmAll} />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-medium mb-1">Vitals / Physical Exam Remark</label>
                      <input type="text" value={vitalsRemark} onChange={(e) => { tpl.touch("vitalsRemark"); setVitalsRemark(e.target.value); }} className={`w-full px-3 py-1.5 border border-slate-300 rounded-xl ${templateInputClass(tpl.isTemplated("vitalsRemark"))}`} />
                      <TemplateNote on={tpl.isTemplated("vitalsRemark")} onConfirm={() => tpl.touch("vitalsRemark")} />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Pathology Lab / Blood Remark</label>
                      <input type="text" value={labRemark} onChange={(e) => { tpl.touch("labRemark"); setLabRemark(e.target.value); }} className={`w-full px-3 py-1.5 border border-slate-300 rounded-xl ${templateInputClass(tpl.isTemplated("labRemark"))}`} />
                      <TemplateNote on={tpl.isTemplated("labRemark")} onConfirm={() => tpl.touch("labRemark")} />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Chest X-Ray Remark</label>
                      <input type="text" value={xrayRemark} onChange={(e) => { tpl.touch("xrayRemark"); setXrayRemark(e.target.value); }} className={`w-full px-3 py-1.5 border border-slate-300 rounded-xl ${templateInputClass(tpl.isTemplated("xrayRemark"))}`} />
                      <TemplateNote on={tpl.isTemplated("xrayRemark")} onConfirm={() => tpl.touch("xrayRemark")} />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Spirometry (PFT) Remark</label>
                      <input type="text" value={pftRemark} onChange={(e) => { tpl.touch("pftRemark"); setPftRemark(e.target.value); }} className={`w-full px-3 py-1.5 border border-slate-300 rounded-xl ${templateInputClass(tpl.isTemplated("pftRemark"))}`} />
                      <TemplateNote on={tpl.isTemplated("pftRemark")} onConfirm={() => tpl.touch("pftRemark")} />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-medium mb-1">Audiometry Hearing Remark</label>
                      <input type="text" value={audioRemark} onChange={(e) => { tpl.touch("audioRemark"); setAudioRemark(e.target.value); }} className={`w-full px-3 py-1.5 border border-slate-300 rounded-xl ${templateInputClass(tpl.isTemplated("audioRemark"))}`} />
                      <TemplateNote on={tpl.isTemplated("audioRemark")} onConfirm={() => tpl.touch("audioRemark")} />
                    </div>
                  </div>

                  {/* 4 Conclusion Options */}
                  <div className="space-y-3 pt-3 border-t border-slate-100">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Final Conclusion (Form 32 / Medical Examination Report) *
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <label
                        onClick={() => setFitnessStatus("FIT")}
                        className={`cursor-pointer border-2 rounded-xl p-3 text-center transition ${
                          fitnessStatus === "FIT" ? "border-emerald-600 bg-emerald-50 text-emerald-900" : "border-slate-200"
                        }`}
                      >
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto mb-1" />
                        <span className="text-xs font-bold block">FIT</span>
                      </label>

                      <label
                        onClick={() => setFitnessStatus("FIT_WITH_CONDITION")}
                        className={`cursor-pointer border-2 rounded-xl p-3 text-center transition ${
                          fitnessStatus === "FIT_WITH_CONDITION" ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-200"
                        }`}
                      >
                        <ShieldCheck className="w-5 h-5 text-teal-600 mx-auto mb-1" />
                        <span className="text-xs font-bold block">FIT WITH CONDITION</span>
                      </label>

                      <label
                        onClick={() => setFitnessStatus("TEMPORARILY_UNFIT_FOLLOW_UP")}
                        className={`cursor-pointer border-2 rounded-xl p-3 text-center transition ${
                          fitnessStatus === "TEMPORARILY_UNFIT_FOLLOW_UP" ? "border-amber-600 bg-amber-50 text-amber-900" : "border-slate-200"
                        }`}
                      >
                        <AlertTriangle className="w-5 h-5 text-amber-600 mx-auto mb-1" />
                        <span className="text-xs font-bold block">FOLLOW UP</span>
                      </label>

                      <label
                        onClick={() => setFitnessStatus("UNFIT")}
                        className={`cursor-pointer border-2 rounded-xl p-3 text-center transition ${
                          fitnessStatus === "UNFIT" ? "border-rose-600 bg-rose-50 text-rose-900" : "border-slate-200"
                        }`}
                      >
                        <XCircle className="w-5 h-5 text-rose-600 mx-auto mb-1" />
                        <span className="text-xs font-bold block">UNFIT</span>
                      </label>
                    </div>

                    <div className="text-xs">
                      <label className="block font-bold mb-1">
                        Conclusion / Remark {fitnessStatus !== "FIT" && <span className="text-rose-600">* (Mandatory for this selection)</span>}
                      </label>
                      <textarea
                        rows={2}
                        required={fitnessStatus !== "FIT"}
                        value={adviceSummary}
                        onChange={(e) => setAdviceSummary(e.target.value)}
                        placeholder="State reason for Fit with Condition, Follow Up, or Unfit..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>

                  {/* Signature */}
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-slate-700">Office Doctor Digital Signature</span>
                      <button type="button" onClick={clearSignature} className="text-slate-400 hover:text-slate-600 flex items-center space-x-1">
                        <RotateCcw className="w-3 h-3" />
                        <span>Clear</span>
                      </button>
                    </div>
                    <div className="border border-slate-300 rounded-xl overflow-hidden bg-slate-50">
                      <canvas
                        ref={canvasRef}
                        width={500}
                        height={90}
                        onMouseDown={startDrawing}
                        onMouseMove={draw}
                        onMouseUp={stopDrawing}
                        onMouseLeave={stopDrawing}
                        className="w-full h-20 bg-white cursor-crosshair"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-end gap-3">
                    {dossier && dossier.pendingReports.length > 0 && (
                      <span className="w-full text-xs font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
                        Cannot sign yet: report(s) pending for{" "}
                        {dossier.pendingReports.map((s: string) => s.replace(/_/g, " ")).join(", ")}. Ask the desk to attach them.
                      </span>
                    )}
                    {signer && (
                      <>
                        <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Signed by {signer.name}. Amending requires Super Admin to reopen it.
                        </span>
                        <button
                          type="button"
                          onClick={handleRequestReopen}
                          className="px-4 py-2.5 border border-amber-300 text-amber-900 bg-white hover:bg-amber-50 rounded-xl text-xs font-bold"
                        >
                          Request reopen for amendment
                        </button>
                      </>
                    )}
                    <button
                      type="submit"
                      disabled={isSubmitting || (dossier?.pendingReports.length ?? 0) > 0}
                      className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-md disabled:opacity-40"
                    >
                      {isSubmitting ? "Certifying..." : "Sign & Generate Medical Examination Report"}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <div className="text-center py-20 text-slate-400 text-xs">
                Select a patient from the left queue to conduct office doctor review.
              </div>
            )}
          </div>
        </div>
      </div>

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

              <h2 className="text-center font-black text-sm underline my-3">MEDICAL EXAMINATION REPORT</h2>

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
                          {String(val)} {alias?.unit || ""}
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
                {/* The doctor's drawn signature is an in-page drawing, not a web image, so a plain img is correct. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {signatureData && <img src={signatureData} alt="Doctor Signature" className="h-10 object-contain" />}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}