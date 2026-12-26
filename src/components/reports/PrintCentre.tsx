"use client";
// Print centre (owner 16-12-2026): print signed reports as SETS per employee (Summary → Lab → PFT → Audio → X-ray →
// ECG → Vision → other desks) or only chosen parts (single page), many employees in one PDF; status shows who is
// still "print pending". Filters like every report: client, camp or all camps, camp day from–to, search.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Printer, Search, Loader2, CheckCircle2, Clock, FileWarning, Layers, Download, Undo2, X, PackageCheck, AlertTriangle } from "lucide-react";
import { getPrintCentreList, getPrintCentreOptions, markReportSetsPrinted, recordReportDownloads, resetPrintStatus, undoDownloadStatus } from "@/actions/print-centre-actions";
import { DUPLICATE_PARTS, ORIGINAL_PAGES_PARTS, ORIGINAL_SUMMARY_PARTS, type CopyType } from "@/lib/print-copy";
import { agencyCoverPdf } from "@/lib/print-cover";

type Options = Awaited<ReturnType<typeof getPrintCentreOptions>>;
type Row = Awaited<ReturnType<typeof getPrintCentreList>>["rows"][number];
type Tab = "all" | "pending" | "downloaded" | "failed" | "printed" | "not_signed" | "sum_pending" | "pages_pending";
/** Owner 26-12-2026: the Print Centre has two options – ORIGINAL set and DUPLICATE set – each tracked on its own. */
type Mode = "original" | "duplicate";
type Preset = { parts: string[]; letterhead: boolean; copy: CopyType; markAllRequested?: boolean };
const PRESET: Record<"origSummary" | "origPages" | "duplicate", Preset> = {
  origSummary: { parts: ORIGINAL_SUMMARY_PARTS, letterhead: false, copy: "ORIGINAL_SUMMARY" },
  // people with no other pages (e.g. summary + lab only) are done too – nothing to print for them
  origPages: { parts: ORIGINAL_PAGES_PARTS, letterhead: true, copy: "ORIGINAL_PAGES", markAllRequested: true },
  duplicate: { parts: DUPLICATE_PARTS, letterhead: true, copy: "DUPLICATE" },
};
/** Status of one person for the chosen set. */
function statusIn(r: Row, mode: Mode): Tab {
  if (r.status === "not_signed") return "not_signed";
  if (mode === "original") return r.origSummaryAt && r.origPagesAt ? "printed" : !r.origSummaryAt ? "sum_pending" : "pages_pending";
  if (r.dupAt) return "printed";
  if (r.failReason) return "failed";
  if (r.downloadedAt) return "downloaded";
  return "pending";
}

const PARTS: { key: string; label: string }[] = [
  { key: "summary", label: "Summary" },
  { key: "lab", label: "Lab report" },
  { key: "pft", label: "PFT" },
  { key: "audio", label: "Audio" },
  { key: "xray", label: "X-ray" },
  { key: "ecg", label: "ECG" },
  { key: "vision", label: "Vision" },
  { key: "other", label: "Other desks" },
];
const PER_REQUEST = 10; // server builds 10 sets per request (print)
// owner 18-12-2026: ZIP stopped after 10–20 files (one slow / dropped request aborted everything). ZIP = small
// requests, a few at the same time, each retried; whatever finished is always saved.
const ZIP_PER_REQUEST = 4;
const ZIP_PARALLEL = 3;
const RETRIES = 2;
const PER_FILE = 50; // one PDF holds up to 50 employees' sets

export function PrintCentre() {
  const [opts, setOpts] = useState<Options | null>(null);
  const [clientId, setClientId] = useState("");
  const [campId, setCampId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState({ clientId: "", campId: "", from: "", to: "", search: "" });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("pending");
  const [mode, setMode] = useState<Mode | null>(null);
  // owner 21-12-2026: "person" = full set per person; "part" = one pile per part (all Vision agency-wise, then all PFT …)
  const [order, setOrder] = useState<"person" | "part">("person");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number; note: string } | null>(null);
  // remove from "Printed": who, and the reason typed in the box
  const [resetFor, setResetFor] = useState<Row[] | null>(null);
  const [resetReason, setResetReason] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  // owner 18-12-2026: the same reason box undoes "Downloaded" / "Failed" (back to Print pending)
  const [resetMode, setResetMode] = useState<"printed" | "download">("printed");

  useEffect(() => {
    getPrintCentreOptions().then(setOpts);
  }, []);
  const load = useCallback(async () => {
    setError("");
    // owner 26-12-2026: nothing is listed until a camp is chosen (other clients' people were mixed in before "Apply")
    if (!applied.campId) {
      setRows([]);
      setPicked(new Set());
      return;
    }
    setRows(null);
    const r = await getPrintCentreList({ clientId: applied.clientId || null, campId: applied.campId || null, from: applied.from || null, to: applied.to || null, search: applied.search || null });
    if (!r.success) setError(r.error);
    setRows(r.rows);
    setPicked(new Set());
  }, [applied]);
  useEffect(() => {
    void load();
  }, [load]);

  const camps = useMemo(() => opts?.camps ?? [], [opts]);
  const clients = useMemo(() => Array.from(new Map(camps.map((c) => [c.clientId, c.client])).entries()).sort((a, b) => a[1].localeCompare(b[1])), [camps]);
  const all = useMemo(() => rows ?? [], [rows]);
  const st = useCallback((r: Row) => statusIn(r, mode ?? "duplicate"), [mode]);
  const countsFor = useCallback((m: Mode) => {
    const c: Record<Tab, number> = { all: all.length, pending: 0, downloaded: 0, failed: 0, printed: 0, not_signed: 0, sum_pending: 0, pages_pending: 0 };
    for (const r of all) c[statusIn(r, m)]++;
    return c;
  }, [all]);
  const counts = useMemo(() => countsFor(mode ?? "duplicate"), [countsFor, mode]);
  const shown = useMemo(() => all.filter((r) => tab === "all" || st(r) === tab), [all, tab, st]);
  const printable = shown.filter((r) => r.status !== "not_signed");
  const chosen = all.filter((r) => picked.has(r.employeeId) && r.status !== "not_signed");
  const chosenPrinted = chosen.filter((r) => (mode === "original" ? r.origSummaryAt || r.origPagesAt : r.dupAt));
  const chosenDownloaded = mode === "duplicate" ? chosen.filter((r) => st(r) === "downloaded") : [];
  const chosenUndo = mode === "duplicate" ? chosen.filter((r) => st(r) === "downloaded" || st(r) === "failed") : [];
  const chooseMode = (m: Mode) => {
    setMode(m);
    setTab(m === "original" ? "sum_pending" : "pending");
    setPicked(new Set());
    setProgress(null);
  };
  const multiCamp = new Set(all.map((r) => r.campId)).size > 1;

  const apply = () => setApplied({ clientId, campId, from, to, search });

  /** Print = straight to the printer dialog (no tab, no file); Download = soft copy saved. */
  const printPdf = (url: string) =>
    new Promise<void>((resolve) => {
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
      frame.src = url;
      frame.onload = () => {
        setTimeout(() => {
          try {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          } catch {
            window.open(url, "_blank");
          }
          resolve();
          setTimeout(() => frame.remove(), 120000);
        }, 300);
      };
      document.body.appendChild(frame);
    });

  /** Owner 17-12-2026: a cancelled print dialog / failed download must NOT count as printed – ask first. */
  // owner 26-12-2026: cover page details – small logo loaded once, camp / client / days / contents from the rows
  const logoRef = React.useRef<Uint8Array | null | undefined>(undefined);
  const coverLogo = async () => {
    if (logoRef.current === undefined) logoRef.current = await fetch("/icon-192.png").then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null);
    return logoRef.current;
  };
  const coverInfo = async (people: Row[], copy: CopyType, partKeys: string[]) => {
    const [client, ...campRest] = (people[0]?.camp ?? "").split(" · ");
    const days = Array.from(new Set(people.map((r) => r.day).filter(Boolean))).sort((x, y) => x.split("-").reverse().join("").localeCompare(y.split("-").reverse().join("")));
    return {
      company: "VYORA HEALTHCARE PVT. LTD.",
      client,
      camp: campRest.join(" · ") || people[0]?.campFolder || "",
      campDays: days.length ? (days.length === 1 ? days[0] : `${days[0]} to ${days[days.length - 1]}`) : "",
      // owner 26-12-2026: "Lab reports" named clearly; in the original the lab's own copy is put in by hand
      contents: [...partKeys.map((k) => (k === "lab" ? "Lab reports" : PARTS.find((p) => p.key === k)?.label ?? k)), ...(copy === "ORIGINAL_PAGES" ? ["Lab reports (lab's original copy)"] : [])].join(" · "),
      setKind: (copy === "DUPLICATE" ? "DUPLICATE" : "ORIGINAL") as "ORIGINAL" | "DUPLICATE",
      logoPng: await coverLogo(),
    };
  };
  const COPY_LABEL: Record<CopyType, string> = { ORIGINAL_SUMMARY: "ORIGINAL – summary", ORIGINAL_PAGES: "ORIGINAL – other pages", DUPLICATE: "DUPLICATE set" };
  const confirmPrinted = async (included: Map<string, string[]>, partList: string[], format: "print" | "pdf" | "zip", copy: CopyType) => {
    const total = Array.from(included.values()).reduce((a, x) => a + x.length, 0);
    if (!total) return;
    const what = format === "print" ? "printed correctly" : "downloaded and will be printed";
    if (!window.confirm(`${COPY_LABEL[copy]}: were these ${total} ${what}?\n\nOK = mark ${total} as Printed (${COPY_LABEL[copy]})\nCancel = keep them pending (e.g. print was cancelled)`)) {
      setProgress((p) => (p ? { ...p, note: `${p.note} Not marked as printed – still pending.` } : p));
      return;
    }
    const r = await markReportSetsPrinted(Array.from(included.entries()).map(([campId, employeeIds]) => ({ campId, employeeIds })), partList, format, copy);
    setProgress((p) => (p ? { ...p, note: r.success ? `${p.note} ${r.marked} marked as printed.` : `${p.note} Not marked: ${r.error}` } : p));
  };
  const addIncluded = (m: Map<string, string[]>, camp: string, res: Response) => {
    const ids = (res.headers.get("X-Included") || "").split(",").filter(Boolean);
    if (ids.length) m.set(camp, Array.from(new Set([...(m.get(camp) ?? []), ...ids])));
  };
  /** camp → agency (Direct Payroll last) → emp code: the order of the printed pile (owner 21-12-2026) */
  const agencyOrder = (list: Row[]) => [...list].sort((a, b) => String(a.campFolder || a.camp).localeCompare(String(b.campFolder || b.camp)) || (a.agency ? 0 : 1) - (b.agency ? 0 : 1) || String(a.agency ?? "").localeCompare(String(b.agency ?? "")) || String(a.empCode ?? "").localeCompare(String(b.empCode ?? "")));

  /** One print-set request; a dropped connection / server error is retried (never stops the whole job). */
  const fetchSet = async (camp: string, ids: string[], partList: string[], zip: boolean, letterhead = true): Promise<{ res: Response | null; error: string }> => {
    let error = "";
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        const res = await fetch(`/api/pdf/print-set?camp=${encodeURIComponent(camp)}&ids=${encodeURIComponent(ids.join(","))}&parts=${partList.join(",")}${zip ? "&format=zip" : ""}${letterhead ? "" : "&lh=0"}`);
        if (res.ok) return { res, error: "" };
        const msg = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
        error = msg.error || `Server error ${res.status}`;
        if (res.status === 400 || res.status === 401 || res.status === 403) break; // not worth retrying
      } catch {
        error = "Connection dropped";
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    return { res: null, error };
  };

  /** Owner 18-12-2026: ONE master ZIP – folder per camp (camp name – location), inside it a folder per agency,
   *  one PDF per employee. Built a few people per request, several requests at once, each retried; whatever
   *  finished is always saved, and anyone missing is listed in _NOT_INCLUDED.txt (they stay in Print pending). */
  const downloadZip = async (list: Row[], partList: string[], copy: CopyType) => {
    const JSZip = (await import("jszip")).default;
    const all = new JSZip();
    const clean = (t: string) => t.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Camp";
    setProgress({ done: 0, total: list.length, note: "" });
    let done = 0;
    let files = 0;
    let nothing = 0;
    const included = new Map<string, string[]>();
    const missing: { r: Row; why: string }[] = [];
    const jobs: { camp: string; people: Row[] }[] = [];
    const byCamp = new Map<string, Row[]>();
    list.forEach((r) => byCamp.set(r.campId, [...(byCamp.get(r.campId) ?? []), r]));
    for (const [camp, people] of byCamp) for (let i = 0; i < people.length; i += ZIP_PER_REQUEST) jobs.push({ camp, people: people.slice(i, i + ZIP_PER_REQUEST) });
    const work = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const { camp, people } = job;
        const folder = clean(people[0].campFolder || people[0].camp) + "/";
        const { res, error } = await fetchSet(camp, people.map((r) => r.employeeId), partList, true);
        let got: string[] = [];
        if (res) {
          try {
            const part = await JSZip.loadAsync(await res.arrayBuffer());
            for (const [name, entry] of Object.entries(part.files)) {
              if (entry.dir) continue;
              all.file(folder + name, await entry.async("uint8array"));
              files++;
            }
            got = (res.headers.get("X-Included") || "").split(",").filter(Boolean);
            if (got.length) included.set(camp, [...(included.get(camp) ?? []), ...got]);
            nothing += people.length - got.length;
          } catch {
            people.forEach((r) => missing.push({ r, why: "File was damaged on the way – download again" }));
          }
        } else if (people.length > 1) {
          // owner 18-12-2026: a group that keeps failing is built one person at a time (small answers)
          people.forEach((r) => jobs.push({ camp, people: [r] }));
          continue;
        } else people.forEach((r) => missing.push({ r, why: error }));
        done += people.length;
        setProgress((p) => (p ? { ...p, done, note: `${files} PDF${files === 1 ? "" : "s"} ready${missing.length ? ` · ${missing.length} failed (will be listed)` : ""}` } : p));
      }
    };
    // workers keep going while split-up jobs are added; a finished worker restarts if new jobs appeared
    let running: Promise<void>[] = [];
    do {
      running = Array.from({ length: Math.min(ZIP_PARALLEL, jobs.length) }, work);
      await Promise.all(running);
    } while (jobs.length);
    // owner 26-12-2026: every agency folder starts with its cover page (the people in that folder, in order)
    {
      const safeName = (t: string) => t.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Direct_Payroll";
      const inZip = new Set(Array.from(included.values()).flat());
      const groups = new Map<string, Row[]>();
      for (const r of list) if (inZip.has(r.employeeId)) {
        const k = `${clean(r.campFolder || r.camp)}/${safeName(r.agency || "")}`;
        groups.set(k, [...(groups.get(k) ?? []), r]);
      }
      for (const [k, people] of groups) {
        const cover = await agencyCoverPdf({
          ...(await coverInfo(people, copy, partList)),
          agency: people[0].agency || "Direct Payroll / no agency",
          setLabel: COPY_LABEL[copy],
          people: people.map((r) => ({ empCode: r.empCode ?? "", name: r.name ?? "", uhid: r.uhid ?? "", day: r.day ?? "" })),
        });
        all.file(`${k}/000_COVER_${k.split("/").pop()}.pdf`, cover);
      }
    }
    if (missing.length) all.file("_NOT_INCLUDED.txt", `These ${missing.length} report sets could not be built – they are in the "Failed" tab of the Print Centre. Select them there and download again.\r\n\r\n` + missing.map(({ r, why }) => [r.campFolder || r.camp, r.agency || "Direct Payroll", r.uhid, r.empCode, r.name, why].join(" | ")).join("\r\n"));
    if (files) {
      const blob = await all.generateAsync({ type: "blob", compression: "STORE" });
      const url = URL.createObjectURL(blob);
      const camps = Array.from(new Set(list.map((r) => r.campFolder || r.camp)));
      const a = document.createElement("a");
      a.href = url;
      a.download = `Vyora_${(camps.length === 1 ? clean(camps[0]) : `${camps.length}_camps`).replace(/\s+/g, "_")}_${files}_reports_${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 600000);
    }
    setProgress((p) => (p ? { ...p, note: `Master ZIP with ${files} PDF${files === 1 ? "" : "s"} downloaded (camp → agency folders) – they are in the "Downloaded" tab; when the vendor has printed, select them → "Mark as printed"${nothing ? ` · ${nothing} had nothing to print for the chosen parts` : ""}${missing.length ? ` · ${missing.length} could not be built – see the "Failed" tab (select → Download ZIP again)` : ""}.` } : p));
    // owner 18-12-2026: a ZIP is for the printing vendor – nothing is printed yet, so no "Printed OK?" question. The
    // people go to "Downloaded" (one click "Mark as printed" when the vendor confirms) and failures to "Failed".
    const results = [
      ...Array.from(included.entries()).flatMap(([campId, ids]) => ids.map((employeeId) => ({ campId, employeeId, ok: true }))),
      ...missing.map(({ r, why }) => ({ campId: r.campId, employeeId: r.employeeId, ok: false, reason: why })),
    ];
    if (results.length) {
      const rr = await recordReportDownloads(results, partList, "zip", copy);
      if (!rr.success) setProgress((p) => (p ? { ...p, note: `${p.note} (Downloaded / Failed lists not saved: ${rr.error})` } : p));
    }
    await load();
  };

  /** Builds the PDF(s) for these employees: requests of 10 per camp, merged in the browser, files of 50. */
  const printRows = async (list: Row[], mode: "print" | "download", preset: Preset) => {
    if (!list.length) return;
    const partList = PARTS.map((p) => p.key).filter((k) => preset.parts.includes(k));
    // owner 26-12-2026: an interim lab report is printed only after a warning (the final report is still awaited)
    const interim = list.filter((r) => r.labInterim);
    if (interim.length && partList.includes("lab") && !window.confirm(`${interim.length} of these have only an INTERIM lab report (final report still awaited):\n\n${interim.slice(0, 15).map((r) => `${r.empCode} – ${r.name}`).join("\n")}${interim.length > 15 ? "\n…" : ""}\n\nOK = print them anyway · Cancel = stop`)) return;
    if (mode === "download") return downloadZip(agencyOrder(list), partList, preset.copy);
    list = agencyOrder(list);
    const { PDFDocument } = await import("pdf-lib");
    const files: { name: string; bytes: Uint8Array }[] = [];
    const passes = order === "part" ? partList.map((p) => [p]) : [partList];
    setProgress({ done: 0, total: list.length * passes.length, note: "" });
    let done = 0;
    let skipped = 0;
    const included = new Map<string, string[]>();
    const failedIds = new Set<string>();
    // owner 26-12-2026: ONE FILE PER AGENCY (camp → agency), each starting with an agency cover page listing the
    // selected people in print order. No cover in the original summary pass (it would use a pre-printed letterhead
    // sheet). A very big agency is split into parts of PER_FILE people ("part 1 of 4"), each with its own cover.
    const groups: { camp: string; agency: string; people: Row[] }[] = [];
    for (const r of list) {
      const g = groups[groups.length - 1];
      if (g && g.camp === r.campId && g.agency === (r.agency || "")) g.people.push(r);
      else groups.push({ camp: r.campId, agency: r.agency || "", people: [r] });
    }
    const withCover = preset.copy !== "ORIGINAL_SUMMARY";
    const safeName = (t: string) => t.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Direct_Payroll";
    for (const passParts of passes) {
    const passName = passes.length > 1 ? `${PARTS.find((p) => p.key === passParts[0])?.label ?? passParts[0]}_` : "";
    for (const g of groups) {
    const nParts = Math.ceil(g.people.length / PER_FILE);
    for (let f = 0; f < g.people.length; f += PER_FILE) {
      const people = g.people.slice(f, f + PER_FILE);
      const camp = g.camp;
      const merged = await PDFDocument.create();
      const inFile: string[] = [];
      {
        for (let i = 0; i < people.length; i += PER_REQUEST) {
          const ids = people.slice(i, i + PER_REQUEST).map((r) => r.employeeId);
          const { res, error } = await fetchSet(camp, ids, passParts, false, preset.letterhead);
          try {
            if (!res) {
              // "Nothing to print for the chosen parts" = done for this pass (no such pages); anything else = failed
              if (/nothing to print/i.test(error)) {
                skipped += ids.length;
                done += ids.length;
                setProgress((p) => (p ? { ...p, done } : p));
                continue;
              }
              throw new Error(error || "Could not build the PDF.");
            }
            const doc = await PDFDocument.load(await res.arrayBuffer());
            (await merged.copyPages(doc, doc.getPageIndices())).forEach((p) => merged.addPage(p));
            addIncluded(included, camp, res);
            inFile.push(...(res.headers.get("X-Included") || "").split(",").filter(Boolean));
            skipped += Number(res.headers.get("X-Skipped") || 0);
          } catch (e) {
            ids.forEach((id) => failedIds.add(id));
            skipped += ids.length;
            setProgress((p) => (p ? { ...p, note: e instanceof Error ? e.message : "Could not build the PDF." } : p));
          }
          done += ids.length;
          setProgress((p) => (p ? { ...p, done } : p));
        }
      }
      if (!merged.getPageCount()) continue;
      if (withCover) {
        const listed = people.filter((r) => inFile.includes(r.employeeId));
        const cover = await PDFDocument.load(await agencyCoverPdf({
          ...(await coverInfo(listed, preset.copy, passParts)),
          agency: g.agency || "Direct Payroll / no agency",
          setLabel: COPY_LABEL[preset.copy] + (passName ? ` – ${passName.replace(/_$/, "")}` : ""),
          reportPages: merged.getPageCount(),
          people: listed.map((r) => ({ empCode: r.empCode ?? "", name: r.name ?? "", uhid: r.uhid ?? "", day: r.day ?? "" })),
          part: { n: f / PER_FILE + 1, of: nParts },
        }));
        const pages = await merged.copyPages(cover, cover.getPageIndices());
        pages.forEach((p, k) => merged.insertPage(k, p));
      }
      files.push({ name: `Vyora_${safeName(g.agency)}_${passName.replace(/s+/g, "_")}${preset.copy}${nParts > 1 ? `_part${f / PER_FILE + 1}of${nParts}` : ""}.pdf`, bytes: await merged.save() });
    }
    }
    }
    for (const file of files) {
      const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: "application/pdf" }));
      if (mode === "print") await printPdf(url);
      else {
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 180000);
    }
    setProgress((p) => (p ? { ...p, note: `${files.length} file${files.length === 1 ? "" : "s"} ${mode === "print" ? "sent to the printer" : "downloaded"}${skipped ? ` · ${skipped} had nothing to print for the chosen parts` : ""}.` } : p));
    // original "other pages": people with no such pages are done too (only the ones that did not fail)
    if (preset.markAllRequested) {
      for (const r of list) if (!failedIds.has(r.employeeId)) included.set(r.campId, Array.from(new Set([...(included.get(r.campId) ?? []), r.employeeId])));
    }
    if (files.length || (preset.markAllRequested && included.size)) await confirmPrinted(included, partList, mode === "print" ? "print" : "pdf", preset.copy);
    await load();
  };

  /** Owner 18-12-2026: the vendor confirmed the downloaded sets are printed → one click moves them to Printed. */
  const markDownloadedPrinted = async () => {
    if (!chosenDownloaded.length) return;
    if (!window.confirm(`Has the printing vendor printed these ${chosenDownloaded.length} report set${chosenDownloaded.length === 1 ? "" : "s"}?\n\nOK = move them to "Printed" (your name and the time are recorded).`)) return;
    const byCamp = new Map<string, string[]>();
    chosenDownloaded.forEach((r) => byCamp.set(r.campId, [...(byCamp.get(r.campId) ?? []), r.employeeId]));
    const r = await markReportSetsPrinted(Array.from(byCamp.entries()).map(([campId, employeeIds]) => ({ campId, employeeIds })), DUPLICATE_PARTS, "zip", "DUPLICATE");
    setProgress({ done: 0, total: 0, note: r.success ? `${r.marked} moved to Printed.` : `Not marked: ${r.error}` });
    if (r.success) setPicked(new Set());
    await load();
  };

  const sel = "px-3 py-2 border border-slate-300 rounded-xl bg-white text-sm";
  const tabs: { key: Tab; label: string; icon: React.ReactNode; tone: string }[] =
    mode === "original"
      ? [
          { key: "sum_pending", label: "1. Summary not printed", icon: <Clock className="w-4 h-4" />, tone: "text-amber-700 border-amber-300 bg-amber-50" },
          { key: "pages_pending", label: "2. Other pages not printed", icon: <Clock className="w-4 h-4" />, tone: "text-orange-700 border-orange-300 bg-orange-50" },
          { key: "printed", label: "Original complete", icon: <CheckCircle2 className="w-4 h-4" />, tone: "text-emerald-700 border-emerald-300 bg-emerald-50" },
          { key: "not_signed", label: "Not ready (not signed)", icon: <FileWarning className="w-4 h-4" />, tone: "text-slate-700 border-slate-300 bg-slate-50" },
          { key: "all", label: "All", icon: <Layers className="w-4 h-4" />, tone: "text-[#002642] border-slate-300 bg-white" },
        ]
      : [
          { key: "pending", label: "Print pending", icon: <Clock className="w-4 h-4" />, tone: "text-amber-700 border-amber-300 bg-amber-50" },
          { key: "downloaded", label: "Downloaded (at vendor)", icon: <PackageCheck className="w-4 h-4" />, tone: "text-sky-700 border-sky-300 bg-sky-50" },
          { key: "failed", label: "Failed – retry", icon: <AlertTriangle className="w-4 h-4" />, tone: "text-rose-700 border-rose-300 bg-rose-50" },
          { key: "printed", label: "Printed", icon: <CheckCircle2 className="w-4 h-4" />, tone: "text-emerald-700 border-emerald-300 bg-emerald-50" },
          { key: "not_signed", label: "Not ready (not signed)", icon: <FileWarning className="w-4 h-4" />, tone: "text-slate-700 border-slate-300 bg-slate-50" },
          { key: "all", label: "All", icon: <Layers className="w-4 h-4" />, tone: "text-[#002642] border-slate-300 bg-white" },
        ];
  const busyNow = Boolean(progress && progress.done < progress.total);
  const oc = countsFor("original");
  const dc = countsFor("duplicate");
  const ready = all.length - oc.not_signed;

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-500">Client</span>
          <select value={clientId} onChange={(e) => { setClientId(e.target.value); setCampId(""); setApplied({ clientId: e.target.value, campId: "", from, to, search }); }} className={sel}>
            <option value="">Choose client…</option>
            {clients.map(([id, n]) => (
              <option key={id} value={id}>{n}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-500">Camp</span>
          <select value={campId} onChange={(e) => { setCampId(e.target.value); setApplied({ clientId, campId: e.target.value, from, to, search }); }} className={sel}>
            <option value="">Choose camp…</option>
            {camps.filter((c) => !clientId || c.clientId === clientId).map((c) => (
              <option key={c.id} value={c.id}>{c.client} · {c.name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-500">Camp day from</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={sel} />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-500">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={sel} />
        </label>
        <label className="space-y-1 flex-1 min-w-[200px]">
          <span className="block text-[11px] font-bold text-slate-500">Search</span>
          <span className="relative block">
            <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && apply()} placeholder="Name, emp code, UHID, agency" className={`${sel} w-full pl-8`} />
          </span>
        </label>
        <button onClick={apply} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold">Apply</button>
      </div>

      {/* owner 26-12-2026: two options only – ORIGINAL set and DUPLICATE set, each with its own printed / pending */}
      <div className="grid sm:grid-cols-2 gap-3">
        <button type="button" onClick={() => chooseMode("original")} className={`text-left rounded-2xl border-2 p-4 transition ${mode === "original" ? "border-[#002642] bg-[#002642] text-white shadow-lg" : "border-slate-300 bg-white hover:border-[#002642]"}`}>
          <div className="text-lg font-black">ORIGINAL SET</div>
          <div className={`text-xs ${mode === "original" ? "text-slate-200" : "text-slate-500"}`}>Summary on pre-printed letterhead · test reports on plain paper (no letterhead) · lab reports = the lab&apos;s own copy · doctor signs + stamps by hand</div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold">
            <span>Complete: {rows ? oc.printed : "…"} / {rows ? ready : "…"}</span>
            <span>Summary pending: {rows ? oc.sum_pending : "…"}</span>
            <span>Pages pending: {rows ? oc.pages_pending : "…"}</span>
          </div>
        </button>
        <button type="button" onClick={() => chooseMode("duplicate")} className={`text-left rounded-2xl border-2 p-4 transition ${mode === "duplicate" ? "border-[#002642] bg-[#002642] text-white shadow-lg" : "border-slate-300 bg-white hover:border-[#002642]"}`}>
          <div className="text-lg font-black">DUPLICATE SET</div>
          <div className={`text-xs ${mode === "duplicate" ? "text-slate-200" : "text-slate-500"}`}>Full set (summary, lab reports, PFT, audio, X-ray, vision) on plain paper · our letterhead on the SUMMARY only (test reports as they are) · system sign + stamp</div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold">
            <span>Printed: {rows ? dc.printed : "…"} / {rows ? ready : "…"}</span>
            <span>Pending: {rows ? dc.pending : "…"}</span>
            {dc.downloaded > 0 && <span>At vendor: {dc.downloaded}</span>}
            {dc.failed > 0 && <span>Failed: {dc.failed}</span>}
          </div>
        </button>
      </div>

      {!mode ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-6 text-center text-sm text-slate-500">{applied.campId ? <>Choose <b>ORIGINAL SET</b> or <b>DUPLICATE SET</b>.</> : <>First choose the <b>client</b> and <b>camp</b> above.</>}</div>
      ) : (
      <>
      <div className={`grid grid-cols-2 sm:grid-cols-3 ${mode === "original" ? "lg:grid-cols-5" : "lg:grid-cols-6"} gap-2`}>
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`text-left border rounded-xl px-3 py-2 ${t.tone} ${tab === t.key ? "ring-2 ring-[#002642]/30" : "opacity-80 hover:opacity-100"}`}>
            <div className="flex items-center gap-1.5 text-xs font-bold">{t.icon}{t.label}</div>
            <div className="text-2xl font-black">{rows ? counts[t.key] : "…"}</div>
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {mode === "original" ? (
            <>
              <button onClick={() => printRows(chosen, "print", PRESET.origSummary)} disabled={!chosen.length || busyNow} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-40 inline-flex items-center gap-1.5" title="Load the PRE-PRINTED LETTERHEAD paper – our letterhead is left out">
                <Printer className="w-4 h-4" /> 1. Print SUMMARY – pre-printed letterhead paper ({chosen.length})
              </button>
              <button onClick={() => printRows(chosen, "print", PRESET.origPages)} disabled={!chosen.length || busyNow} className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-sm font-bold disabled:opacity-40 inline-flex items-center gap-1.5" title="Plain paper: PFT, audio, X-ray, ECG, vision (no lab – the lab gives the original)">
                <Printer className="w-4 h-4" /> 2. Print other pages – plain paper ({chosen.length})
              </button>
            </>
          ) : (
            <>
              <button onClick={() => printRows(chosen, "print", PRESET.duplicate)} disabled={!chosen.length || busyNow} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-40 inline-flex items-center gap-1.5" title="Straight to the connected printer">
                <Printer className="w-4 h-4" /> Print DUPLICATE set ({chosen.length})
              </button>
              <button onClick={() => printRows(chosen, "download", PRESET.duplicate)} disabled={!chosen.length || busyNow} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold disabled:opacity-40 inline-flex items-center gap-1.5" title="ZIP for the printing vendor / soft copy">
                <Download className="w-4 h-4" /> Download ZIP ({chosen.length})
              </button>
            </>
          )}
          {chosenDownloaded.length > 0 && (
            <button onClick={markDownloadedPrinted} className="px-4 py-2 rounded-xl bg-sky-700 text-white text-sm font-bold inline-flex items-center gap-1.5" title="The vendor has printed them – move to Printed">
              <CheckCircle2 className="w-4 h-4" /> Mark as printed ({chosenDownloaded.length})
            </button>
          )}
          {chosenUndo.length > 0 && !opts?.isVendor && (
            <button onClick={() => { setResetMode("download"); setResetFor(chosenUndo); setResetReason(""); }} className="px-3 py-2 rounded-xl border border-slate-400 text-slate-700 text-sm font-bold inline-flex items-center gap-1.5" title="Back to Print pending – asks the reason">
              <Undo2 className="w-4 h-4" /> Undo → Print pending ({chosenUndo.length})
            </button>
          )}
          {chosenPrinted.length > 0 && !opts?.isVendor && (
            <button onClick={() => { setResetMode("printed"); setResetFor(chosenPrinted); setResetReason(""); }} className="px-3 py-2 rounded-xl border border-amber-300 text-amber-800 text-sm font-bold inline-flex items-center gap-1.5" title="Back to pending for THIS set only – asks the reason">
              <Undo2 className="w-4 h-4" /> Remove from printed – {mode === "original" ? "original" : "duplicate"} ({chosenPrinted.length})
            </button>
          )}
          <label className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 ml-auto">
            Order:
            <select value={order} onChange={(e) => setOrder(e.target.value as "person" | "part")} className="px-2 py-1 border border-slate-300 rounded-lg bg-white font-normal">
              <option value="person">Person-wise, agency by agency</option>
              <option value="part">Part-wise (all Vision, then all PFT …)</option>
            </select>
          </label>
          {progress && (
            <span className="w-full text-xs text-slate-600 inline-flex items-center gap-2">
              {progress.done < progress.total && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {progress.done} / {progress.total} {progress.note}
            </span>
          )}
        </div>
        {mode === "original" && <div className="text-[11px] text-slate-500">Select people → <b>1.</b> load pre-printed letterhead paper → print summaries → <b>2.</b> load plain paper → print the other pages. Both come out agency → emp code, the same order as the duplicate. Put the lab&apos;s colour copy behind each summary.</div>}
        {error && <div className="text-sm text-rose-700">{error}</div>}
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-1.5 w-8">
                  <input type="checkbox" checked={printable.length > 0 && printable.every((r) => picked.has(r.employeeId))} onChange={(e) => { const n = new Set(picked); printable.forEach((r) => (e.target.checked ? n.add(r.employeeId) : n.delete(r.employeeId))); setPicked(n); }} />
                </th>
                {multiCamp && <th>Camp</th>}
                <th>UHID</th>
                <th>Emp code</th>
                <th>Name</th>
                <th>Agency</th>
                <th>Camp day</th>
                <th>Signed</th>
                <th>Print status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {!rows && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400"><Loader2 className="w-4 h-4 animate-spin inline" /> Loading…</td>
                </tr>
              )}
              {shown.map((r) => (
                <tr key={r.employeeId} className="border-b border-slate-100">
                  <td className="py-1.5">
                    <input type="checkbox" disabled={r.status === "not_signed"} checked={picked.has(r.employeeId)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(r.employeeId); else n.delete(r.employeeId); setPicked(n); }} />
                  </td>
                  {multiCamp && <td className="text-slate-500">{r.camp}</td>}
                  <td className="font-mono">{r.uhid}</td>
                  <td>{r.empCode}</td>
                  <td className="font-semibold">
                    {r.name}
                    {r.labInterim && <span className="ml-1 px-1.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold" title="The saved lab report is an interim report – the final report is still awaited">Final lab awaited</span>}
                  </td>
                  <td className="text-slate-500">{r.agency}</td>
                  <td>{r.day}</td>
                  <td>
                    {r.labReview ? (
                      <span className="text-amber-700 font-semibold" title={`Signed ${r.signedAt}; a lab report was added after the sign-off`}>Final lab added – doctor to confirm</span>
                    ) : (
                      r.signedAt || <span className="text-slate-400">Not signed</span>
                    )}
                  </td>
                  <td>
                    {r.status === "not_signed" ? (
                      <span className="text-slate-400">–</span>
                    ) : mode === "original" ? (
                      <span className="flex flex-col leading-tight">
                        {r.origSummaryAt ? <span className="text-emerald-700">✓ Summary · {r.origSummaryAt} · {r.origSummaryBy}</span> : <span className="text-amber-700 font-semibold">Summary not printed</span>}
                        {r.origPagesAt ? <span className="text-emerald-700">✓ Other pages · {r.origPagesAt} · {r.origPagesBy}</span> : <span className="text-orange-700 font-semibold">Other pages not printed</span>}
                      </span>
                    ) : st(r) === "printed" ? (
                      <span className="text-emerald-700">Printed{r.dupCount > 1 ? ` ×${r.dupCount}` : ""} · {r.dupAt} · {r.dupBy}</span>
                    ) : st(r) === "downloaded" ? (
                      <span className="text-sky-700 font-semibold">Downloaded · {r.downloadedAt} · {r.downloadedBy}</span>
                    ) : st(r) === "failed" ? (
                      <span className="text-rose-700 font-semibold" title={r.failReason}>Failed · {r.failReason}</span>
                    ) : (
                      <span className="text-amber-700 font-semibold">Print pending</span>
                    )}
                  </td>
                  <td className="text-right">
                    {r.status !== "not_signed" && (
                      <span className="inline-flex gap-1">
                        {mode === "original" ? (
                          <>
                            <button onClick={() => printRows([r], "print", PRESET.origSummary)} className="px-2 py-1 rounded-lg border border-slate-300 font-semibold inline-flex items-center gap-1" title="Summary on pre-printed letterhead paper">
                              <Printer className="w-3 h-3" /> Summary
                            </button>
                            <button onClick={() => printRows([r], "print", PRESET.origPages)} className="px-2 py-1 rounded-lg border border-slate-300 font-semibold inline-flex items-center gap-1" title="Other pages on plain paper">
                              <Printer className="w-3 h-3" /> Pages
                            </button>
                          </>
                        ) : (
                          <>
                            <button onClick={() => printRows([r], "print", PRESET.duplicate)} className="px-2 py-1 rounded-lg border border-slate-300 font-semibold inline-flex items-center gap-1" title="Print the duplicate set">
                              <Printer className="w-3 h-3" /> Print
                            </button>
                            <button onClick={() => printRows([r], "download", PRESET.duplicate)} className="px-2 py-1 rounded-lg border border-slate-300 font-semibold inline-flex items-center gap-1" title="Download PDF" aria-label="Download">
                              <Download className="w-3 h-3" />
                            </button>
                          </>
                        )}
                        {(mode === "original" ? r.origSummaryAt || r.origPagesAt : r.dupAt) && !opts?.isVendor && (
                          <button onClick={() => { setResetMode("printed"); setResetFor([r]); setResetReason(""); }} className="px-2 py-1 rounded-lg border border-amber-300 text-amber-800 font-semibold inline-flex items-center gap-1" title="Remove from printed – this set only (asks the reason)" aria-label="Remove from printed">
                            <Undo2 className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {rows && !shown.length && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400">Nobody here.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {resetFor && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !resetBusy && setResetFor(null)}>
          <div className="bg-white rounded-2xl w-full max-w-md p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-black text-[#002642]">{resetMode === "download" ? "Undo downloaded / failed" : "Remove from printed"} ({resetFor.length})</h3>
              <button onClick={() => setResetFor(null)} aria-label="Close" className="p-1 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">
              {resetFor.length === 1 ? `${resetFor[0].name} (${resetFor[0].uhid})` : `${resetFor.length} people`} will show as <b>Print pending</b> again. {resetMode === "download" ? "Their download history" : "Their print history"} is kept in the audit log.
            </p>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700">Reason *</span>
              <textarea value={resetReason} onChange={(e) => setResetReason(e.target.value)} rows={3} placeholder={resetMode === "download" ? "e.g. ZIP not sent to the vendor, downloaded by mistake" : "e.g. printer jammed, wrong paper, report corrected"} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
            </label>
            <div className="flex justify-end gap-2">
              <button onClick={() => setResetFor(null)} className="px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold">Cancel</button>
              <button
                disabled={resetReason.trim().length < 3 || resetBusy}
                onClick={async () => {
                  setResetBusy(true);
                  const who = resetFor.map((x) => ({ employeeId: x.employeeId, campId: x.campId }));
                  const r = resetMode === "download" ? await undoDownloadStatus(who, resetReason) : await resetPrintStatus(who, resetReason, mode === "original" ? ["ORIGINAL_SUMMARY", "ORIGINAL_PAGES"] : ["DUPLICATE"]);
                  setResetBusy(false);
                  if (!r.success) return alert(r.error);
                  setResetFor(null);
                  setPicked(new Set());
                  await load();
                }}
                className="px-4 py-2 rounded-xl bg-amber-600 text-white text-sm font-bold disabled:opacity-40"
              >
                {resetBusy ? "Saving…" : resetMode === "download" ? "Undo → Print pending" : "Remove from printed"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
