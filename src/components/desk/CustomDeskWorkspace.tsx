// src/components/desk/CustomDeskWorkspace.tsx
// The working screen of a desk added in Desks & Samples settings: patient queue, Mark as Arrived,
// the desk's own fields, report / photo now or later, findings, Normal / Abnormal.
// Used by /desk (own desk) and, later, as a tab inside an existing desk.
"use client";

import { PersonStrip } from "@/components/shared/PersonStrip";
import { runOrQueue } from "@/lib/save-queue";
import { recheckArrival, DONE_LOCKED_MSG } from "@/lib/desk-recheck";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Camera, CheckCircle2, Lock, Paperclip, Search, Upload } from "lucide-react";
import {
  attachDiagnosticReport,
  getPendingReports,
  getStationQueue,
  getStationRecord,
  markDiagnosticArrived,
  saveDiagnosticResult,
} from "@/actions/diagnostic-actions";
import { requestCorrectionUnlock } from "@/actions/clinical-actions";
import { fileUrl, uploadClinicalFile, type UploadedFile } from "@/lib/upload-client";
import { deskFieldRange, evaluateDeskValues, type CustomDesk, type DeskField } from "@/lib/desks";

type QueueItem = Awaited<ReturnType<typeof getStationQueue>>[number];
type StationRecord = Awaited<ReturnType<typeof getStationRecord>>;

const inputCls = "w-full px-3 py-2.5 lg:py-2 border border-slate-300 rounded-xl text-sm lg:text-xs bg-white";

function FieldInput({ field, value, onChange, disabled }: { field: DeskField; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  if (field.type === "yesno") {
    return (
      <div className="flex gap-2">
        {["Yes", "No"].map((o) => (
          <button
            key={o}
            type="button"
            disabled={disabled}
            onClick={() => onChange(value === o ? "" : o)}
            className={`flex-1 py-2.5 lg:py-2 rounded-xl border text-sm lg:text-xs font-bold ${value === o ? "bg-[#002642] text-white border-[#002642]" : "bg-white border-slate-300 text-slate-700"}`}
          >
            {o}
          </button>
        ))}
      </div>
    );
  }
  if (field.type === "select") {
    return (
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">— choose —</option>
        {(field.options ?? []).map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      type="text"
      inputMode={field.type === "number" ? "decimal" : undefined}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.type === "number" ? deskFieldRange(field) || field.unit || "Number" : ""}
      className={inputCls}
    />
  );
}

export function CustomDeskWorkspace({ desk, campId }: { desk: CustomDesk; campId: string }) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<"waiting" | "done">("waiting");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<QueueItem | null>(null);
  const [record, setRecord] = useState<StationRecord>(null);
  const [recordLoading, setRecordLoading] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [findings, setFindings] = useState("");
  const [isAbnormal, setIsAbnormal] = useState(false);
  const [attached, setAttached] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);

  const loadQueue = async () => {
    try {
    if (!campId) return;
    const [q, pending] = await Promise.all([getStationQueue(campId, desk.code), desk.allowReport ? getPendingReports(campId, desk.code) : Promise.resolve([])]);
    setQueue(q);
    setPendingIds(new Set((pending as { employeeId?: string; id?: string }[]).map((p) => p.employeeId ?? p.id ?? "")));
    return q;
    } catch {
      // No network: keep showing the current list (saves are kept and sent later).
      return undefined;
    }
  };

  useEffect(() => {
    setSelected(null);
    loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId, desk.code]);

  const resetForm = () => {
    setFieldFiles({});
    setValues({});
    setFindings("");
    setIsAbnormal(false);
    setAttached([]);
    setRecord(null);
  };

  const open = async (emp: QueueItem) => {
    setSelected(emp);
    resetForm();
    setBanner(null);
    if (emp.checklistStatus === "COMPLETED") {
      // Show "Loading" (not empty dashes) until the saved result arrives.
      setRecordLoading(true);
      setRecord(await getStationRecord(emp.employeeId, campId, desk.code));
      setRecordLoading(false);
    }
  };

  const live = useMemo(() => evaluateDeskValues(desk, values), [desk, values]);
  const isArrived = selected?.arrivalStatus === "ARRIVED";
  const isDone = selected?.checklistStatus === "COMPLETED";

  const waiting = queue.filter((e) => e.checklistStatus !== "COMPLETED");
  const done = queue.filter((e) => e.checklistStatus === "COMPLETED");
  const list = (tab === "waiting" ? waiting : done).filter((e) => {
    const q = search.trim().toLowerCase();
    return !q || e.fullName.toLowerCase().includes(q) || e.uhid.toLowerCase().includes(q) || (e.empCode ?? "").toLowerCase().includes(q);
  });

  // 04-12-2026: named upload fields ("Dental photo", "Signed consent") keep their own files; null = the desk's report
  const [fieldFiles, setFieldFiles] = useState<Record<string, UploadedFile[]>>({});
  const uploadTarget = useRef<string | null>(null);
  const pickFor = (target: string | null, camera: boolean) => {
    uploadTarget.current = target;
    (camera ? photoRef : fileRef).current?.click();
  };
  const upload = async (picked: File[]) => {
    if (!selected || !picked.length) return;
    const target = uploadTarget.current;
    setUploading(true);
    try {
      const out: UploadedFile[] = [];
      for (const f of picked) {
        out.push(await uploadClinicalFile(f, { kind: "DIAGNOSTIC_REPORT", station: desk.code, campId, employeeId: selected.employeeId, name: f.name }));
      }
      if (target) {
        setFieldFiles((x) => {
          const list = [...(x[target] ?? []), ...out];
          setValues((v) => ({ ...v, [target]: list.map((f) => f.id).join(",") }));
          return { ...x, [target]: list };
        });
        return;
      }
      setAttached((a) => [...a, ...out]);
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : "Upload failed." });
    } finally {
      setUploading(false);
    }
  };

  const toggleArrived = async () => {
    if (!selected) return;
    const want = selected.arrivalStatus === "ARRIVED" ? "PENDING" : "ARRIVED";
    const res = await runOrQueue<any>("markDiagnosticArrived", [selected.employeeId, campId, desk.code, want], `Mark as arrived – ${selected.fullName}`, { arrivalStatus: want });
    if (!res.success) return setBanner({ ok: false, text: res.error || "Could not update arrival." });
    if (res.queued) return setSelected({ ...selected, arrivalStatus: want });
    const q = await loadQueue();
    const updated = q?.find((x) => x.employeeId === selected.employeeId);
    if (updated) setSelected(updated);
  };

  const save = async (attachLater = false) => {
    if (!selected) return;
    if (!isArrived) {
      const fresh = selected.arrivalStatus === "COMPLETED" ? await recheckArrival("diagnostic", selected.employeeId, campId, desk.code) : null;
      if (fresh !== "ARRIVED") return setBanner({ ok: false, text: fresh === "COMPLETED" ? DONE_LOCKED_MSG : "Click “Mark As Arrived” first." });
      selected.arrivalStatus = "ARRIVED";
    }
    if (live.problems.length) return setBanner({ ok: false, text: live.problems.join(" ") });
    setSaving(true);
    const res = await runOrQueue<any>("saveDiagnosticResult", [{
      employeeId: selected.employeeId,
      campId,
      station: desk.code,
      serviceCode: desk.serviceCode,
      structuredData: values,
      findingsSummary: findings,
      isAbnormal,
      fileIds: attachLater ? [] : attached.map((f) => f.id),
      attachLater,
    }], `${desk.name} – ${selected.fullName}`);
    setSaving(false);
    if (!res.success) return setBanner({ ok: false, text: res.error || "Could not save." });
    setBanner({ ok: true, text: res.queued ? `${selected.fullName}: Saved on this device (no network) – it will be sent automatically when the network returns.` : attachLater ? `${selected.fullName}: done – report to be attached later.` : `Saved for ${selected.fullName}.` });
    const q = await loadQueue();
    const idx = q?.findIndex((x) => x.employeeId === selected.employeeId) ?? -1;
    const next = q?.slice(idx + 1).find((x) => x.checklistStatus !== "COMPLETED") ?? q?.find((x) => x.checklistStatus !== "COMPLETED");
    if (next) open(next);
    else {
      setSelected(null);
      resetForm();
    }
  };

  const attachNow = async () => {
    if (!record?.record || !selected) return;
    if (!attached.length) return setBanner({ ok: false, text: "Attach at least one report file or photo." });
    setSaving(true);
    const res = await attachDiagnosticReport({ recordId: record.record.id, fileIds: attached.map((f) => f.id), findingsSummary: findings || record.record.findingsSummary || "", isAbnormal });
    setSaving(false);
    if (!res.success) return setBanner({ ok: false, text: res.error || "Could not attach." });
    setBanner({ ok: true, text: `Report attached for ${selected.fullName}.` });
    setAttached([]);
    setRecord(await getStationRecord(selected.employeeId, campId, desk.code));
    loadQueue();
  };

  const askUnlock = async () => {
    if (!selected) return;
    const reason = window.prompt(`Why does ${selected.fullName}'s ${desk.name} entry need correction?`);
    if (!reason?.trim()) return;
    const res = await requestCorrectionUnlock({ campId, employeeId: selected.employeeId, station: desk.code, reason });
    setBanner(res.success ? { ok: true, text: "Unlock request sent to the Camp Coordinator." } : { ok: false, text: res.error || "Could not send the request." });
  };

  const saved = (record?.record?.structuredData ?? {}) as Record<string, string>;
  const savedAbnormal = new Set(record?.record?.abnormalKeys ?? []);
  const reportPending = record?.record?.reportStatus === "REPORT_PENDING";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      {/* Queue (phone: shown until a patient is opened) */}
      <div className={`bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 ${selected ? "hidden lg:block" : ""}`}>
        <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
          <button onClick={() => setTab("waiting")} className={`flex-1 py-2 lg:py-1.5 rounded-lg ${tab === "waiting" ? "bg-white text-[#002642] shadow-xs" : "text-slate-500"}`}>
            Waiting ({waiting.length})
          </button>
          <button onClick={() => setTab("done")} className={`flex-1 py-2 lg:py-1.5 rounded-lg ${tab === "done" ? "bg-white text-emerald-700 shadow-xs" : "text-slate-500"}`}>
            Done ({done.length})
          </button>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-3 lg:top-2.5 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, UHID, code…" className="w-full pl-8 pr-3 py-2.5 lg:py-1.5 border border-slate-300 rounded-xl text-sm lg:text-xs" />
        </div>
        <div className="space-y-2 lg:max-h-[520px] lg:overflow-y-auto">
          {list.length === 0 && <div className="text-center text-xs text-slate-400 py-8">Nobody here. People appear once this desk&apos;s test is in their package and they are checked in.</div>}
          {list.map((e) => (
            <div
              key={e.employeeId}
              onClick={() => open(e)}
              className={`p-3.5 lg:p-3 rounded-xl border text-sm lg:text-xs cursor-pointer space-y-1 ${selected?.employeeId === e.employeeId ? "border-[#008C8C] bg-teal-50/50" : "border-slate-200 bg-white"}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#002642] truncate">{e.fullName}</span>
                {e.arrivalStatus === "ARRIVED" && <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-bold">Arrived</span>}
                {pendingIds.has(e.employeeId) && <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-bold">Report pending</span>}
                {e.checklistStatus === "COMPLETED" && !pendingIds.has(e.employeeId) && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
              </div>
              <div className="text-[11px] font-mono text-teal-700">{e.uhid}</div>
              <div className="text-[10px] font-bold text-indigo-700">{e.agencyName || "Direct Payroll"}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Entry (phone: full screen with Back) */}
      <div className={`lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs ${selected ? "" : "hidden lg:block"}`}>
        {!selected ? (
          <div className="text-center py-20 text-slate-400 text-xs">Select a person from the list.</div>
        ) : (
          <div className="space-y-5 pb-28 lg:pb-0">
            <button type="button" onClick={() => setSelected(null)} className="lg:hidden -mt-1 text-sm font-bold text-[#008C8C]">
              ← Back to list
            </button>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-black text-[#002642] text-sm">{selected.fullName}</div>
                <div className="text-slate-500 font-mono">UHID: {selected.uhid} | Code: {selected.empCode}</div>
                <PersonStrip p={selected} className="mt-1.5" />
                <div className="text-slate-500">{[selected.age ? `${selected.age} y` : "", selected.gender ?? ""].filter(Boolean).join(" · ")}</div>
              </div>
              {!isDone && (
                <button type="button" onClick={toggleArrived} className={`px-3.5 py-2.5 sm:py-1.5 text-white rounded-lg font-bold ${isArrived ? "bg-blue-600" : "bg-[#002642]"}`}>
                  {isArrived ? "Arrived" : "Mark As Arrived"}
                </button>
              )}
            </div>

            {banner && (
              <div className={`p-3 rounded-xl text-xs font-bold ${banner.ok ? "bg-emerald-50 border border-emerald-200 text-emerald-800" : "bg-rose-50 border border-rose-200 text-rose-800"}`}>{banner.text}</div>
            )}

            {isDone && recordLoading ? (
              <div className="py-10 text-center text-xs text-slate-400">Loading saved result…</div>
            ) : isDone ? (
              <div className="space-y-4">
                {desk.fields.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {desk.fields.map((f) => (
                      <div key={f.key} className={`p-2.5 rounded-xl border ${savedAbnormal.has(f.key) ? "border-rose-300 bg-rose-50" : "border-slate-200"}`}>
                        <div className="text-slate-500">{f.label}</div>
                        <div className={`font-bold ${savedAbnormal.has(f.key) ? "text-rose-800" : "text-[#002642]"}`}>
                          {f.type === "upload" ? (
                            saved[f.key] ? (
                              <span className="flex flex-wrap gap-1.5">
                                {String(saved[f.key]).split(",").filter(Boolean).map((id, i) => (
                                  <a key={id} href={fileUrl(id)} target="_blank" rel="noreferrer" className="underline text-[#008C8C]">File {i + 1}</a>
                                ))}
                              </span>
                            ) : "—"
                          ) : saved[f.key] ? `${saved[f.key]}${f.type === "number" && f.unit ? ` ${f.unit}` : ""}` : "—"}
                          {savedAbnormal.has(f.key) && " · Abnormal"}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {record?.record?.findingsSummary && (
                  <div className="text-xs">
                    <div className="text-slate-500">Findings</div>
                    <div className="font-semibold text-[#002642] whitespace-pre-wrap">{record.record.findingsSummary}</div>
                  </div>
                )}
                {(record?.files?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {record!.files.map((f: { id: string; originalName?: string; name?: string }) => (
                      <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-[#002642]">
                        <Paperclip className="inline w-3 h-3 mr-1" />
                        {f.originalName ?? f.name ?? "Report"}
                      </a>
                    ))}
                  </div>
                )}
                {reportPending && !record?.finalReviewLocked ? (
                  <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 space-y-3">
                    <div className="text-xs font-bold text-amber-900">Report pending – attach it now.</div>
                    <UploadButtons uploading={uploading} photoOnly={desk.reportMode === "photo"} onPick={() => pickFor(null, false)} onPhoto={() => pickFor(null, true)} />
                    <AttachedList files={attached} />
                    <textarea rows={2} value={findings} onChange={(e) => setFindings(e.target.value)} placeholder="Findings (optional)" className={inputCls} />
                    <button type="button" disabled={saving || !attached.length} onClick={attachNow} className="w-full sm:w-auto px-5 py-3 sm:py-2 bg-amber-600 text-white rounded-xl text-sm sm:text-xs font-bold disabled:opacity-40">
                      {saving ? "Attaching…" : "Attach report"}
                    </button>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 font-bold text-slate-700">
                      <Lock className="w-4 h-4" /> Saved and locked{record?.record?.enteredBy ? ` by ${record.record.enteredBy}` : ""}.
                    </span>
                    <button type="button" onClick={askUnlock} className="px-3 py-2 sm:py-1 bg-amber-600 text-white rounded-lg font-bold">
                      Request Coordinator Unlock
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {!isArrived && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900">Click “Mark As Arrived” above before saving.</div>
                )}
                {/* owner 21-12-2026: vision desks – one tap fills the normal values (like the field doctor); change only what differs */}
                {/vision|eye/i.test(desk.name) && desk.fields.some((f) => f.type === "select" || f.type === "yesno") && (
                  <button
                    type="button"
                    disabled={!isArrived}
                    onClick={() =>
                      setValues((x) => {
                        const n = { ...x };
                        for (const f of desk.fields) {
                          if (f.type === "select" && f.options?.length) n[f.key] = f.options[0];
                          else if (f.type === "yesno") n[f.key] = "No";
                        }
                        return n;
                      })
                    }
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-black disabled:opacity-40"
                  >
                    ✓ Mark all normal
                  </button>
                )}
                {desk.fields.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {desk.fields.map((f) => {
                      const abnormal = live.abnormalKeys.includes(f.key);
                      const range = deskFieldRange(f);
                      return (
                        <div key={f.key}>
                          <label className="block font-semibold text-slate-600 mb-1">
                            {f.label}
                            {f.required ? " *" : ""}
                          </label>
                          {f.type === "upload" ? (
                            <div className="space-y-1.5">
                              <UploadButtons uploading={uploading} disabled={!isArrived} photoOnly={f.uploadMode === "photo"} onPick={() => pickFor(f.key, false)} onPhoto={() => pickFor(f.key, true)} />
                              <AttachedList files={fieldFiles[f.key] ?? []} />
                            </div>
                          ) : (
                            <FieldInput field={f} value={values[f.key] ?? ""} onChange={(v) => setValues((x) => ({ ...x, [f.key]: v }))} disabled={!isArrived} />
                          )}
                          <div className={`mt-0.5 text-[10px] ${abnormal ? "font-bold text-rose-700" : "text-slate-400"}`}>
                            {abnormal ? "Abnormal" : ""}
                            {abnormal && range ? " · " : ""}
                            {range ? `Normal: ${range}` : ""}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {desk.allowReport && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-600">{desk.reportMode === "photo" ? "Photo" : "Report / photo"}{desk.reportRequired ? " *" : ""}</div>
                    <UploadButtons uploading={uploading} disabled={!isArrived} photoOnly={desk.reportMode === "photo"} onPick={() => pickFor(null, false)} onPhoto={() => pickFor(null, true)} />
                    <AttachedList files={attached} />
                  </div>
                )}
                <div className="space-y-1 text-xs">
                  <label className="block font-semibold text-slate-600">Findings / remarks{desk.fields.length ? " (optional)" : ""}</label>
                  <textarea rows={3} value={findings} disabled={!isArrived} onChange={(e) => setFindings(e.target.value)} className={inputCls} />
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-rose-700">
                  <input type="checkbox" checked={isAbnormal || live.abnormalKeys.length > 0} disabled={live.abnormalKeys.length > 0} onChange={(e) => setIsAbnormal(e.target.checked)} />
                  Abnormal{live.abnormalKeys.length > 0 ? " (from the values above)" : ""}
                </label>

                <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 p-3 lg:static lg:z-auto lg:bg-transparent lg:p-0 lg:pt-3 lg:border-slate-100 flex flex-col-reverse lg:flex-row gap-2 lg:justify-end">
                  {desk.allowReport && (
                    <button type="button" disabled={saving || !isArrived} onClick={() => save(true)} className="w-full lg:w-auto px-5 py-3 lg:py-2.5 border border-amber-400 text-amber-800 rounded-xl text-sm lg:text-xs font-bold disabled:opacity-40">
                      Done – attach report later
                    </button>
                  )}
                  <button type="button" disabled={saving || !isArrived} onClick={() => save(false)} className="w-full lg:w-auto px-6 py-3.5 lg:py-2.5 bg-[#008C8C] text-white rounded-xl text-base lg:text-xs font-bold disabled:opacity-40">
                    {saving ? "Saving…" : "Save & next"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; upload(f); }} />
      <input ref={photoRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; upload(f); }} />
    </div>
  );
}

function UploadButtons({ uploading, disabled, onPick, onPhoto, photoOnly }: { uploading: boolean; disabled?: boolean; onPick: () => void; onPhoto: () => void; photoOnly?: boolean }) {
  return (
    <div className="flex gap-2">
      {!photoOnly && <button type="button" disabled={disabled || uploading} onClick={onPick} className="flex-1 sm:flex-none px-4 py-3 sm:py-2 bg-[#002642] text-white rounded-xl text-sm sm:text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40">
        <Upload className="w-4 h-4" /> {uploading ? "Uploading…" : "Upload file"}
      </button>}
      <button type="button" disabled={disabled || uploading} onClick={onPhoto} className="flex-1 sm:flex-none px-4 py-3 sm:py-2 border border-slate-300 rounded-xl text-sm sm:text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40">
        <Camera className="w-4 h-4" /> Take photo
      </button>
    </div>
  );
}

function AttachedList({ files }: { files: UploadedFile[] }) {
  if (!files.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {files.map((f) => (
        <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800">
          ✓ {f.name}
        </a>
      ))}
    </div>
  );
}
