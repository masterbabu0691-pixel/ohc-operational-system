"use client";
// src/components/lab/LabReadingProvider.tsx
// Lab report reading that keeps going while the app is open on ANY page, and resumes after the
// app is reopened (owner decision 25-11-2026).
//  - Each reading belongs to ONE patient; results can only fill that patient's form.
//  - The PDFs are uploaded to secure storage first, so a resumed reading re-reads the stored copy.
//  - Only ids are remembered in the browser (patient id, camp id, file ids) — never names or values.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getLabParameterAliases, getLabQueue } from "@/actions/diagnostic-actions";
import { checkPdfIdentityMatch, parseLabTextWithAliases, pendingResultsNote, readLabReportText } from "@/lib/lab-reader";
import { fileUrl, uploadClinicalFile } from "@/lib/upload-client";
import type { LabParameter } from "@/lib/lab-params";

export type LabReadJob = {
  employeeId: string;
  campId: string;
  status: "reading" | "done" | "failed";
  progress: string;
  files: { id: string; name: string }[];
  text: string;
  usedOcr: boolean;
  values: Record<string, string>;
  bloodGroup?: string;
  mismatch: boolean;
  mismatchNote: string;
  /** e.g. "Result/s to follow" on an interim report. */
  notice?: string;
  /** This patient's tests that were not found on the report (type them, or add the lab's name in the Test Catalogue). */
  notFound?: string[];
  error?: string;
};

export type LabPatient = { employeeId: string; fullName?: string | null; uhid?: string | null; labKitBarcode?: string | null };

type Ctx = {
  jobs: Record<string, LabReadJob>;
  /** Upload + read files for one patient. `fieldKeys` = that patient's parameters at this moment. */
  startReading: (p: { patient: LabPatient; campId: string; files: File[]; fieldKeys: string[]; library: LabParameter[] }) => void;
  clearJob: (employeeId: string) => void;
};

const LabReadingContext = createContext<Ctx | null>(null);
const STORE_KEY = "vyora.labReading.v1";

type Persisted = { employeeId: string; campId: string; files: { id: string; name: string }[]; fieldKeys?: string[] };

function loadPersisted(): Persisted[] {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.employeeId === "string" && Array.isArray(x.files)) : [];
  } catch {
    return [];
  }
}
function savePersisted(list: Persisted[]) {
  try {
    if (list.length) window.localStorage.setItem(STORE_KEY, JSON.stringify(list));
    else window.localStorage.removeItem(STORE_KEY);
  } catch {
    /* storage unavailable: readings still work while the app stays open */
  }
}

export function LabReadingProvider({ children }: { children: React.ReactNode }) {
  const [jobs, setJobs] = useState<Record<string, LabReadJob>>({});
  const running = useRef(new Set<string>());

  const patch = (id: string, p: Partial<LabReadJob>) =>
    setJobs((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...p } } : prev));

  const remember = (entry: Persisted) => savePersisted([...loadPersisted().filter((x) => x.employeeId !== entry.employeeId), entry]);
  const forget = (id: string) => savePersisted(loadPersisted().filter((x) => x.employeeId !== id));

  /** Reads stored/uploaded files and parses them for ONE patient. */
  const readFor = useCallback(
    async (patient: LabPatient, campId: string, files: { id: string; name: string; file: File }[], fieldKeys: string[], library: LabParameter[]) => {
      const id = patient.employeeId;
      let text = "";
      let usedOcr = false;
      for (const [i, f] of files.entries()) {
        const label = files.length > 1 ? `File ${i + 1} of ${files.length}: ` : "";
        const r = await readLabReportText(f.file, (m) => patch(id, { progress: label + m }));
        text += `\n=== ${f.name} ===\n${r.text}`;
        usedOcr = usedOcr || r.usedOcr;
      }
      const parsed = parseLabTextWithAliases(text, library);
      const values: Record<string, string> = {};
      for (const k of fieldKeys) if (parsed[k]) values[k] = parsed[k];
      const label = (k: string) => library.find((p) => p.canonicalKey === k)?.displayLabel || k;
      const notFound = fieldKeys.filter((k) => !values[k]).map(label);
      const idCheck = checkPdfIdentityMatch(text, patient);
      setJobs((prev) => ({
        ...prev,
        [id]: {
          employeeId: id,
          campId,
          status: "done",
          progress: "",
          files: files.map((f) => ({ id: f.id, name: f.name })),
          text,
          usedOcr,
          values,
          bloodGroup: parsed.bloodGroup,
          mismatch: idCheck.mismatch,
          mismatchNote: idCheck.note,
          notice: pendingResultsNote(text),
          notFound,
        },
      }));
    },
    []
  );

  const startReading: Ctx["startReading"] = useCallback(
    ({ patient, campId, files, fieldKeys, library }) => {
      const id = patient.employeeId;
      if (running.current.has(id)) return;
      running.current.add(id);
      setJobs((prev) => ({
        ...prev,
        [id]: { employeeId: id, campId, status: "reading", progress: "Uploading...", files: [], text: "", usedOcr: false, values: {}, mismatch: false, mismatchNote: "" },
      }));
      (async () => {
        try {
          // Store the PDFs first (kept as the patient's lab report); remember only their ids.
          const stored = [];
          for (const f of files) {
            const up = await uploadClinicalFile(f, { kind: "LAB_REPORT", station: "PATHOLOGY_LAB", campId, employeeId: id });
            stored.push({ id: up.id, name: up.name, file: f });
          }
          remember({ employeeId: id, campId, files: stored.map((s) => ({ id: s.id, name: s.name })), fieldKeys: fieldKeys });
          patch(id, { files: stored.map((s) => ({ id: s.id, name: s.name })) });
          await readFor(patient, campId, stored, fieldKeys, library);
        } catch (err) {
          patch(id, { status: "failed", progress: "", error: err instanceof Error ? err.message : "Could not read the file." });
        } finally {
          running.current.delete(id);
        }
      })();
    },
    [readFor]
  );

  const clearJob = useCallback((id: string) => {
    forget(id);
    setJobs((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  // Resume readings that were interrupted (page reload / app reopened): re-read the stored PDFs.
  useEffect(() => {
    const pending = loadPersisted();
    if (pending.length === 0) return;
    (async () => {
      let library: LabParameter[] = [];
      try {
        library = await getLabParameterAliases();
      } catch {
        return;
      }
      const byCamp = new Map<string, Persisted[]>();
      for (const p of pending) byCamp.set(p.campId, [...(byCamp.get(p.campId) || []), p]);
      for (const [campId, list] of byCamp) {
        const queue = await getLabQueue(campId).catch(() => []);
        for (const p of list) {
          const emp = queue.find((e) => e.employeeId === p.employeeId);
          // Already saved, or no longer visible to this user: nothing to resume.
          if (!emp || emp.isLocked || emp.checklistStatus === "COMPLETED") {
            forget(p.employeeId);
            continue;
          }
          if (running.current.has(p.employeeId)) continue;
          running.current.add(p.employeeId);
          setJobs((prev) => ({
            ...prev,
            [p.employeeId]: { employeeId: p.employeeId, campId, status: "reading", progress: "Resuming...", files: p.files, text: "", usedOcr: false, values: {}, mismatch: false, mismatchNote: "" },
          }));
          try {
            const files = [];
            for (const f of p.files) {
              const res = await fetch(fileUrl(f.id));
              if (!res.ok) throw new Error("The stored report could not be opened.");
              const blob = await res.blob();
              files.push({ id: f.id, name: f.name, file: new File([blob], f.name, { type: blob.type }) });
            }
            const keys = p.fieldKeys?.length ? p.fieldKeys : (emp.labTests || []).flatMap((t) => t.keys);
            await readFor(emp, campId, files, keys, library);
          } catch (err) {
            patch(p.employeeId, { status: "failed", progress: "", error: err instanceof Error ? err.message : "Could not resume." });
          } finally {
            running.current.delete(p.employeeId);
          }
        }
      }
    })();
  }, [readFor]);

  return (
    <LabReadingContext.Provider value={{ jobs, startReading, clearJob }}>
      {children}
      <LabReadingBadge jobs={jobs} />
    </LabReadingContext.Provider>
  );
}

/** Small corner note on other pages while reports are being read or are ready. */
function LabReadingBadge({ jobs }: { jobs: Record<string, LabReadJob> }) {
  const pathname = usePathname();
  const list = Object.values(jobs);
  if (list.length === 0 || pathname?.startsWith("/lab") || pathname === "/login") return null;
  const reading = list.filter((j) => j.status === "reading").length;
  const done = list.filter((j) => j.status === "done").length;
  const failed = list.filter((j) => j.status === "failed").length;
  return (
    <Link
      href="/lab"
      className="fixed bottom-4 left-4 z-50 px-3 py-2 rounded-xl shadow-lg bg-[#002642] text-white text-xs font-bold flex items-center gap-2 print:hidden"
    >
      <span>Lab reports:</span>
      {reading > 0 && <span className="px-1.5 py-0.5 rounded bg-blue-500">{reading} reading</span>}
      {done > 0 && <span className="px-1.5 py-0.5 rounded bg-emerald-600">{done} scan done ✓</span>}
      {failed > 0 && <span className="px-1.5 py-0.5 rounded bg-amber-500">{failed} failed</span>}
    </Link>
  );
}

export function useLabReading(): Ctx {
  const ctx = useContext(LabReadingContext);
  if (!ctx) throw new Error("useLabReading must be used inside LabReadingProvider");
  return ctx;
}
