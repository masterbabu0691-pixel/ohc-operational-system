// src/app/hr/page.tsx
// CLIENT HR DASHBOARD (owner 02-12-2026): the company's own health-check picture – progress, fitness summary,
// employees + signed reports, follow-ups, downloads and "Contact Vyora". Only the signed-in person's company
// (checked on the server for every request). Phone: menu as tabs at the bottom; laptop: menu on the left.
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Building2,
  Clock3,
  Download,
  FileSpreadsheet,
  FileText,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  Receipt,
  Search,
  Send,
  Stethoscope,
  Users,
} from "lucide-react";
import { getCurrentUserSummary, logoutUser } from "@/actions/auth-actions";
import { getHrDashboard, getHrEmployees, getHrProgress, getMyHrMessages, getVyoraContact, sendHrMessage } from "@/actions/hr-actions";
import { notify } from "@/lib/notify";
import { ShiftMonitor } from "@/components/shared/ShiftMonitor";
import { CampZipButtons } from "@/components/shared/CampZipButtons";
import { HrEditEmployeeButton } from "@/components/hr/HrEditEmployeeButton";
import { BillingSection } from "@/components/hr/BillingSection";
import { CollectionReport } from "@/components/reports/CollectionReport";
import { getBillingLinkStatus } from "@/actions/billing-actions";
import { NotAttendedPanel } from "@/components/shared/NotAttendedPanel";
import { listEmployeeDetailRequests } from "@/actions/hr-edit-actions";
import { getEmployeeTestsForClient, listTestChangeRequests, requestTestChange } from "@/actions/visit-test-actions";

type Dash = Extract<Awaited<ReturnType<typeof getHrDashboard>>, { clientList: unknown }>;
type Emp = Awaited<ReturnType<typeof getHrEmployees>>["rows"][number];
type Contact = NonNullable<Awaited<ReturnType<typeof getVyoraContact>>>;
type Msg = Awaited<ReturnType<typeof getMyHrMessages>>[number];
type Section = "overview" | "employees" | "agencies" | "shifts" | "followups" | "downloads" | "reports" | "billing" | "contact";
type Progress = Awaited<ReturnType<typeof getHrProgress>>;

const FIT_LABEL: Record<string, string> = { FIT: "Fit", FIT_WITH_CONDITION: "Fit with condition", TEMPORARILY_UNFIT_FOLLOW_UP: "Follow-up", UNFIT: "Unfit" };
const FIT_COLOR: Record<string, string> = { FIT: "#10b981", FIT_WITH_CONDITION: "#f59e0b", TEMPORARILY_UNFIT_FOLLOW_UP: "#6366f1", UNFIT: "#ef4444" };
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const d = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "–");

function Donut({ parts, size = 132 }: { parts: { value: number; color: string }[]; size?: number }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const r = size / 2 - 12;
  const c = 2 * Math.PI * r;
  let off = 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef2f7" strokeWidth="16" />
      {total > 0 &&
        parts.map((p, i) => {
          const len = (p.value / total) * c;
          const el = <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth="16" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-off} transform={`rotate(-90 ${size / 2} ${size / 2})`} />;
          off += len;
          return el;
        })}
      <text x="50%" y="47%" textAnchor="middle" className="fill-[#002642]" style={{ font: "900 22px system-ui" }}>
        {total}
      </text>
      <text x="50%" y="62%" textAnchor="middle" className="fill-slate-400" style={{ font: "700 10px system-ui" }}>
        SIGNED
      </text>
    </svg>
  );
}

function Bar({ value, color = "#008C8C" }: { value: number; color?: string }) {
  return (
    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
      <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(100, value)}%`, background: color }} />
    </div>
  );
}

export default function HrDashboardPage() {
  const [me, setMe] = useState<{ name: string; role: string } | null>(null);
  const [section, setSection] = useState<Section>("overview");
  const [clientId, setClientId] = useState<string>("");
  const [campId, setCampId] = useState<string>("");
  const [dash, setDash] = useState<Dash | null>(null);
  const [error, setError] = useState("");
  const [contact, setContact] = useState<Contact | null>(null);

  const [billingOn, setBillingOn] = useState(false);
  useEffect(() => {
    getCurrentUserSummary().then(setMe);
    getVyoraContact().then(setContact);
    // Billing tab only once the billing CRM is linked (CRM_BASE_URL + secret set).
    getBillingLinkStatus().then((r) => setBillingOn(r.connected)).catch(() => setBillingOn(false));
  }, []);

  const load = useCallback(async () => {
    const r = await getHrDashboard({ clientId: clientId || null, campId: campId || null });
    if ("error" in r) return setError(r.error ?? "");
    setError("");
    setDash(r as Dash);
  }, [clientId, campId]);
  useEffect(() => {
    load();
  }, [load]);

  const isAdmin = me && !["CLIENT_HR", "CLIENT_COORDINATOR"].includes(me.role);
  const camp = dash?.camps?.find((c) => c.id === campId) ?? null;
  const t = camp ? camp.stats : dash?.totals;
  const hidden = Boolean(dash?.judgementHidden);

  const menu: { key: Section; label: string; icon: React.ElementType }[] = [
    { key: "overview", label: "Overview", icon: LayoutDashboard },
    { key: "employees", label: "Employees", icon: Users },
    { key: "agencies", label: "Agencies", icon: Building2 },
    { key: "shifts", label: "Shifts", icon: Clock3 },
    ...(hidden ? [] : [{ key: "followups" as Section, label: "Follow-ups", icon: Stethoscope }]),
    { key: "downloads", label: "Downloads", icon: Download },
    { key: "reports", label: "Reports", icon: BarChart3 },
    ...(billingOn ? [{ key: "billing" as Section, label: "Billing", icon: Receipt }] : []),
    { key: "contact", label: "Contact Vyora", icon: MessageCircle },
  ];

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-slate-50 via-white to-teal-50/60 lg:flex">
      {/* Laptop: left menu */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-[#001e38] text-white p-4 gap-1 sticky top-0 h-[100dvh]">
        <div className="px-2 pb-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/vyora-logo.png" alt="Vyora" className="h-9 w-auto bg-white rounded-lg p-1" />
          <div className="mt-3 text-[10px] font-bold uppercase tracking-widest text-teal-300">Client health portal</div>
        </div>
        {menu.map((m) => (
          <button key={m.key} onClick={() => setSection(m.key)} className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${section === m.key ? "bg-teal-500/20 text-white ring-1 ring-teal-400/40" : "text-slate-300 hover:bg-white/5"}`}>
            <m.icon className="w-4 h-4" /> {m.label}
          </button>
        ))}
        <div className="mt-auto border-t border-white/10 pt-3 px-2 space-y-2">
          <div className="text-xs font-semibold truncate">{me?.name}</div>
          <form action={logoutUser}>
            <button className="flex items-center gap-2 text-xs text-slate-300 hover:text-white">
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          </form>
        </div>
      </aside>

      <main className="flex-1 min-w-0 pb-24 lg:pb-8">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#002642] via-[#004d61] to-[#008C8C] text-white px-4 sm:px-8 pt-5 pb-16 relative overflow-hidden">
          <div className="absolute -right-10 -top-10 w-56 h-56 rounded-full bg-teal-300/10 blur-2xl" />
          <div className="relative flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-widest text-teal-200 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" /> Occupational health dashboard
              </div>
              <h1 className="text-xl sm:text-3xl font-black tracking-tight mt-1 break-words">{dash?.client?.name ?? (isAdmin ? "Choose a company" : "Loading…")}</h1>
              <div className="text-xs text-teal-100/80 mt-1">
                Welcome{me ? `, ${me.name}` : ""}
                {isAdmin && (
                  <a href="/admin" className="ml-2 underline font-bold text-white">← Back to admin</a>
                )}
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
              {isAdmin && dash?.clientList && (
                <select value={clientId} onChange={(e) => { setClientId(e.target.value); setCampId(""); }} className="w-full sm:w-56 px-3 py-2 rounded-xl text-sm font-bold text-[#002642] bg-white/95">
                  <option value="">Choose company…</option>
                  {dash.clientList.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              )}
              {dash?.camps && dash.camps.length > 0 && (
                <select value={campId} onChange={(e) => setCampId(e.target.value)} className="w-full sm:w-64 px-3 py-2 rounded-xl text-sm font-bold text-[#002642] bg-white/95">
                  <option value="">All camps ({dash.camps.length})</option>
                  {dash.camps.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} · {d(c.startDate)}</option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        <div className="px-4 sm:px-8 -mt-10 relative space-y-5">
          {error && <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-800">{error}</div>}
          {!dash?.client && !error && isAdmin && <div className="p-6 rounded-2xl bg-white border text-sm text-slate-500">Choose a company above to see its dashboard as its HR sees it.</div>}

          {dash?.client && t && section === "overview" && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: "Registered", value: t.total, icon: Users, tint: "from-slate-700 to-slate-500" },
                  { label: "Checked in", value: t.checkedIn, icon: Activity, tint: "from-[#004d61] to-[#008C8C]", sub: `${pct(t.checkedIn, t.total)}% of registered` },
                  { label: "Reports ready", value: t.signed, icon: FileText, tint: "from-emerald-600 to-emerald-400", sub: `${pct(t.signed, t.checkedIn)}% of checked in` },
                  { label: "Reports pending", value: Math.max(0, t.checkedIn - t.signed), icon: HeartPulse, tint: "from-amber-500 to-orange-400" },
                ].map((k) => (
                  <div key={k.label} className="bg-white rounded-2xl p-4 shadow-lg shadow-slate-200/60 border border-slate-100">
                    <div className={`w-9 h-9 rounded-xl bg-gradient-to-br ${k.tint} flex items-center justify-center text-white shadow`}>
                      <k.icon className="w-4 h-4" />
                    </div>
                    <div className="mt-3 text-2xl sm:text-3xl font-black text-[#002642]">{k.value.toLocaleString("en-IN")}</div>
                    <div className="text-xs font-bold text-slate-500">{k.label}</div>
                    {k.sub && <div className="text-[11px] text-slate-400 mt-0.5">{k.sub}</div>}
                  </div>
                ))}
              </div>

              <div className="grid lg:grid-cols-5 gap-4">
                <div className="lg:col-span-2 bg-white rounded-2xl p-5 shadow-lg shadow-slate-200/60 border border-slate-100">
                  <div className="text-sm font-black text-[#002642] flex items-center gap-2"><HeartPulse className="w-4 h-4 text-rose-500" /> Fitness summary</div>
                  {hidden ? (
                    <p className="text-xs text-slate-500 mt-3">Fitness results are not shown for your company (as agreed). Signed reports are available under Employees.</p>
                  ) : (
                    <div className="flex items-center gap-5 mt-4">
                      <Donut parts={[{ value: t.fit, color: FIT_COLOR.FIT }, { value: t.cond, color: FIT_COLOR.FIT_WITH_CONDITION }, { value: t.followUp, color: FIT_COLOR.TEMPORARILY_UNFIT_FOLLOW_UP }, { value: t.unfit, color: FIT_COLOR.UNFIT }]} />
                      <div className="space-y-2 text-sm flex-1 min-w-0">
                        {[["FIT", t.fit], ["FIT_WITH_CONDITION", t.cond], ["TEMPORARILY_UNFIT_FOLLOW_UP", t.followUp], ["UNFIT", t.unfit]].map(([k, v]) => (
                          <div key={k as string} className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: FIT_COLOR[k as string] }} />
                            <span className="flex-1 text-slate-600 text-xs font-semibold">{FIT_LABEL[k as string]}</span>
                            <span className="font-black text-[#002642]">{v as number}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-3 bg-white rounded-2xl p-5 shadow-lg shadow-slate-200/60 border border-slate-100">
                  <div className="text-sm font-black text-[#002642] flex items-center gap-2"><BarChart3 className="w-4 h-4 text-[#008C8C]" /> Camp progress</div>
                  <div className="mt-3 space-y-3 max-h-72 overflow-y-auto pr-1">
                    {(dash.camps ?? []).length === 0 && <p className="text-xs text-slate-400">No camps yet.</p>}
                    {(dash.camps ?? []).filter((c) => !campId || c.id === campId).map((c) => (
                      <button key={c.id} onClick={() => setCampId(c.id)} className="w-full text-left p-3 rounded-xl border border-slate-100 hover:border-teal-300 hover:bg-teal-50/40 transition">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#002642] break-words">{c.name}</div>
                            <div className="text-[11px] text-slate-400">{c.location} · {d(c.startDate)}{c.endDate !== c.startDate ? ` – ${d(c.endDate)}` : ""}</div>
                          </div>
                          <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${c.completed ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{c.completed ? "Completed" : "In progress"}</span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-3 text-[11px] text-slate-500">
                          <div>Checked in {c.stats.checkedIn}/{c.stats.total}<Bar value={pct(c.stats.checkedIn, c.stats.total)} /></div>
                          <div>Reports {c.stats.signed}/{c.stats.checkedIn}<Bar value={pct(c.stats.signed, c.stats.checkedIn)} color="#10b981" /></div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {dash.departments && dash.departments.length > 0 && (
                <div className="bg-white rounded-2xl p-5 shadow-lg shadow-slate-200/60 border border-slate-100">
                  <div className="text-sm font-black text-[#002642] mb-3">By department</div>
                  <div className="space-y-2.5">
                    {dash.departments.map((dp) => (
                      <div key={dp.department} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[180px_minmax(0,1fr)_auto] gap-x-3 gap-y-1 items-center text-xs">
                        <div className="font-semibold text-slate-700 truncate">{dp.department}</div>
                        <div className="text-right font-bold text-[#002642] sm:order-3">{dp.signed}/{dp.total}</div>
                        <div className="col-span-2 sm:col-span-1 sm:order-2 flex h-2.5 rounded-full overflow-hidden bg-slate-100">
                          {hidden ? (
                            <div style={{ width: `${pct(dp.signed, dp.total)}%`, background: "#10b981" }} />
                          ) : (
                            <>
                              <div style={{ width: `${pct(dp.fit, dp.total)}%`, background: FIT_COLOR.FIT }} />
                              <div style={{ width: `${pct(dp.cond, dp.total)}%`, background: FIT_COLOR.FIT_WITH_CONDITION }} />
                              <div style={{ width: `${pct(dp.followUp, dp.total)}%`, background: FIT_COLOR.TEMPORARILY_UNFIT_FOLLOW_UP }} />
                              <div style={{ width: `${pct(dp.unfit, dp.total)}%`, background: FIT_COLOR.UNFIT }} />
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {dash?.client && section === "employees" && (
            <>
              {!isAdmin && <MyTestRequests />}
              {!isAdmin && <MyDetailRequests />}
              <EmployeesSection clientId={clientId} campId={campId} hidden={hidden} canEdit={!isAdmin} />
            </>
          )}
          {dash?.client && section === "agencies" && <AgenciesSection clientId={clientId} campId={campId} company={dash.client.name} />}
          {dash?.client && section === "shifts" &&
            (campId ? (
              <ShiftMonitor campId={campId} />
            ) : (
              <div className="p-4 rounded-2xl bg-white border border-slate-200 text-sm text-slate-600">Choose a camp at the top to see who is pending, not attended or absconded per shift.</div>
            ))}
          {dash?.client && section === "followups" && !hidden && <FollowUpsSection dash={dash} />}
          {dash?.client && section === "downloads" && <DownloadsSection dash={dash} campId={campId} setCampId={setCampId} />}
          {dash?.client && section === "reports" && <CollectionReport fixedCampId={campId || undefined} />}
          {dash?.client && section === "billing" && <BillingSection clientId={clientId} canDispute={!isAdmin} />}
          {section === "contact" && <ContactSection contact={contact} canMessage={!isAdmin} campId={campId} />}

          <p className="text-[10px] text-center text-slate-400 pt-4">Confidential medical information of {dash?.client?.name ?? "your company"} · Vyora Healthcare Pvt. Ltd. · Every download is recorded.</p>
        </div>
      </main>

      {/* Phone: menu at the bottom */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid" style={{ gridTemplateColumns: `repeat(${menu.length}, minmax(0, 1fr))` }}>
        {menu.map((m) => (
          <button key={m.key} onClick={() => { setSection(m.key); window.scrollTo({ top: 0, behavior: "smooth" }); }} className={`flex flex-col items-center gap-0.5 py-2 text-[10px] font-bold ${section === m.key ? "text-[#008C8C]" : "text-slate-400"}`}>
            <m.icon className="w-5 h-5" />
            <span className="truncate max-w-full px-0.5">{m.label.replace(" Vyora", "")}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function EmployeesSection({ clientId, campId, hidden, canEdit }: { clientId: string; campId: string; hidden: boolean; canEdit: boolean }) {
  const [rows, setRows] = useState<Emp[]>([]);
  const [more, setMore] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "pending" | "ready" | "followup">("all");
  const [loading, setLoading] = useState(false);
  // 07-12-2026: where each person is still pending + agency filter
  const [agencyId, setAgencyId] = useState("");
  const [pendingAt, setPendingAt] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  useEffect(() => {
    getHrProgress({ clientId: clientId || null, campId: campId || null }).then(setProgress);
  }, [clientId, campId]);
  const query = useMemo(() => ({ clientId: clientId || null, campId: campId || null, search, status, agencyId: agencyId || null, pendingAt: pendingAt || null }), [clientId, campId, search, status, agencyId, pendingAt]);
  const load = useCallback(
    async (offset = 0) => {
      setLoading(true);
      const r = await getHrEmployees({ ...query, offset });
      setRows((prev) => (offset ? [...prev, ...r.rows] : r.rows));
      setMore(r.more);
      setLoading(false);
    },
    [query]
  );
  useEffect(() => {
    const tm = setTimeout(() => load(0), 300);
    return () => clearTimeout(tm);
  }, [load]);
  const downloadExcel = async () => {
    const r = await getHrEmployees({ ...query, limit: 5000 });
    const XLSX = await import("xlsx");
    const sheet = XLSX.utils.json_to_sheet(
      r.rows.map((e) => ({
        "Emp code": e.empCode ?? "",
        Name: e.name,
        UHID: e.uhid ?? "",
        Department: e.department ?? "",
        Agency: e.agency ?? "Direct Payroll",
        "Checked in": e.checkedIn ? "Yes" : "No",
        "Pending at": e.checkedIn ? e.pending.map((p) => p.label).join(", ") : "Not checked in",
        Report: e.signed ? "Ready" : "Pending",
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Employees");
    XLSX.writeFile(wb, `employees_pending_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100 space-y-3">
      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, employee code, UHID, department" className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm" />
        </div>
        <select value={pendingAt} onChange={(e) => setPendingAt(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white" title="Show people still pending at this desk">
          <option value="">Pending at: any desk</option>
          <option value="not_checked_in">Not checked in yet</option>
          {(progress?.desks ?? []).map((d) => (
            <option key={d.station} value={d.station}>
              Pending at {d.label} ({d.pending})
            </option>
          ))}
        </select>
        <select value={agencyId} onChange={(e) => setAgencyId(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white">
          <option value="">All agencies</option>
          {(progress?.agencies ?? []).map((a) => (
            <option key={a.agencyId} value={a.agencyId}>
              {a.agency} ({a.total})
            </option>
          ))}
        </select>
        <button onClick={downloadExcel} className="px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-[#002642] inline-flex items-center gap-1.5 justify-center" title="This list as Excel">
          <FileSpreadsheet className="w-4 h-4" /> Excel
        </button>
        <div className="flex gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold overflow-x-auto">
          {(["all", "ready", "pending", ...(hidden ? [] : ["followup"])] as const).map((s) => (
            <button key={s} onClick={() => setStatus(s as typeof status)} className={`px-3 py-1.5 rounded-lg whitespace-nowrap ${status === s ? "bg-white text-[#002642] shadow" : "text-slate-500"}`}>
              {s === "all" ? "All" : s === "ready" ? "Report ready" : s === "pending" ? "Pending" : "Follow-up"}
            </button>
          ))}
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        {rows.map((e) => (
          <div key={e.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-[#002642] break-words">{e.name}</div>
              <div className="text-[11px] text-slate-400">{[e.empCode, e.department, e.agency ?? "Direct Payroll", e.uhid].filter(Boolean).join(" · ")}</div>
              {e.checkedIn && e.pending.length > 0 && (
                <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                  <span className="font-bold text-amber-700">Pending at:</span>
                  {e.pending.map((p) => (
                    <span key={p.station} className={`px-1.5 py-0.5 rounded-md font-bold ${p.station === "PATHOLOGY_LAB" || p.station === "OFFICE_DOCTOR_REVIEW" ? "bg-slate-100 text-slate-600" : "bg-amber-50 text-amber-800 border border-amber-200"}`}>
                      {p.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {!e.checkedIn ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500">Not checked in</span>
              ) : e.signed ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">Report ready</span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700">Report pending</span>
              )}
              {e.fitness && <span className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white" style={{ background: FIT_COLOR[e.fitness] ?? "#64748b" }}>{FIT_LABEL[e.fitness] ?? e.fitness}</span>}
              {e.validTill && <span className="text-[10px] text-slate-400">valid till {d(e.validTill)}</span>}
              {canEdit && <HrEditEmployeeButton employeeId={e.id} name={e.name} onSaved={() => load(0)} />}
              {!e.signed && <TestRequestButton employeeId={e.id} name={e.name} />}
              {e.signed && (
                <>
                  <a href={`/api/reports/employee-pdf?camp=${encodeURIComponent(e.campId)}&employee=${encodeURIComponent(e.id)}`} className="px-2.5 py-1.5 rounded-lg bg-[#002642] text-white text-[11px] font-bold inline-flex items-center gap-1">
                    <FileText className="w-3 h-3" /> Report PDF
                  </a>
                  <a href={`/print/card?camp=${encodeURIComponent(e.campId)}&ids=${encodeURIComponent(e.id)}&signed=1`} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold">
                    Health card
                  </a>
                </>
              )}
            </div>
          </div>
        ))}
        {!loading && rows.length === 0 && <p className="py-6 text-center text-sm text-slate-400">No employees found.</p>}
      </div>
      {more && (
        <button onClick={() => load(rows.length)} disabled={loading} className="w-full py-2 rounded-xl border border-slate-200 text-sm font-bold text-[#002642]">
          {loading ? "Loading…" : "Show more"}
        </button>
      )}
    </div>
  );
}

/** Agency-wise progress (owner 07-12-2026): per agency how many came, finished the camp desks, are still pending. */
function AgenciesSection({ clientId, campId, company }: { clientId: string; campId: string; company: string }) {
  const [p, setP] = useState<Progress | null>(null);
  useEffect(() => {
    setP(null);
    getHrProgress({ clientId: clientId || null, campId: campId || null }).then(setP);
  }, [clientId, campId]);
  const rows = p?.agencies ?? [];
  const sum = rows.reduce((a, r) => ({ total: a.total + r.total, checkedIn: a.checkedIn + r.checkedIn, campDone: a.campDone + r.campDone, deskPending: a.deskPending + r.deskPending, notCheckedIn: a.notCheckedIn + r.notCheckedIn, signed: a.signed + r.signed }), { total: 0, checkedIn: 0, campDone: 0, deskPending: 0, notCheckedIn: 0, signed: 0 });
  const excel = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const line = (r: Omit<(typeof rows)[number], "agencyId" | "agency"> & { agency: string }) => ({ Agency: r.agency, Total: r.total, "Checked in": r.checkedIn, "Camp desks done": r.campDone, "Still at desks": r.deskPending, "Not checked in": r.notCheckedIn, "Report ready": r.signed });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...rows.map(line), line({ ...sum, agency: "TOTAL" })]), "Agencies");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((p?.desks ?? []).map((d) => ({ Desk: d.label, "People pending": d.pending }))), "Pending per desk");
    XLSX.writeFile(wb, `agencies_${company.replace(/[^A-Za-z0-9]+/g, "_")}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  if (!p) return <div className="p-6 text-center text-sm text-slate-400">Loading…</div>;
  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="font-black text-[#002642]">Agency-wise progress</h3>
          <button onClick={excel} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-[#002642] inline-flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4" /> Excel
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-2">Agency / contractor</th>
                <th className="py-2 px-2 text-right">Total</th>
                <th className="py-2 px-2 text-right">Checked in</th>
                <th className="py-2 px-2 text-right">Camp done</th>
                <th className="py-2 px-2 text-right">Still at desks</th>
                <th className="py-2 px-2 text-right">Not came</th>
                <th className="py-2 pl-2 text-right">Report ready</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[...rows, { ...sum, agency: "TOTAL", agencyId: "__total" }].map((r) => (
                <tr key={r.agencyId} className={r.agencyId === "__total" ? "font-black text-[#002642] bg-slate-50" : ""}>
                  <td className="py-2 pr-2 font-semibold">{r.agency}</td>
                  <td className="py-2 px-2 text-right">{r.total}</td>
                  <td className="py-2 px-2 text-right">{r.checkedIn}</td>
                  <td className="py-2 px-2 text-right text-emerald-700">{r.campDone}</td>
                  <td className="py-2 px-2 text-right text-amber-700">{r.deskPending}</td>
                  <td className="py-2 px-2 text-right text-slate-500">{r.notCheckedIn}</td>
                  <td className="py-2 pl-2 text-right">{r.signed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="py-4 text-center text-sm text-slate-400">No employees yet.</p>}
      </div>
      {(p.desks ?? []).length > 0 && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100">
          <h3 className="font-black text-[#002642] mb-3">Pending per desk (checked-in people)</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {p.desks.map((d) => (
              <div key={d.station} className="rounded-xl border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500 font-semibold">{d.label}</div>
                <div className="text-xl font-black text-amber-700">{d.pending}</div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 mt-2">Lab report and Doctor sign-off are done after the camp. To see who is pending at a desk: Employees → &quot;Pending at&quot;.</p>
        </div>
      )}
      <NotAttendedPanel campId={campId || null} clientId={clientId || "own"} title="Not attended – who did not come (agency-wise)" />
    </div>
  );
}

function FollowUpsSection({ dash }: { dash: Dash }) {
  const list = dash.followUps ?? [];
  const campName = (id: string) => dash.camps?.find((c) => c.id === id)?.name ?? "";
  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(list.map((f) => ({ Name: f.name, "Employee code": f.empCode ?? "", Department: f.department ?? "", Result: FIT_LABEL[f.status] ?? f.status, "Follow-up date": f.followUpDate ?? "", Camp: campName(f.campId) })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Follow-ups");
    XLSX.utils.sheet_add_aoa(ws, [[`Confidential – ${dash.client?.name ?? ""} – downloaded ${new Date().toLocaleString("en-IN")} – Vyora Healthcare`]], { origin: { r: list.length + 2, c: 0 } });
    XLSX.writeFile(wb, `follow-ups_${(dash.client?.name ?? "company").replace(/[^A-Za-z0-9]+/g, "_")}.xlsx`);
  };
  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <div className="text-sm font-black text-[#002642]">Employees needing attention ({list.length})</div>
          <div className="text-[11px] text-slate-400">Fit with condition, follow-up and unfit – from signed reports.</div>
        </div>
        {list.length > 0 && (
          <button onClick={exportExcel} className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4" /> Excel
          </button>
        )}
      </div>
      <div className="divide-y divide-slate-100">
        {list.map((f) => (
          <div key={f.id} className="py-2.5 flex items-center gap-3">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: FIT_COLOR[f.status] }} />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-[#002642] break-words">{f.name}</div>
              <div className="text-[11px] text-slate-400">{[f.empCode, f.department, campName(f.campId)].filter(Boolean).join(" · ")}</div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[11px] font-bold" style={{ color: FIT_COLOR[f.status] }}>{FIT_LABEL[f.status]}</div>
              {f.followUpDate && <div className="text-[10px] text-slate-400">by {d(f.followUpDate)}</div>}
            </div>
          </div>
        ))}
        {list.length === 0 && <p className="py-6 text-center text-sm text-slate-400">Nobody needs a follow-up. 🎉</p>}
      </div>
    </div>
  );
}

function DownloadsSection({ dash, campId, setCampId }: { dash: Dash; campId: string; setCampId: (v: string) => void }) {
  const camps = dash.camps ?? [];
  const items = campId
    ? [
        { label: "Client Excel report", sub: "5 sheets: summary, all employees, results, follow-ups, pending", href: `/api/reports/camp-excel?camp=${encodeURIComponent(campId)}`, icon: FileSpreadsheet, tint: "bg-emerald-600" },
        { label: "Print summaries", sub: "All signed A4 summaries, ready to print", href: `/print/summary?camp=${encodeURIComponent(campId)}&signed=1&lh=1`, icon: FileText, tint: "bg-[#002642]", blank: true },
        { label: "Print health cards", sub: "All signed health cards (A4 sheet)", href: `/print/card?camp=${encodeURIComponent(campId)}&signed=1&layout=a4`, icon: HeartPulse, tint: "bg-[#008C8C]", blank: true },
      ]
    : [];
  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100 space-y-3">
      <div className="text-sm font-black text-[#002642]">Downloads</div>
      {campId && (
        <div className="space-y-1">
          <div className="text-[11px] text-slate-500">All employee reports – one signed PDF per employee (summary + every report)</div>
          <CampZipButtons campId={campId} />
        </div>
      )}
      {!campId && (
        <div className="space-y-2">
          <p className="text-xs text-slate-500">Choose the camp:</p>
          {camps.map((c) => (
            <button key={c.id} onClick={() => setCampId(c.id)} className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-teal-300 text-sm font-bold text-[#002642]">
              {c.name} <span className="text-[11px] font-normal text-slate-400">· {d(c.startDate)} · {c.stats.signed} reports ready</span>
            </button>
          ))}
          {camps.length === 0 && <p className="text-sm text-slate-400">No camps yet.</p>}
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-3">
        {items.map((i) => (
          <a key={i.label} href={i.href} target={i.blank ? "_blank" : undefined} rel="noreferrer" className="p-4 rounded-2xl border border-slate-100 hover:shadow-md transition flex gap-3 items-start">
            <div className={`w-10 h-10 rounded-xl ${i.tint} text-white flex items-center justify-center shrink-0`}>
              <i.icon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#002642]">{i.label}</div>
              <div className="text-[11px] text-slate-400">{i.sub}</div>
            </div>
          </a>
        ))}
      </div>
      {campId && <p className="text-[11px] text-slate-400">Downloads carry your name and the date, and are recorded.</p>}
    </div>
  );
}

function ContactSection({ contact, canMessage, campId }: { contact: Contact | null; canMessage: boolean; campId: string }) {
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const loadMsgs = useCallback(async () => setMsgs(canMessage ? await getMyHrMessages() : []), [canMessage]);
  useEffect(() => {
    loadMsgs();
  }, [loadMsgs]);
  const waText = useMemo(() => encodeURIComponent("Hello Vyora, this is regarding our health check-up camp."), []);
  const send = async () => {
    setBusy(true);
    const r = await sendHrMessage({ subject, message, campId: campId || null });
    setBusy(false);
    if (!r.success) return alert(r.error);
    setSubject("");
    setMessage("");
    notify("Message sent to Vyora. You will see the reply here.", { title: "Sent" });
    loadMsgs();
  };
  const none = contact && !contact.whatsappLink && !contact.phoneLink && !contact.email;
  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-3 gap-3">
        <a href={contact?.whatsappLink ? `https://wa.me/${contact.whatsappLink}?text=${waText}` : undefined} target="_blank" rel="noreferrer" className={`p-4 rounded-2xl text-white shadow-lg flex items-center gap-3 ${contact?.whatsappLink ? "bg-gradient-to-br from-emerald-500 to-green-600" : "bg-slate-300 pointer-events-none"}`}>
          <MessageCircle className="w-7 h-7" />
          <div><div className="font-black">WhatsApp</div><div className="text-[11px] opacity-90">{contact?.whatsapp || "Not set yet"}</div></div>
        </a>
        <a href={contact?.phoneLink ? `tel:+${contact.phoneLink}` : undefined} className={`p-4 rounded-2xl text-white shadow-lg flex items-center gap-3 ${contact?.phoneLink ? "bg-gradient-to-br from-[#002642] to-[#004d61]" : "bg-slate-300 pointer-events-none"}`}>
          <Phone className="w-7 h-7" />
          <div><div className="font-black">Call us</div><div className="text-[11px] opacity-90">{contact?.phone || "Not set yet"}</div></div>
        </a>
        <a href={contact?.email ? `mailto:${contact.email}` : undefined} className={`p-4 rounded-2xl text-white shadow-lg flex items-center gap-3 ${contact?.email ? "bg-gradient-to-br from-[#008C8C] to-teal-500" : "bg-slate-300 pointer-events-none"}`}>
          <Mail className="w-7 h-7" />
          <div className="min-w-0"><div className="font-black">Email</div><div className="text-[11px] opacity-90 truncate">{contact?.email || "Not set yet"}</div></div>
        </a>
      </div>
      {contact?.hours && <p className="text-xs text-slate-500 text-center">Support hours: {contact.hours}</p>}
      {none && contact?.canEdit && <p className="text-xs text-amber-700 text-center">Super Admin: fill in WhatsApp / phone / email in Card & Report Settings → Contact for clients.</p>}

      {canMessage && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100 space-y-3">
          <div className="text-sm font-black text-[#002642] flex items-center gap-2"><Send className="w-4 h-4 text-[#008C8C]" /> Send a message to Vyora</div>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject (e.g. report needed urgently)" className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" maxLength={150} />
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Your message" rows={4} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" maxLength={3000} />
          <button onClick={send} disabled={busy || !subject.trim() || !message.trim()} className="px-4 py-2.5 rounded-xl bg-[#002642] text-white text-sm font-bold disabled:opacity-40 inline-flex items-center gap-2">
            <Send className="w-4 h-4" /> {busy ? "Sending…" : "Send"}
          </button>
          {msgs.length > 0 && (
            <div className="pt-2 space-y-2">
              <div className="text-xs font-bold text-slate-500">Your messages</div>
              {msgs.map((m) => (
                <div key={m.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-sm space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#002642] break-words">{m.subject}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${m.status === "OPEN" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>{m.status === "OPEN" ? "Waiting" : m.status === "ANSWERED" ? "Answered" : "Closed"}</span>
                  </div>
                  <div className="text-xs text-slate-600 whitespace-pre-wrap break-words">{m.message}</div>
                  <div className="text-[10px] text-slate-400">{m.fromName} · {new Date(m.createdAt).toLocaleString("en-IN")}</div>
                  {m.reply && (
                    <div className="mt-1 p-2 rounded-lg bg-teal-50 border border-teal-100 text-xs text-teal-900 whitespace-pre-wrap break-words">
                      <b>Vyora:</b> {m.reply}
                      <div className="text-[10px] text-teal-700/70 mt-0.5">{m.repliedByName} · {m.repliedAt ? new Date(m.repliedAt).toLocaleString("en-IN") : ""}</div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Client HR asks Vyora to add / remove a test for one employee (Vyora approves). */
function TestRequestButton({ employeeId, name }: { employeeId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [tests, setTests] = useState<Awaited<ReturnType<typeof getEmployeeTestsForClient>>>([]);
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) getEmployeeTestsForClient(employeeId).then(setTests);
  }, [open, employeeId]);
  const t = tests.find((x) => x.id === pick);
  const send = async () => {
    if (!t) return;
    setBusy(true);
    const r = await requestTestChange({ employeeId, serviceId: t.id, action: t.has ? "REMOVE" : "ADD", note });
    setBusy(false);
    if (!r.success) return alert(r.error);
    notify(r.success && "applied" in r && r.applied ? `Done: ${t.has ? "removed" : "added"} ${t.name} for ${name}.` : `Request sent: ${t.has ? "remove" : "add"} ${t.name} for ${name}. Vyora will confirm.`, { title: "Sent", scrollTop: false });
    setOpen(false);
    setPick("");
    setNote("");
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold text-[#002642]">
        Request test change
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] bg-slate-950/50 flex items-end sm:items-center justify-center p-3" onClick={() => !busy && setOpen(false)}>
          <div className="w-full max-w-md bg-white rounded-2xl p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="text-base font-black text-[#002642]">Request a test change</div>
            <div className="text-xs text-slate-500">{name} · Vyora confirms the change.</div>
            <div className="flex flex-wrap gap-1.5">
              {tests.map((x) => (
                <button key={x.id} type="button" onClick={() => setPick(x.id)} className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${pick === x.id ? "bg-[#002642] text-white border-[#002642]" : x.has ? "bg-teal-50 border-teal-200 text-teal-900" : "border-dashed border-slate-300 text-slate-600"}`}>
                  {x.has ? "✓ " : "+ "}
                  {x.name}
                </button>
              ))}
              {tests.length === 0 && <span className="text-xs text-slate-400">Loading…</span>}
            </div>
            {t && <div className="text-sm font-bold">{t.has ? `Remove ${t.name}` : `Add ${t.name}`}</div>}
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold">Cancel</button>
              <button type="button" disabled={!t || busy} onClick={send} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold disabled:opacity-40">{busy ? "Sending…" : "Send request"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Client HR: their test-change requests and Vyora's decisions. */
function MyTestRequests() {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listTestChangeRequests>>>([]);
  useEffect(() => {
    listTestChangeRequests("all").then(setRows);
  }, []);
  if (!rows.length) return null;
  return (
    <div className="bg-white rounded-2xl p-4 shadow-lg shadow-slate-200/60 border border-slate-100 space-y-2">
      <div className="text-sm font-black text-[#002642]">Your test-change requests</div>
      {rows.slice(0, 20).map((r) => (
        <div key={r.id} className="flex items-center justify-between gap-2 text-xs border-b border-slate-100 py-1.5">
          <span className="min-w-0 break-words">
            {r.action === "ADD" ? "Add" : "Remove"} <b>{r.testName}</b> – {r.employeeName} ({r.empCode})
          </span>
          <span className={`shrink-0 px-2 py-0.5 rounded-full font-bold ${r.status === "OPEN" ? "bg-amber-100 text-amber-700" : r.status === "APPROVED" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
            {r.status === "OPEN" ? "Waiting" : r.status === "APPROVED" ? "Approved" : "Rejected"}
          </span>
        </div>
      ))}
    </div>
  );
}

/** HR's own requests to change employee details (07-12-2026) and what Vyora decided. */
function MyDetailRequests() {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listEmployeeDetailRequests>>>([]);
  useEffect(() => {
    listEmployeeDetailRequests("all").then(setRows);
  }, []);
  if (!rows.length) return null;
  return (
    <div className="bg-white rounded-2xl p-4 shadow-lg shadow-slate-200/60 border border-slate-100 space-y-2">
      <div className="text-sm font-black text-[#002642]">Your detail-change requests</div>
      {rows.slice(0, 20).map((r) => (
        <div key={r.id} className="flex items-start justify-between gap-2 text-xs border-b border-slate-100 py-1.5">
          <span className="min-w-0 break-words">
            <b>{r.employeeName}</b> ({r.empCode}): {r.lines.map((l) => `${l.field} → ${l.to}`).join(", ")}
            {r.status === "REJECTED" && r.decisionNote ? <span className="block text-rose-700">Reason: {r.decisionNote}</span> : null}
          </span>
          <span className={`shrink-0 px-2 py-0.5 rounded-full font-bold ${r.status === "OPEN" ? "bg-amber-100 text-amber-700" : r.status === "APPROVED" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
            {r.status === "OPEN" ? "Waiting" : r.status === "APPROVED" ? "Approved" : "Rejected"}
          </span>
        </div>
      ))}
    </div>
  );
}
