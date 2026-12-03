// src/app/admin/content/page.tsx
// Lists & Content (Super Admin): edit lists, names and report texts without code; every change logged.
"use client";

import React, { useEffect, useState } from "react";
import { getCms, getSettingsHistory, saveCms } from "@/actions/cms-actions";
import { DEFAULT_CMS, FITNESS_KEYS, NAMEABLE_STATIONS, type CmsContent } from "@/lib/cms";
import { getCurrentUserSummary } from "@/actions/auth-actions";
import { ExcelLayoutPanel } from "@/components/admin/ExcelLayoutPanel";

const inputCls = "w-full px-3 py-2.5 sm:py-2 border border-slate-300 rounded-lg text-sm sm:text-xs bg-white";
const FITNESS_HELP: Record<string, string> = {
  FIT: "Fit",
  FIT_WITH_CONDITION: "Fit with condition",
  TEMPORARILY_UNFIT_FOLLOW_UP: "Temporarily unfit / follow up",
  UNFIT: "Unfit",
};
const TEXT_FIELDS: { key: keyof CmsContent["texts"]; label: string }[] = [
  { key: "summaryTitle", label: "A4 summary title" },
  { key: "cardTitle", label: "Health card title (line 1)" },
  { key: "cardSubtitle", label: "Health card title (line 2)" },
  { key: "ohcNote", label: "Side note on the summary" },
];
type HistoryRow = Awaited<ReturnType<typeof getSettingsHistory>>[number];

function ListEditor({ title, help, items, onChange, locked }: { title: string; help: string; items: string[]; onChange: (v: string[]) => void; locked?: string }) {
  const [draft, setDraft] = useState("");
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length || items[j] === locked || items[i] === locked) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const add = () => {
    const t = draft.trim();
    if (!t || items.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    onChange([...items, t]);
    setDraft("");
  };
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-black text-[#002642]">{title}</div>
        <div className="text-[11px] text-slate-500">{help}</div>
      </div>
      <div className="space-y-1.5">
        {items.map((x, i) => (
          <div key={x + i} className="flex items-center gap-1.5">
            <input
              value={x}
              disabled={x === locked}
              onChange={(e) => onChange(items.map((y, j) => (j === i ? e.target.value : y)))}
              className={`${inputCls} ${x === locked ? "bg-slate-100 text-slate-500" : ""}`}
            />
            <button type="button" onClick={() => move(i, -1)} className="px-2.5 py-2 border border-slate-300 rounded-lg text-xs" aria-label="Move up">↑</button>
            <button type="button" onClick={() => move(i, 1)} className="px-2.5 py-2 border border-slate-300 rounded-lg text-xs" aria-label="Move down">↓</button>
            <button type="button" disabled={x === locked} onClick={() => onChange(items.filter((_, j) => j !== i))} className="px-2.5 py-2 border border-rose-200 text-rose-700 rounded-lg text-xs font-bold disabled:opacity-30">
              ✕
            </button>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} placeholder="Add an item…" className={inputCls} />
        <button type="button" onClick={add} className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-bold shrink-0">+ Add</button>
      </div>
    </div>
  );
}

function summarise(r: HistoryRow): string[] {
  const n = (r.newState ?? {}) as Record<string, unknown>;
  if (Array.isArray(n.changes)) return n.changes as string[];
  const p = (r.previousState ?? {}) as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(p), ...Object.keys(n)]));
  const out: string[] = [];
  for (const k of keys) {
    const a = JSON.stringify(p[k] ?? null), b = JSON.stringify(n[k] ?? null);
    if (a !== b) out.push(`${k}: ${a.length > 80 ? a.slice(0, 77) + "…" : a} → ${b.length > 80 ? b.slice(0, 77) + "…" : b}`);
  }
  return out.slice(0, 12);
}

export default function ContentPage() {
  const [content, setContent] = useState<CmsContent>(DEFAULT_CMS);
  const [loaded, setLoaded] = useState(false);
  const [isSuper, setIsSuper] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; list?: string[] } | null>(null);
  const [group, setGroup] = useState("settings");
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [openRow, setOpenRow] = useState<number | null>(null);

  useEffect(() => {
    Promise.all([getCms(), getCurrentUserSummary()]).then(([c, me]) => {
      setContent(c);
      setIsSuper(me?.role === "SUPER_ADMIN");
      setLoaded(true);
    });
  }, []);
  useEffect(() => {
    if (isSuper) getSettingsHistory({ group }).then(setHistory);
  }, [group, isSuper]);

  if (loaded && !isSuper) return <div className="p-6 text-sm text-slate-600">Only the Super Admin can edit lists and content.</div>;

  const set = <K extends keyof CmsContent>(k: K, v: CmsContent[K]) => setContent((c) => ({ ...c, [k]: v }));

  const save = async () => {
    setSaving(true);
    setMsg(null);
    const res = await saveCms(content);
    setSaving(false);
    if (!res.success) return setMsg({ ok: false, text: res.error });
    setContent(res.content);
    setMsg({ ok: true, text: "Saved and logged. Changes show on desks and new prints straight away.", list: res.changes });
    getSettingsHistory({ group }).then(setHistory);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-28">
      <div>
        <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Lists & Content</h1>
        <p className="text-xs text-slate-500 mt-1">
          Change lists, names and printed texts without any code. Every save is recorded with who, when and what changed (see Change history below).
          Other settings: tests & ranges in the Test Catalogue, desks and samples in Desks & Samples, letterhead / stamp / QR in Card & Report Settings.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <ListEditor
            title="Past history items (Field Doctor)"
            help="Tick list on the Field Doctor desk. “No significant history” always stays first."
            items={content.pastHistory}
            locked="No significant history"
            onChange={(v) => set("pastHistory", v)}
          />
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <ListEditor title="Co-morbidities (Field Doctor)" help="Each one asks for medicine and duration when ticked." items={content.comorbidities} onChange={(v) => set("comorbidities", v)} />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div>
          <div className="text-sm font-black text-[#002642]">Duty shifts (Reception · shift monitoring)</div>
          <div className="text-[11px] text-slate-500">
            Reception picks one of these at check-in for clients with shift-wise monitoring. “Words in client files” = how a client&apos;s Excel writes the shift (e.g. C, 3, III, NIGHT) – used to fill the shift automatically.
          </div>
        </div>
        {content.dutyShifts.map((sh, i) => (
          <div key={i} className="grid grid-cols-1 sm:grid-cols-[180px_1fr_auto] gap-2 items-center">
            <input value={sh.name} onChange={(e) => set("dutyShifts", content.dutyShifts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={inputCls} placeholder="Shift name" />
            <input
              value={sh.aliases.join(", ")}
              onChange={(e) => set("dutyShifts", content.dutyShifts.map((x, j) => (j === i ? { ...x, aliases: e.target.value.split(",").map((a) => a.trim()) } : x)))}
              className={inputCls}
              placeholder="Words in client files, comma separated"
            />
            <button type="button" disabled={content.dutyShifts.length <= 1} onClick={() => set("dutyShifts", content.dutyShifts.filter((_, j) => j !== i))} className="px-2.5 py-2 border border-rose-200 text-rose-700 rounded-lg text-xs font-bold disabled:opacity-30">
              ✕
            </button>
          </div>
        ))}
        <button type="button" onClick={() => set("dutyShifts", [...content.dutyShifts, { name: "", aliases: [] }])} className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-bold">
          + Add shift
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <ListEditor title="Employee types (Excel converter)" help="Chosen per client file in the converter (e.g. contract list = Contract, staff list = Permanent)." items={content.employeeTypes} onChange={(v) => set("employeeTypes", v)} />
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <div>
            <div className="text-sm font-black text-[#002642]">Excel converter – words in test columns</div>
            <div className="text-[11px] text-slate-500">What a cell means in a client&apos;s test column. Comma separated. Anything starting with “NO …” / “NOT …” always means not required; unknown words are shown for review, never assigned.</div>
          </div>
          {(
            [
              ["positive", "Means: do the test"],
              ["negative", "Means: not for this person"],
              ["done", "Means: already done – skip"],
              ["pending", "Means: still to do"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="block text-xs space-y-1">
              <span className="font-semibold text-slate-600">{label}</span>
              <input
                value={content.converterWords[k].join(", ")}
                onChange={(e) => set("converterWords", { ...content.converterWords, [k]: e.target.value.split(",").map((a) => a.trim()) })}
                className={inputCls}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div>
          <div className="text-sm font-black text-[#002642]">Fitness category names</div>
          <div className="text-[11px] text-slate-500">Printed on the summary, card stamp and Excel, and shown on the Office Doctor buttons. The four categories themselves stay.</div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {FITNESS_KEYS.map((k) => (
            <label key={k} className="text-xs space-y-1">
              <span className="font-semibold text-slate-600">{FITNESS_HELP[k]}</span>
              <input value={content.fitnessLabels[k]} onChange={(e) => set("fitnessLabels", { ...content.fitnessLabels, [k]: e.target.value })} className={inputCls} />
            </label>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="text-sm font-black text-[#002642]">Printed texts</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {TEXT_FIELDS.map((f) => (
            <label key={f.key} className="text-xs space-y-1">
              <span className="font-semibold text-slate-600">{f.label}</span>
              <input value={content.texts[f.key]} onChange={(e) => set("texts", { ...content.texts, [f.key]: e.target.value })} className={inputCls} />
            </label>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div>
          <div className="text-sm font-black text-[#002642]">Report email to the client</div>
          <div className="text-[11px] text-slate-500">
            Used by “Email reports to client” on the Coordinator page. You can use: {"{client} {camp} {signed} {total} {pending} {link} {validTill}"} and, in the update email, {"{newList}"}.
          </div>
        </div>
        <label className="block text-xs space-y-1">
          <span className="font-semibold text-slate-600">Subject</span>
          <input value={content.email.subject} onChange={(e) => set("email", { ...content.email, subject: e.target.value })} className={inputCls} />
        </label>
        <label className="block text-xs space-y-1">
          <span className="font-semibold text-slate-600">Text</span>
          <textarea rows={8} value={content.email.body} onChange={(e) => set("email", { ...content.email, body: e.target.value })} className={inputCls} />
        </label>
        <label className="block text-xs space-y-1">
          <span className="font-semibold text-slate-600">Update email – subject</span>
          <input value={content.email.updateSubject} onChange={(e) => set("email", { ...content.email, updateSubject: e.target.value })} className={inputCls} />
        </label>
        <label className="block text-xs space-y-1">
          <span className="font-semibold text-slate-600">Update email – text</span>
          <textarea rows={7} value={content.email.updateBody} onChange={(e) => set("email", { ...content.email, updateBody: e.target.value })} className={inputCls} />
        </label>
        <label className="block text-xs space-y-1 max-w-xs">
          <span className="font-semibold text-slate-600">Download link works for (days, 1–90)</span>
          <input type="number" min={1} max={90} value={content.email.linkDays} onChange={(e) => set("email", { ...content.email, linkDays: Number(e.target.value) })} className={inputCls} />
        </label>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div>
          <div className="text-sm font-black text-[#002642]">Desk names</div>
          <div className="text-[11px] text-slate-500">Name on reports, Excel, coordinator board and exit desk, and a short name for the health card.</div>
        </div>
        <div className="space-y-2">
          {NAMEABLE_STATIONS.map((st) => (
            <div key={st.station} className="grid grid-cols-[1fr_110px] sm:grid-cols-[1fr_1fr_140px] gap-2 items-center">
              <div className="hidden sm:block text-[11px] text-slate-400 font-mono">{st.station}</div>
              <input value={content.stationNames[st.station]?.label ?? ""} onChange={(e) => set("stationNames", { ...content.stationNames, [st.station]: { ...content.stationNames[st.station], label: e.target.value } })} className={inputCls} />
              <input value={content.stationNames[st.station]?.short ?? ""} maxLength={12} onChange={(e) => set("stationNames", { ...content.stationNames, [st.station]: { ...content.stationNames[st.station], short: e.target.value } })} className={inputCls} placeholder="Card" />
            </div>
          ))}
        </div>
      </div>

      {msg && (
        <div className={`p-3 rounded-xl text-xs font-bold ${msg.ok ? "bg-emerald-50 border border-emerald-200 text-emerald-800" : "bg-rose-50 border border-rose-200 text-rose-800"}`}>
          {msg.text}
          {msg.list?.length ? <ul className="mt-1 list-disc pl-5 font-normal">{msg.list.map((x) => <li key={x}>{x}</li>)}</ul> : null}
        </div>
      )}

      {isSuper && <ExcelLayoutPanel onSaved={() => getSettingsHistory({ group }).then(setHistory)} />}

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-sm font-black text-[#002642]">Change history</div>
            <div className="text-[11px] text-slate-500">Who changed what, and when (latest first). Tap a row to see before → after.</div>
          </div>
          <div className="flex gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold overflow-x-auto">
            {[
              ["settings", "Settings & content"],
              ["tests", "Tests & ranges"],
              ["clients", "Clients"],
              ["staff", "Staff"],
            ].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setGroup(k)} className={`shrink-0 px-3 py-2 sm:py-1 rounded-lg ${group === k ? "bg-white text-[#002642] shadow-xs" : "text-slate-500"}`}>
                {l}
              </button>
            ))}
          </div>
        </div>
        {history.length === 0 && <div className="text-xs text-slate-400 py-4 text-center">No changes recorded yet.</div>}
        <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
          {history.map((r) => (
            <div key={r.id} className="p-3 text-xs cursor-pointer" onClick={() => setOpenRow(openRow === r.id ? null : r.id)}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="font-mono text-slate-500">{new Date(r.timestamp).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
                <span className="font-bold text-[#002642]">{r.userName ?? "—"}</span>
                <span className="text-slate-400">{r.userRole.replace(/_/g, " ")}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 font-semibold">{r.action.replace(/_/g, " ").toLowerCase()}</span>
                <span className="text-slate-500 truncate">{r.entityId}</span>
              </div>
              {openRow === r.id && (
                <ul className="mt-2 list-disc pl-5 text-slate-600 space-y-0.5">
                  {summarise(r).map((x, i) => <li key={i} className="break-all">{x}</li>)}
                  {summarise(r).length === 0 && <li>No field-level details recorded.</li>}
                </ul>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="fixed bottom-0 inset-x-0 md:left-56 z-30 bg-white border-t border-slate-200 p-3 flex justify-end">
        <button type="button" disabled={saving || !loaded} onClick={save} className="w-full sm:w-auto px-6 py-3 sm:py-2.5 bg-[#008C8C] text-white rounded-xl text-sm font-bold disabled:opacity-50">
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
