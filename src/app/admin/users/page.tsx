// src/app/admin/users/page.tsx
"use client";

import React, { useState, useEffect } from "react";
import {
  getAdminUsers,
  createOrUpdateUser,
  uploadStaffDocument,
  getStaffDocuments,
  getCampStaffAttendance,
  approveStaffAttendance,
  getFilteredAuditLogs,
} from "@/actions/admin-actions";
import { getSpecialistConfig } from "@/actions/specialist-actions";
import { listDesks } from "@/actions/desk-actions";
import type { CustomDesk } from "@/lib/desks";
import { secureUnlockAccount, getCurrentUserSummary } from "@/actions/auth-actions";
import { setUserPermissions } from "@/actions/admin-actions";
import { resetTwoStepFor } from "@/actions/mfa-actions";
import { assignStaffToCamp, removeStaffFromCamp } from "@/actions/camp-staff-actions";
import { CAMP_DAY_ROLES } from "@/lib/policy";
import { EXTRA_PERMISSIONS } from "@/lib/policy";
import { getClientsForCamp, getCampsList } from "@/actions/camp-actions";
import { UserPlus, Check, Unlock, Upload, Clock, FileText, CheckCircle2, XCircle } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";

type AdminTab = "USERS" | "ATTENDANCE" | "LOGS";

export default function AdminUsersPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>("USERS");
  const [staffSearch, setStaffSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [usersList, setUsersList] = useState<any[]>([]);
  const [isSuper, setIsSuper] = useState(false);
  useEffect(() => {
    getCurrentUserSummary().then((me) => setIsSuper(me?.role === "SUPER_ADMIN"));
  }, []);
  // 04-12-2026: camps of camp-day staff, changed right here
  const campAdd = async (u: { id: string; camps?: { id: string }[] | null }, campId: string) => {
    if (!campId) return;
    const r = await assignStaffToCamp({ campId, userIds: [u.id] });
    if (!r.success) return alert(r.error);
    const c = camps.find((x) => x.id === campId);
    setUsersList((list) => list.map((x) => (x.id === u.id ? { ...x, camps: [...(x.camps ?? []).filter((y: { id: string }) => y.id !== campId), { id: campId, name: c?.name ?? campId, ended: false }] } : x)));
  };
  const campRemove = async (u: { id: string; name: string }, campId: string, campName: string) => {
    if (!confirm(`Remove ${u.name} from ${campName}?`)) return;
    const r = await removeStaffFromCamp({ campId, userId: u.id });
    if (!r.success) return alert(r.error);
    setUsersList((list) => list.map((x) => (x.id === u.id ? { ...x, camps: (x.camps ?? []).filter((y: { id: string }) => y.id !== campId) } : x)));
  };
  // Super Admin: switch an extra permission on / off for one user (saved at once, logged).
  // 0029: Super Admin switches off another person's two-step login (lost phone).
  const resetTwoStep = async (u: { id: string; name: string }) => {
    if (!window.confirm(`Switch off two-step login for ${u.name}? They can sign in with only the password until they turn it on again.`)) return;
    const r = await resetTwoStepFor(u.id);
    if (!r.success) window.alert(r.error);
    await loadData();
  };

  const togglePermission = async (u: { id: string; extraPermissions?: string[] }, key: string) => {
    const now = Array.isArray(u.extraPermissions) ? u.extraPermissions : [];
    const next = now.includes(key) ? now.filter((k) => k !== key) : [...now, key];
    const r = await setUserPermissions({ userId: u.id, permissions: next });
    if (!r.success) return alert(r.error);
    setUsersList((list) => list.map((x) => (x.id === u.id ? { ...x, extraPermissions: next } : x)));
  };
  const [clients, setClients] = useState<any[]>([]);
  const [camps, setCamps] = useState<any[]>([]);
  const [staffDocs, setStaffDocs] = useState<any[]>([]);
  const [attendanceList, setAttendanceList] = useState<any[]>([]);
  const [logsList, setLogsList] = useState<any[]>([]);

  // User Form State
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<any>("NURSE");
  const [assignedClientId, setAssignedClientId] = useState("");
  // 0035: Print Vendor – clients it may print for
  const [printClientIds, setPrintClientIds] = useState<string[]>([]);
  const [assignedStation, setAssignedStation] = useState("SPIROMETRY_PFT");
  // More desks for one technician (e.g. PFT + Audiometry), besides the main desk.
  const [extraStations, setExtraStations] = useState<string[]>([]);
  // Desks added in Desks & Samples settings (a "new role" desk gets DESK_STAFF logins).
  const [desks, setDesks] = useState<CustomDesk[]>([]);
  useEffect(() => {
    listDesks().then((r) => setDesks(r.desks));
  }, []);
  const newRoleDesks = desks.filter((d) => d.active && d.staffMode === "NEW_ROLE");
  const BUILT_IN_DESKS: Record<string, string> = { SPIROMETRY_PFT: "PFT", AUDIOMETRY: "Audiometry", ECG: "ECG", CHEST_XRAY: "X-Ray", EXIT_DESK: "Exit desk" };
  const deskName = (code: string | null | undefined) => desks.find((d) => d.code === code)?.name ?? (code ? BUILT_IN_DESKS[code] : undefined);
  const [isActive, setIsActive] = useState(true);
  const [qualification, setQualification] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [registrationCouncil, setRegistrationCouncil] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [specialties, setSpecialties] = useState<string[]>([]);
  const isDoctorRole = ["FIELD_DOCTOR", "OFFICE_DOCTOR", "DOCTOR_EXAMINER", "SPECIALIST_DOCTOR"].includes(role);
  const isClientRole = role === "CLIENT_HR" || role === "CLIENT_COORDINATOR";
  useEffect(() => {
    getSpecialistConfig()
      .then((r) => setSpecialties(r.config.specialties))
      .catch(() => setSpecialties([]));
  }, []);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("");

  // Filters
  const [attCampId, setAttCampId] = useState("");
  const [logFilterType, setLogFilterType] = useState<"ALL" | "STAFF" | "CLIENT" | "EMPLOYEE">("ALL");
  const [logQuery, setLogQuery] = useState("");

  const loadData = async () => {
    const [u, c, cmps, docs] = await Promise.all([
      getAdminUsers(),
      getClientsForCamp(),
      getCampsList(),
      getStaffDocuments(),
    ]);
    setUsersList(u);
    setClients(c);
    setCamps(cmps);
    setStaffDocs(docs);
  };

  const loadAttendance = async () => {
    const rows = await getCampStaffAttendance(attCampId || undefined);
    setAttendanceList(rows);
  };

  const loadLogs = async () => {
    const rows = await getFilteredAuditLogs({ filterType: logFilterType, query: logQuery });
    setLogsList(rows);
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (activeTab === "ATTENDANCE") loadAttendance();
    if (activeTab === "LOGS") loadLogs();
  }, [activeTab, attCampId, logFilterType]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email) {
      alert("Please provide name and email.");
      return;
    }

    if (isClientRole && !assignedClientId) {
      alert("Select the client this account is restricted to.");
      return;
    }

    setIsSaving(true);
    const res = await createOrUpdateUser({
      name,
      email,
      password: password || undefined,
      role,
      assignedClientId: isClientRole ? assignedClientId : undefined,
      printClientIds: role === "PRINT_VENDOR" ? printClientIds : undefined,
      assignedStation: role === "DIAGNOSTIC_TECHNICIAN" || role === "DESK_STAFF" ? (assignedStation as any) : null,
      extraStations: role === "DIAGNOSTIC_TECHNICIAN" ? extraStations.filter((d) => d !== assignedStation) : [],
      isActive,
      qualification: isDoctorRole ? qualification : undefined,
      registrationNumber: isDoctorRole ? registrationNumber : undefined,
      registrationCouncil: isDoctorRole ? registrationCouncil : undefined,
      specialty: role === "SPECIALIST_DOCTOR" ? specialty : undefined,
    });
    setIsSaving(false);

    if (res.success) {
      setMessage(`User "${name}" saved with role ${role}.`);
      setName("");
      setEmail("");
      setPassword("");
      setQualification("");
      setRegistrationNumber("");
      setRegistrationCouncil("");
      setIsActive(true);
      setExtraStations([]);
      loadData();
    } else {
      alert("Error: " + res.error);
    }
  };

  // Load an existing account into the form for editing.
  const handleEditUser = (u: any) => {
    setName(u.name || "");
    setEmail(u.email || "");
    setPassword("");
    setRole(u.role);
    setAssignedClientId(u.assignedClientId || "");
    setPrintClientIds(Array.isArray(u.printClientIds) ? u.printClientIds : []);
    if (u.assignedStation) setAssignedStation(u.assignedStation);
    setExtraStations(Array.isArray(u.extraStations) ? u.extraStations : []);
    setIsActive(Boolean(u.isActive));
    setQualification(u.qualification || "");
    setRegistrationNumber(u.registrationNumber || "");
    setRegistrationCouncil(u.registrationCouncil || "");
    setSpecialty(u.specialty || "");
    setMessage("");
  };

  const handleUnlockUser = async (targetEmail: string) => {
    const res = await secureUnlockAccount(targetEmail);
    if (res.success) {
      setMessage(`Account ${targetEmail} unlocked.`);
      loadData();
    } else {
      alert("Unauthorized: " + res.error);
    }
  };

  const handleDocUpload = (userId: string, docType: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const res = await uploadStaffDocument({
        userId,
        docType,
        fileName: file.name,
        fileUrl: reader.result as string,
      });
      if (res.success) {
        setMessage(`Uploaded ${docType} (${file.name})`);
        loadData();
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApproveAttendance = async (attendanceId: string, status: "APPROVED" | "REJECTED") => {
    const res = await approveStaffAttendance({ attendanceId, status });
    if (res.success) loadAttendance();
    else alert(res.error);
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <BackButton fallbackHref="/admin" label="Back to Dashboard" />

      <div className="border-b border-slate-200 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#002642] tracking-tight">
            Staff Onboarding, Attendance & Security (RBAC)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage staff accounts with unique passwords, KYC/registration docs, camp attendance approvals, and audit logs.
          </p>
        </div>

        <div className="flex bg-slate-200/70 p-1 rounded-xl text-xs font-bold">
          <button
            onClick={() => setActiveTab("USERS")}
            className={`px-3.5 py-1.5 rounded-lg ${activeTab === "USERS" ? "bg-white text-[#002642] shadow-xs" : "text-slate-600"}`}
          >
            Staff & Docs
          </button>
          <button
            onClick={() => setActiveTab("ATTENDANCE")}
            className={`px-3.5 py-1.5 rounded-lg ${activeTab === "ATTENDANCE" ? "bg-white text-[#002642] shadow-xs" : "text-slate-600"}`}
          >
            Camp Attendance
          </button>
          <button
            onClick={() => setActiveTab("LOGS")}
            className={`px-3.5 py-1.5 rounded-lg ${activeTab === "LOGS" ? "bg-white text-[#002642] shadow-xs" : "text-slate-600"}`}
          >
            Audit Logs
          </button>
        </div>
      </div>

      {message && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center space-x-2">
          <Check className="w-4 h-4 text-emerald-600" />
          <span>{message}</span>
        </div>
      )}

      {/* TAB 1: USERS & ONBOARDING DOCS */}
      {activeTab === "USERS" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-[#002642] uppercase tracking-wider flex items-center space-x-2">
              <UserPlus className="w-4 h-4 text-[#008C8C]" />
              <span>Create / Update Staff</span>
            </h2>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Full Name *</label>
              <input type="text" placeholder="Dr. Rajesh Patel" value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Email Address *</label>
              <input type="email" placeholder="rajesh@vyorahealthcare.com" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Password (min 10 characters; leave blank to keep existing)
              </label>
              <input type="password" placeholder="Unique strong password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Workstation Role *</label>
              <select value={role} onChange={(e) => setRole(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white">
                <option value="RECEPTIONIST">Receptionist</option>
                <option value="NURSE">Nurse</option>
                <option value="PHLEBOTOMIST">Phlebotomist</option>
                <option value="LAB_TECHNICIAN">Lab Technician</option>
                <option value="DIAGNOSTIC_TECHNICIAN">Diagnostic Technician (X-Ray/ECG/PFT/Audio)</option>
                {newRoleDesks.length > 0 && <option value="DESK_STAFF">Desk staff (new role of an added desk)</option>}
                <option value="FIELD_DOCTOR">Field Doctor</option>
                <option value="OFFICE_DOCTOR">Office Doctor</option>
                <option value="DOCTOR_EXAMINER">Doctor Examiner</option>
                <option value="SPECIALIST_DOCTOR">Specialist Doctor (signs PFT / Audio / ECG / Vision reports)</option>
                <option value="CAMP_COORDINATOR">Camp Coordinator / Manager</option>
                <option value="MRD_OFFICER">MRD Archival Officer</option>
                <option value="CLIENT_HR">Client HR (Restricted)</option>
                <option value="CLIENT_COORDINATOR">Client Coordinator (Restricted)</option>
                <option value="AUDITOR">Auditor (Read-only oversight)</option>
                <option value="PRINT_VENDOR">Print Vendor (printing press – Print Centre only)</option>
                <option value="ADMIN">Admin</option>
                <option value="SUPER_ADMIN">Super Admin</option>
              </select>
            </div>

            {isDoctorRole && (
              <div className="space-y-2 rounded-lg border border-teal-200 bg-teal-50/50 p-3">
                <p className="text-[11px] text-teal-900">
                  Required for signing fitness certificates. Records are signed with this doctor&apos;s own name and
                  registration number.
                </p>
                {role === "SPECIALIST_DOCTOR" && (
                  <select value={specialty} onChange={(e) => setSpecialty(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white">
                    <option value="">-- Specialty --</option>
                    {specialties.map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}
                      </option>
                    ))}
                  </select>
                )}
                <input type="text" placeholder="Qualification (e.g. MBBS, AFIH)" value={qualification} onChange={(e) => setQualification(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
                <input type="text" placeholder="Medical registration number" value={registrationNumber} onChange={(e) => setRegistrationNumber(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
                <input type="text" placeholder="Registration council (e.g. Gujarat Medical Council)" value={registrationCouncil} onChange={(e) => setRegistrationCouncil(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
              </div>
            )}

            <label className="flex items-center space-x-2 text-xs text-slate-700">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              <span>Account active (unchecking signs the user out and blocks login)</span>
            </label>

            {role === "DIAGNOSTIC_TECHNICIAN" && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Assigned Diagnostic Station *</label>
                <select value={assignedStation} onChange={(e) => setAssignedStation(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white">
                  <option value="SPIROMETRY_PFT">PFT (Spirometry) Only</option>
                  <option value="AUDIOMETRY">Audiometry Only</option>
                  <option value="ECG">12-Lead ECG Only</option>
                  <option value="CHEST_XRAY">Chest X-Ray Only</option>
                  {desks
                    .filter((d) => d.active && d.staffMode === "EXISTING" && d.operatorRoles.includes("DIAGNOSTIC_TECHNICIAN"))
                    .map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.name} Only
                      </option>
                    ))}
                </select>
                <div className="mt-2">
                  <div className="text-[11px] font-medium text-slate-600 mb-1">Also works at (optional — e.g. one person covering two desks)</div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { code: "SPIROMETRY_PFT", name: "PFT (Spirometry)" },
                      { code: "AUDIOMETRY", name: "Audiometry" },
                      { code: "ECG", name: "12-Lead ECG" },
                      { code: "CHEST_XRAY", name: "Chest X-Ray" },
                      ...desks
                        .filter((d) => d.active && d.staffMode === "EXISTING" && d.operatorRoles.includes("DIAGNOSTIC_TECHNICIAN"))
                        .map((d) => ({ code: d.code, name: d.name })),
                    ]
                      .filter((d) => d.code !== assignedStation)
                      .map((d) => (
                        <label key={d.code} className="flex items-center gap-1.5 px-2 py-1 border border-slate-200 rounded-lg text-[11px] text-slate-800">
                          <input
                            type="checkbox"
                            checked={extraStations.includes(d.code)}
                            onChange={(e) =>
                              setExtraStations(e.target.checked ? [...extraStations, d.code] : extraStations.filter((x) => x !== d.code))
                            }
                          />
                          {d.name}
                        </label>
                      ))}
                  </div>
                </div>
              </div>
            )}

            {role === "DESK_STAFF" && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Desk (this login opens only this desk) *</label>
                <select value={assignedStation} onChange={(e) => setAssignedStation(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white">
                  <option value="">-- Choose desk --</option>
                  {newRoleDesks.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.roleLabel} – {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isClientRole && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Restricted To Client</label>
                <select value={assignedClientId} onChange={(e) => setAssignedClientId(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white">
                  <option value="">-- Select Client --</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            )}

            {role === "PRINT_VENDOR" && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Prints for these clients</label>
                <p className="text-[11px] text-slate-500 mb-1">Sees only the Print Centre for these clients (signed reports). Every page is watermarked “For printing only – vendor name”; downloads are logged and mark people Printed.</p>
                <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1">
                  {clients.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={printClientIds.includes(c.id)}
                        onChange={(e) => setPrintClientIds((list) => (e.target.checked ? [...list, c.id] : list.filter((x) => x !== c.id)))}
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              </div>
            )}

            <button type="submit" disabled={isSaving} className="w-full py-2 bg-[#008C8C] hover:bg-[#006e6e] text-white font-semibold text-xs rounded-lg shadow-sm">
              {isSaving ? "Saving..." : "Save Staff Account"}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            {/* 05-12-2026 (owner): modern staff list – search, role filter, cards */}
            <div className="px-4 sm:px-5 py-3 border-b border-slate-100 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                <div>
                  <div className="text-sm font-black text-[#002642]">Staff ({usersList.length})</div>
                  <div className="text-[11px] text-slate-500">{usersList.filter((u) => u.isActive).length} active · {usersList.filter((u) => !u.isActive).length} switched off</div>
                </div>
                <input value={staffSearch} onChange={(e) => setStaffSearch(e.target.value)} placeholder="Search name, email, desk or camp…" className="w-full sm:w-72 px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#008C8C] focus:ring-2 focus:ring-teal-100" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {["ALL", ...Array.from(new Set(usersList.map((u) => u.role as string)))].map((r) => (
                  <button key={r} type="button" onClick={() => setRoleFilter(r)} className={`px-2.5 py-1 rounded-full border text-[11px] font-bold transition ${roleFilter === r ? "bg-[#002642] border-[#002642] text-white" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>
                    {r === "ALL" ? "All" : r.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                    <span className="ml-1 opacity-60">{r === "ALL" ? usersList.length : usersList.filter((u) => u.role === r).length}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {usersList
                .filter((u) => roleFilter === "ALL" || u.role === roleFilter)
                .filter((u) => {
                  const t = staffSearch.trim().toLowerCase();
                  if (!t) return true;
                  const desksTxt = [u.assignedStation, ...(u.extraStations ?? [])].map((d: string) => deskName(d) ?? d).join(" ");
                  return `${u.name} ${u.email} ${u.role} ${desksTxt} ${(u.camps ?? []).map((c: { name: string }) => c.name).join(" ")} ${u.clientName ?? ""}`.toLowerCase().includes(t);
                })
                .map((u) => {
                  const userDocs = staffDocs.filter((d) => d.userId === u.id);
                  const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
                  const roleText = u.role === "DESK_STAFF" ? desks.find((d) => d.code === u.assignedStation)?.roleLabel || "Desk staff" : String(u.role).replace(/_/g, " ").toLowerCase().replace(/^\w/, (c: string) => c.toUpperCase());
                  const initials = String(u.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join("").toUpperCase();
                  const tone = ["SUPER_ADMIN", "ADMIN"].includes(u.role) ? "bg-[#002642] text-white" : /DOCTOR/.test(u.role) ? "bg-emerald-600 text-white" : ["CLIENT_HR", "CLIENT_COORDINATOR"].includes(u.role) ? "bg-amber-500 text-white" : "bg-[#008C8C] text-white";
                  const deskList = [u.assignedStation, ...(u.extraStations ?? [])].filter(Boolean) as string[];
                  return (
                    <div key={u.id} className={`px-4 sm:px-5 py-4 flex gap-3 sm:gap-4 hover:bg-slate-50/60 ${u.isActive ? "" : "opacity-60"}`}>
                      <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-black shrink-0 ${tone}`}>{initials}</div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[#002642]">{u.name}</span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">{roleText}</span>
                          {u.isActive ? <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">Active</span> : <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">Switched off</span>}
                          {locked && <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">Locked</span>}
                          {u.twoStepOn && <span className="px-2 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[10px] font-bold">2-step ON</span>}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{u.email}{u.lastLoginAt ? ` · last sign-in ${new Date(u.lastLoginAt).toLocaleDateString("en-IN")}` : ""}</div>
                        {deskList.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] font-bold text-slate-400 uppercase">Desks</span>
                            {deskList.map((d) => (
                              <span key={d} className="px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[10px] font-bold">{deskName(d) ?? d}</span>
                            ))}
                          </div>
                        )}
                        {u.clientName && <div className="text-[11px] text-slate-500">Client: <b>{u.clientName}</b></div>}
                        {u.registrationNumber && <div className="text-[11px] text-slate-500">Reg. No. {u.registrationNumber}</div>}
                        {["FIELD_DOCTOR", "OFFICE_DOCTOR", "DOCTOR_EXAMINER"].includes(u.role) && !u.registrationNumber && (
                          <div className="text-[11px] font-bold text-amber-700">No registration number – cannot sign</div>
                        )}
                        {(CAMP_DAY_ROLES as readonly string[]).includes(u.role) && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] font-bold text-slate-400 uppercase">Camps</span>
                            {(u.camps ?? []).length === 0 && <span className="text-[10px] text-slate-400">none</span>}
                            {(u.camps ?? []).map((c: { id: string; name: string; ended: boolean }) => (
                              <span key={c.id} className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-bold ${c.ended ? "border-rose-200 text-rose-700" : "border-teal-200 bg-teal-50 text-teal-800"}`}>
                                {c.name}{c.ended ? " (duty ended)" : ""}
                                <button type="button" onClick={() => campRemove(u, c.id, c.name)} aria-label="Remove from camp" className="hover:text-rose-600">✕</button>
                              </span>
                            ))}
                            <select value="" onChange={(e) => campAdd(u, e.target.value)} className="text-[10px] border border-slate-200 rounded-full px-2 py-0.5 bg-white">
                              <option value="">+ camp</option>
                              {camps.filter((c) => !(u.camps ?? []).some((y: { id: string }) => y.id === c.id)).map((c) => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                              ))}
                            </select>
                          </div>
                        )}
                        {isSuper && u.role !== "SUPER_ADMIN" && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] font-bold text-slate-400 uppercase">Extra</span>
                            {EXTRA_PERMISSIONS.map((p) => {
                              const on = (u.extraPermissions ?? []).includes(p.key);
                              return (
                                <button
                                  key={p.key}
                                  type="button"
                                  title={p.help}
                                  onClick={() => togglePermission(u, p.key)}
                                  className={`px-1.5 py-0.5 rounded-full border text-[10px] font-bold ${on ? "bg-emerald-50 border-emerald-300 text-emerald-700" : "border-slate-200 text-slate-400"}`}
                                >
                                  {on ? "✓ " : "+ "}
                                  {p.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <button type="button" onClick={() => handleEditUser(u)} className="px-3 py-1.5 text-xs font-bold border border-slate-200 hover:border-[#008C8C] hover:text-[#008C8C] text-slate-700 rounded-lg">
                          Edit
                        </button>
                        {locked && (
                          <button type="button" onClick={() => handleUnlockUser(u.email)} className="px-3 py-1.5 text-xs font-bold border border-emerald-200 bg-emerald-50 text-emerald-700 rounded-lg inline-flex items-center gap-1">
                            <Unlock className="w-3 h-3" /> Unlock
                          </button>
                        )}
                        {u.twoStepOn && isSuper && (
                          <button type="button" onClick={() => resetTwoStep(u)} className="text-[10px] font-bold text-rose-600 hover:underline" title="Lost phone: switch off two-step login for this person">
                            Reset 2-step
                          </button>
                        )}
                        <label className="text-[10px] font-bold text-slate-500 hover:text-[#008C8C] cursor-pointer inline-flex items-center gap-1" title="Upload KYC / certificate">
                          <Upload className="w-3 h-3" /> {userDocs.length ? `${userDocs.length} doc(s)` : "Add doc"}
                          <input type="file" accept="image/*,application/pdf" onChange={(e) => handleDocUpload(u.id, "KYC_CERT", e)} className="hidden" />
                        </label>
                      </div>
                    </div>
                  );
                })}
              {usersList.length > 0 && usersList.filter((u) => roleFilter === "ALL" || u.role === roleFilter).length === 0 && (
                <div className="py-6 text-center text-sm text-slate-400">No staff with this role.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CAMP STAFF ATTENDANCE & APPROVAL */}
      {activeTab === "ATTENDANCE" && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#002642] flex items-center space-x-2">
              <Clock className="w-4 h-4 text-[#008C8C]" />
              <span>Camp Staff Check-In / Check-Out & Coordinator Approval</span>
            </h2>
            <select value={attCampId} onChange={(e) => setAttCampId(e.target.value)} className="px-3 py-1.5 border rounded-xl text-xs font-bold">
              <option value="">All Camps</option>
              {camps.map((c) => (
                <option key={c.id} value={c.id}>[{c.clientName}] {c.name}</option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] border-b">
                <tr>
                  <th className="py-2.5 px-3">Staff</th>
                  <th className="py-2.5 px-3">Camp / Station</th>
                  <th className="py-2.5 px-3">Check-In</th>
                  <th className="py-2.5 px-3">Check-Out</th>
                  <th className="py-2.5 px-3">Approval</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendanceList.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 px-3 font-bold text-[#002642]">
                      {row.userName} <span className="text-[10px] font-normal text-slate-500">({row.userRole})</span>
                    </td>
                    <td className="py-2.5 px-3">{row.campName} • {row.station}</td>
                    <td className="py-2.5 px-3 font-mono">{new Date(row.checkInTime).toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-mono">{row.checkOutTime ? new Date(row.checkOutTime).toLocaleString() : "Active"}</td>
                    <td className="py-2.5 px-3 font-bold">
                      <span className={`px-2 py-0.5 rounded text-[10px] ${
                        row.approvalStatus === "APPROVED"
                          ? "bg-emerald-100 text-emerald-800"
                          : row.approvalStatus === "REJECTED"
                          ? "bg-rose-100 text-rose-700"
                          : "bg-amber-100 text-amber-800"
                      }`}>
                        {row.approvalStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-1">
                      {row.approvalStatus === "PENDING" && (
                        <>
                          <button onClick={() => handleApproveAttendance(row.id, "APPROVED")} className="px-2 py-1 bg-emerald-600 text-white rounded text-[10px] font-bold inline-flex items-center space-x-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Approve</span>
                          </button>
                          <button onClick={() => handleApproveAttendance(row.id, "REJECTED")} className="px-2 py-1 bg-rose-100 text-rose-700 rounded text-[10px] font-bold inline-flex items-center space-x-1">
                            <XCircle className="w-3 h-3" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: FILTERED AUDIT LOGS */}
      {activeTab === "LOGS" && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#002642] flex items-center space-x-2">
              <FileText className="w-4 h-4 text-indigo-600" />
              <span>Activity & Audit Logs</span>
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <select value={logFilterType} onChange={(e) => setLogFilterType(e.target.value as any)} className="px-2.5 py-1.5 border rounded-lg font-bold">
                <option value="ALL">All Logs</option>
                <option value="STAFF">By Individual Staff</option>
                <option value="CLIENT">By Client / Camp</option>
                <option value="EMPLOYEE">By Employee</option>
              </select>
              <input
                type="text"
                placeholder="Filter ID, role, or action..."
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && loadLogs()}
                className="px-3 py-1.5 border rounded-lg"
              />
              <button onClick={loadLogs} className="px-3 py-1.5 bg-[#002642] text-white rounded-lg font-bold">
                Search
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[450px]">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] border-b">
                <tr>
                  <th className="py-2 px-3">Timestamp</th>
                  <th className="py-2 px-3">Staff / Role</th>
                  <th className="py-2 px-3">Action</th>
                  <th className="py-2 px-3">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logsList.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-3 font-mono text-[11px]">{new Date(log.timestamp).toLocaleString()}</td>
                    <td className="py-2 px-3">{log.userId} ({log.userRole})</td>
                    <td className="py-2 px-3 font-bold text-indigo-700">{log.action}</td>
                    <td className="py-2 px-3 font-mono text-[11px]">{log.entityType}: {log.entityId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}