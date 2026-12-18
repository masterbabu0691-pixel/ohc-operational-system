// Last Updated: 20-11-2026 16:32 IST
// src/app/clients/page.tsx
"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  getMasterServices,
  getAllClientsWithDetails,
  createClientWithPackage,
  updateClientWithPackage,
  type AdditionalContact,
} from "@/actions/client-actions";
import { getSpecialistConfig, listSpecialists } from "@/actions/specialist-actions";
import {
  Building2,
  Plus,
  Check,
  ShieldCheck,
  Stethoscope,
  RefreshCw,
  Pencil,
  Trash2,
  Users,
  Search,
  X,
} from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";

import { applyCampPackage, getClientRunningCampDiffs } from "@/actions/camp-package-actions";
import { PackageDiffText, ScopeChoice } from "@/components/shared/CampPackagePanel";
import type { PackageDiff, PackageScope } from "@/lib/camp-package-update";
import { DeleteToBinButton } from "@/components/admin/DeleteToBinButton";
import { DEFAULT_SLIP_SETTINGS, SLIP_SETTING_LABELS, normalizeSlipSettings, type SlipSettings } from "@/lib/checkin-slip";
interface ServiceItem {
  id: string;
  code: string;
  name: string;
  station: string;
  mainCategory?: string;
  subCategory?: string;
}

const MAIN_CATEGORY_LABELS: Record<string, string> = {
  VITALS_ANTHROPOMETRY: "1. Vitals & Anthropometry",
  DIAGNOSTICS: "2. Diagnostics (X-Ray / ECG / PFT / Audiometry)",
  PATHOLOGY: "3. Pathology (Blood / Urine / Stool / Special)",
  DOCTOR_FITNESS: "4. Doctor Systemic Exam & Fitness",
  CUSTOM_DESKS: "5. Other desks (added in Desks & Samples settings)",
};

const STRENGTH_OPTIONS = [
  "1-100",
  "101-250",
  "251-500",
  "501-1000",
  "1001-1500",
  "1501-2000",
  "2001-3000",
  "3000-5000",
  "5000+",
];

const CAMP_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function generateUniquePrefix(name: string) {
  const clean = name
    .trim()
    .replace(/[^a-zA-Z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  const prefix =
    clean.length >= 2
      ? `${clean[0].slice(0, 4)}-${clean[1].slice(0, 3)}`
      : (clean[0] || "CLI").slice(0, 6);
  const rand = Math.floor(100 + Math.random() * 900);
  return `${prefix.toUpperCase()}-${rand}`;
}

function inferMainCategory(srv: ServiceItem) {
  if (srv.mainCategory) return srv.mainCategory;
  if (srv.station === "PATHOLOGY_LAB" || srv.station === "PHLEBOTOMY") return "PATHOLOGY";
  if (
    srv.station === "VITALS_ANTHROPOMETRY" ||
    srv.station === "NURSING_STATION" ||
    srv.station === "VISION_SCREENING"
  ) {
    return "VITALS_ANTHROPOMETRY";
  }
  if (
    srv.station === "DOCTOR_EXAMINATION" ||
    srv.station === "FIELD_DOCTOR_EXAM" ||
    srv.station === "OFFICE_DOCTOR_REVIEW"
  ) {
    return "DOCTOR_FITNESS";
  }
  return "DIAGNOSTICS";
}

export default function ClientsPage() {
  const [servicesList, setServicesList] = useState<ServiceItem[]>([]);
  const [clientsList, setClientsList] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [editingPackageId, setEditingPackageId] = useState<string | null>(null);

  const [selectedServices, setSelectedServices] = useState<string[]>(["srv_vitals"]);
  const [clientName, setClientName] = useState("");
  const [clientCode, setClientCode] = useState("");
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [contactPerson, setContactPerson] = useState("");
  const [contactDesignation, setContactDesignation] = useState("");
  const [contactDepartment, setContactDepartment] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [totalStrength, setTotalStrength] = useState("101-250");
  const [campMonth, setCampMonth] = useState(CAMP_MONTHS[new Date().getMonth()]);
  const [hideJudgement, setHideJudgement] = useState(false);
  // owner 18-12-2026: ON by default – people who skip a station are still signed (that test prints blank)
  const [signNotDone, setSignNotDone] = useState(true);
  const [hideClientName, setHideClientName] = useState(false);
  const [hideAgencyName, setHideAgencyName] = useState(false);
  const [fitnessInStamp, setFitnessInStamp] = useState(false);
  // 0026: tests only for selected employees, and printing the date of joining
  const [optionalServices, setOptionalServices] = useState<string[]>([]);
  const [printDoj, setPrintDoj] = useState(false);
  const [shiftMonitoring, setShiftMonitoringOn] = useState(false);
  // 0031: check-in slip settings + HR may edit employee details
  const [slipSettings, setSlipSettings] = useState<SlipSettings>(DEFAULT_SLIP_SETTINGS);
  const [hrCanEdit, setHrCanEdit] = useState(false);
  // package change → running camps (ask each time)
  const [applyCamps, setApplyCamps] = useState<PackageDiff[]>([]);
  const [applyTicked, setApplyTicked] = useState<string[]>([]);
  const [applyScope, setApplyScope] = useState<PackageScope | "">("");
  const [applyBusy, setApplyBusy] = useState(false);
  const doApplyCamps = async () => {
    const needsScope = applyCamps.some((c) => applyTicked.includes(c.campId) && c.addedForEveryone.length);
    if (needsScope && !applyScope) return alert("Choose who gets the new test(s).");
    setApplyBusy(true);
    const done: string[] = [];
    for (const c of applyCamps.filter((x) => applyTicked.includes(x.campId))) {
      const r = await applyCampPackage({ campId: c.campId, scope: (applyScope || "upcoming_onsite") as PackageScope });
      done.push(r.success ? `${c.campName}: ${r.changedPeople} people updated` : `${c.campName}: ${r.error}`);
    }
    setApplyBusy(false);
    setApplyCamps([]);
    setSuccessMessage(done.length ? `Applied to running camps – ${done.join(" · ")}` : "Running camps left as they were.");
  };
  // Specialist sign-off: tests needing it for this client + default specialist { [station]: userId }
  const [specialistDefaults, setSpecialistDefaults] = useState<Record<string, string>>({});
  const [specRules, setSpecRules] = useState<{ station: string; specialty: string }[]>([]);
  const [specStations, setSpecStations] = useState<{ station: string; label: string }[]>([]);
  const [specialistsList, setSpecialistsList] = useState<{ id: string; name: string; specialty: string | null }[]>([]);
  useEffect(() => {
    Promise.all([getSpecialistConfig(), listSpecialists()])
      .then(([c, l]) => {
        setSpecRules(c.config.rules);
        setSpecStations(c.stations);
        setSpecialistsList(l);
      })
      .catch(() => undefined);
  }, []);
  const [validityMonths, setValidityMonths] = useState("12");
  const [additionalContacts, setAdditionalContacts] = useState<AdditionalContact[]>([]);
  const [agenciesInput, setAgenciesInput] = useState("Direct Payroll, Apex Labor Services");
  const [packageName, setPackageName] = useState("Standard Health Checkup Package");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");

  const loadData = async () => {
    const [srvData, cliData] = await Promise.all([
      getMasterServices(),
      getAllClientsWithDetails(),
    ]);
    setServicesList(srvData);
    setClientsList(cliData);
  };

  useEffect(() => {
    loadData();
  }, []);

  const groupedServices = useMemo(() => {
    const groups: Record<string, Record<string, ServiceItem[]>> = {
      VITALS_ANTHROPOMETRY: {},
      DIAGNOSTICS: {},
      PATHOLOGY: {},
      DOCTOR_FITNESS: {},
    };
    servicesList.forEach((srv) => {
      const mc = inferMainCategory(srv);
      const sub = srv.subCategory || srv.station || "General";
      if (!groups[mc]) groups[mc] = {};
      if (!groups[mc][sub]) groups[mc][sub] = [];
      groups[mc][sub].push(srv);
    });
    return groups;
  }, [servicesList]);

  const resetForm = () => {
    setEditingClientId(null);
    setEditingPackageId(null);
    setClientName("");
    setClientCode("");
    setCodeManuallyEdited(false);
    setContactPerson("");
    setContactDesignation("");
    setContactDepartment("");
    setEmail("");
    setPhone("");
    setAddress("");
    setTotalStrength("101-250");
    setCampMonth(CAMP_MONTHS[new Date().getMonth()]);
    setHideJudgement(false);
    setSignNotDone(true);
    setHideClientName(false);
    setHideAgencyName(false);
    setFitnessInStamp(false);
    setSpecialistDefaults({});
    setValidityMonths("12");
    setAdditionalContacts([]);
    setAgenciesInput("Direct Payroll, Apex Labor Services");
    setPackageName("Standard Health Checkup Package");
    setSelectedServices(["srv_vitals"]);
    setOptionalServices([]);
    setPrintDoj(false);
    setShiftMonitoringOn(false);
    setSlipSettings(DEFAULT_SLIP_SETTINGS);
    setHrCanEdit(false);
  };

  const handleEditClient = (c: any) => {
    setEditingClientId(c.id);
    setEditingPackageId(c.packageId || null);
    setClientName(c.name || "");
    setClientCode(c.code || "");
    setCodeManuallyEdited(true);
    setContactPerson(c.contactPerson || "");
    setContactDesignation(c.contactDesignation || "");
    setContactDepartment(c.contactDepartment || "");
    setEmail(c.email || "");
    setPhone(c.phone || "");
    setAddress(c.address || "");
    setTotalStrength(c.totalStrength || "101-250");
    setCampMonth(c.campMonth || CAMP_MONTHS[new Date().getMonth()]);
    setHideJudgement(Boolean(c.hideJudgementOnReports));
    setSignNotDone(Boolean((c as { signWithTestsNotDone?: boolean }).signWithTestsNotDone));
    setHideClientName(Boolean(c.hideClientNameOnReports));
    setHideAgencyName(Boolean(c.hideAgencyNameOnReports));
    setFitnessInStamp(Boolean(c.showFitnessInStamp));
    setPrintDoj(Boolean(c.printDoj));
    setShiftMonitoringOn(Boolean(c.shiftMonitoring));
    setSlipSettings(normalizeSlipSettings(c.slipSettings));
    setHrCanEdit(Boolean(c.hrCanEditEmployees));
    setOptionalServices(Array.isArray(c.optionalServiceIds) ? c.optionalServiceIds : []);
    setSpecialistDefaults(c.specialistDefaults && typeof c.specialistDefaults === "object" ? c.specialistDefaults : {});
    setValidityMonths(String(c.defaultValidityMonths ?? 12));
    setAdditionalContacts(Array.isArray(c.additionalContacts) ? c.additionalContacts : []);
    setAgenciesInput(
      c.agencies?.length > 0
        ? c.agencies.map((a: any) => a.name).join(", ")
        : "Direct Payroll"
    );
    setPackageName(c.packageName || "Standard Health Checkup Package");
    setSelectedServices(Array.isArray(c.selectedServiceIds) ? c.selectedServiceIds : []);
    setSuccessMessage("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleClientNameChange = (val: string) => {
    setClientName(val);
    if (!editingClientId && !codeManuallyEdited && val.trim().length >= 2) {
      setClientCode(generateUniquePrefix(val));
    }
  };

  const toggleService = (id: string) => {
    if (officeDoctorId && id === officeDoctorId) return; // 0030: always included (reports are signed there)
    setSelectedServices((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  // 0030 (owner 05-12-2026): the Office doctor review & sign-off is in every package – shown ticked and locked.
  const officeDoctorId = servicesList.find((s) => s.code === "SRV_OFFICE_REVIEW")?.id;
  useEffect(() => {
    if (officeDoctorId && !selectedServices.includes(officeDoctorId)) setSelectedServices((prev) => (prev.includes(officeDoctorId) ? prev : [...prev, officeDoctorId]));
  }, [officeDoctorId, selectedServices]);

  // Owner 05-12-2026: PFR is chosen with the PFT test – Yes = the PFT desk must enter PFR, No = no PFR box.
  const pfrService = servicesList.find((s) => s.code === "SRV_PFR");
  const setPfrWithPft = (pftId: string, on: boolean) => {
    if (!pfrService) return;
    setSelectedServices((prev) => (on ? Array.from(new Set([...prev, pfrService.id])) : prev.filter((x) => x !== pfrService.id)));
    // PFR follows PFT's "Everyone / Selected only"
    setOptionalServices((prev) => {
      const rest = prev.filter((x) => x !== pfrService.id);
      return on && prev.includes(pftId) ? [...rest, pfrService.id] : rest;
    });
  };

  const toggleCategoryAll = (items: ServiceItem[]) => {
    const ids = items.map((i) => i.id);
    const allSelected = ids.every((id) => selectedServices.includes(id));
    if (allSelected) {
      setSelectedServices((prev) => prev.filter((id) => !ids.includes(id) || id === officeDoctorId));
    } else {
      setSelectedServices((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const addContactRow = () => {
    setAdditionalContacts((prev) => [
      ...prev,
      { name: "", designation: "", department: "", email: "", phone: "" },
    ]);
  };

  const updateContactRow = (idx: number, field: keyof AdditionalContact, value: string) => {
    setAdditionalContacts((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const removeContactRow = (idx: number) => {
    setAdditionalContacts((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) {
      alert("Please provide client name");
      return;
    }

    setIsSubmitting(true);
    setSuccessMessage("");

    try {
      const agencyArray = agenciesInput
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);

      if (editingClientId) {
        const res = await updateClientWithPackage({
          id: editingClientId,
          name: clientName,
          code: clientCode,
          contactPerson,
          contactDesignation,
          contactDepartment,
          email,
          phone,
          address,
          totalStrength,
          campMonth,
          hideJudgementOnReports: hideJudgement,
          signWithTestsNotDone: signNotDone,
          hideClientNameOnReports: hideClientName,
          hideAgencyNameOnReports: hideAgencyName,
          showFitnessInStamp: fitnessInStamp,
          printDoj,
          shiftMonitoring,
          slipSettings,
          hrCanEditEmployees: hrCanEdit,
          optionalServiceIds: optionalServices,
          specialistDefaults,
          defaultValidityMonths: validityMonths,
          additionalContacts,
          agenciesList: agencyArray,
          packageId: editingPackageId,
          packageName,
          selectedServiceIds: selectedServices,
        });

        if (!res.success) {
          alert("Failed to update client: " + res.error);
          setIsSubmitting(false);
          return;
        }

        setSuccessMessage(
          `Client "${clientName}" updated with ${selectedServices.length} active services!`
        );
        // 04-12-2026: running camps keep the tests they were created with – offer to apply the change to them
        const savedClientId = editingClientId;
        resetForm();
        await loadData();
        const diffs = await getClientRunningCampDiffs(savedClientId);
        if ("camps" in diffs && diffs.camps && diffs.camps.length) {
          setApplyCamps(diffs.camps);
          setApplyTicked(diffs.camps.map((c) => c.campId));
          setApplyScope("");
        }
      } else {
        const res = await createClientWithPackage({
          name: clientName,
          code: clientCode,
          contactPerson,
          contactDesignation,
          contactDepartment,
          email,
          phone,
          address,
          totalStrength,
          campMonth,
          hideJudgementOnReports: hideJudgement,
          signWithTestsNotDone: signNotDone,
          hideClientNameOnReports: hideClientName,
          hideAgencyNameOnReports: hideAgencyName,
          showFitnessInStamp: fitnessInStamp,
          printDoj,
          shiftMonitoring,
          slipSettings,
          hrCanEditEmployees: hrCanEdit,
          optionalServiceIds: optionalServices,
          specialistDefaults,
          defaultValidityMonths: validityMonths,
          additionalContacts,
          agenciesList: agencyArray,
          packageName,
          selectedServiceIds: selectedServices,
        });

        if (!res.success) {
          alert("Failed to create client: " + res.error);
          setIsSubmitting(false);
          return;
        }

        setSuccessMessage(
          `Client "${clientName}" (${res.clientCode}) onboarded with ${selectedServices.length} active services!`
        );
        resetForm();
        await loadData();
      }
    } catch (err: any) {
      alert("Error: " + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredClients = clientsList.filter((c) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name?.toLowerCase().includes(q) ||
      c.code?.toLowerCase().includes(q) ||
      c.contactPerson?.toLowerCase().includes(q) ||
      c.campMonth?.toLowerCase().includes(q)
    );
  });

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-6 md:p-10">
      <div className="max-w-5xl mx-auto space-y-8">
        <BackButton fallbackHref="/admin" label="Back to Dashboard" />

        {applyCamps.length > 0 && (
          <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3">
            <div className="bg-white rounded-2xl p-5 max-w-lg w-full max-h-[90vh] overflow-y-auto space-y-3 shadow-xl">
              <div className="text-base font-black text-[#002642]">Apply this change to running camps?</div>
              <div className="text-xs text-slate-600">These camps were created before the change and still have their old tests. Tick the camps that should get the change.</div>
              {applyCamps.map((c) => (
                <label key={c.campId} className="flex items-start gap-2 p-2 rounded-xl border border-slate-200">
                  <input type="checkbox" checked={applyTicked.includes(c.campId)} onChange={(e) => setApplyTicked(e.target.checked ? [...applyTicked, c.campId] : applyTicked.filter((x) => x !== c.campId))} className="mt-1" />
                  <div className="flex-1">
                    <div className="text-sm font-bold text-[#002642]">{c.campName}</div>
                    <PackageDiffText d={c} />
                  </div>
                </label>
              ))}
              {applyCamps.some((c) => applyTicked.includes(c.campId) && c.addedForEveryone.length > 0) && <ScopeChoice value={applyScope} onChange={setApplyScope} disabled={applyBusy} />}
              <div className="flex flex-wrap gap-2 pt-1">
                <button onClick={doApplyCamps} disabled={applyBusy || !applyTicked.length} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold disabled:opacity-40">{applyBusy ? "Applying…" : `Apply to ${applyTicked.length} camp(s)`}</button>
                <button onClick={() => setApplyCamps([])} disabled={applyBusy} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold">Not now</button>
              </div>
              <div className="text-[11px] text-slate-500">You can also do this later on the Coordinator screen (it shows the change for that camp).</div>
            </div>
          </div>
        )}

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 pb-6">
          <div>
            <div className="flex items-center space-x-2 text-indigo-600 font-semibold text-sm">
              <Building2 className="w-4 h-4" />
              <span>Client Management</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 mt-1">
              {editingClientId ? `Edit Client: ${clientName}` : "Onboard Client & Dynamic Package"}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Configure contracted Main Stations & Sub-Tests per client. Only selected tests appear during camps and in Final Summaries.
            </p>
          </div>
          {editingClientId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-medium rounded-lg flex items-center space-x-1.5 self-start"
            >
              <X className="w-4 h-4" />
              <span>Cancel Edit</span>
            </button>
          )}
        </div>

        {successMessage && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-lg flex items-center space-x-3 text-sm">
            <Check className="w-5 h-5 text-emerald-600" />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-8">
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-800 flex items-center space-x-2">
              <ShieldCheck className="w-5 h-5 text-indigo-500" />
              <span>1. Client Information</span>
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Client / Company Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Tata Motors Plant"
                  value={clientName}
                  onChange={(e) => handleClientNameChange(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Client Code * (Auto-Generated Unique)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Auto-generated unique code"
                    value={clientCode}
                    onChange={(e) => {
                      setClientCode(e.target.value);
                      setCodeManuallyEdited(true);
                    }}
                    required
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setCodeManuallyEdited(false);
                      setClientCode(generateUniquePrefix(clientName || "CLIENT"));
                    }}
                    title="Regenerate unique code"
                    className="px-2.5 py-2 border border-slate-300 rounded-md hover:bg-slate-50 text-slate-600"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Primary Contact Person</label>
                <input
                  type="text"
                  placeholder="e.g. Amit Shah"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Designation</label>
                  <input
                    type="text"
                    placeholder="e.g. HR Head"
                    value={contactDesignation}
                    onChange={(e) => setContactDesignation(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Department</label>
                  <input
                    type="text"
                    placeholder="e.g. EHS / HR"
                    value={contactDepartment}
                    onChange={(e) => setContactDepartment(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Email / Phone</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="email"
                    placeholder="hr@client.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <input
                    type="tel"
                    placeholder="+91 98765-43210"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Total Employee Strength</label>
                  <select
                    value={totalStrength}
                    onChange={(e) => setTotalStrength(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {STRENGTH_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Month of Camp</label>
                  <select
                    value={campMonth}
                    onChange={(e) => setCampMonth(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {CAMP_MONTHS.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50 text-xs space-y-2">
              <div className="font-semibold text-slate-700">Summary &amp; health card for this client</div>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={hideClientName} onChange={(e) => setHideClientName(e.target.checked)} className="mt-0.5" />
                <span>Hide the client&apos;s company name</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={hideAgencyName} onChange={(e) => setHideAgencyName(e.target.checked)} className="mt-0.5" />
                <span>Hide the agency / contractor name</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={fitnessInStamp} onChange={(e) => setFitnessInStamp(e.target.checked)} className="mt-0.5" />
                <span>Show fitness word in the round stamp (e.g. FIT)</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={printDoj} onChange={(e) => setPrintDoj(e.target.checked)} className="mt-0.5" />
                <span>Print date of joining on summary and card (always stored)</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={shiftMonitoring} onChange={(e) => setShiftMonitoringOn(e.target.checked)} className="mt-0.5" />
                <span>Shift-wise monitoring (reception picks 1st / 2nd / Night / General; shift view for coordinator and HR)</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={hrCanEdit} onChange={(e) => setHrCanEdit(e.target.checked)} className="mt-0.5" />
                <span>Client HR may edit employee details directly (name, dept, DOB, phone, agency, selected tests – every change logged). Off: HR sends a change request for approval.</span>
              </label>
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold text-slate-800">Check-in slip (thermal printer at reception)</span>
                  <label className="flex items-center gap-2">
                    <span>Paper</span>
                    <select value={slipSettings.paper} onChange={(e) => setSlipSettings({ ...slipSettings, paper: e.target.value === "58" ? "58" : "80" })} className="px-2 py-1 border border-slate-300 rounded-md bg-white">
                      <option value="80">80 mm</option>
                      <option value="58">58 mm</option>
                    </select>
                  </label>
                </div>
                <div className="grid sm:grid-cols-2 gap-1.5">
                  {(Object.keys(SLIP_SETTING_LABELS) as (keyof typeof SLIP_SETTING_LABELS)[]).map((k) => (
                    <label key={k} className="flex items-start gap-2 cursor-pointer">
                      <input type="checkbox" checked={slipSettings[k]} onChange={(e) => setSlipSettings({ ...slipSettings, [k]: e.target.checked })} className="mt-0.5" />
                      <span>{SLIP_SETTING_LABELS[k]}</span>
                    </label>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2">
                <span>Certificate valid for</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={validityMonths}
                  onChange={(e) => setValidityMonths(e.target.value)}
                  className="w-16 px-2 py-1 border border-slate-300 rounded-md bg-white"
                />
                <span>months (default; an employee can have their own period)</span>
              </label>
            </div>

            {specRules.length > 0 && (
              <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50 text-xs space-y-1.5">
                <div className="font-semibold text-slate-700">Specialist sign-off on reports (default specialist; a camp can change it)</div>
                {specRules.map((r) => (
                  <label key={r.station} className="flex items-center gap-2">
                    <span className="w-28 text-slate-600">{specStations.find((x) => x.station === r.station)?.label || r.station}</span>
                    <select
                      value={specialistDefaults[r.station] || ""}
                      onChange={(e) => setSpecialistDefaults((d) => ({ ...d, [r.station]: e.target.value }))}
                      className="flex-1 px-2 py-1 border border-slate-300 rounded-md bg-white"
                    >
                      <option value="">Not needed</option>
                      {specialistsList
                        .slice()
                        .sort((a, b) => Number(b.specialty === r.specialty) - Number(a.specialty === r.specialty) || a.name.localeCompare(b.name))
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.specialty || "specialist"})
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
                {specialistsList.length === 0 && (
                  <div className="text-[11px] text-slate-500">No specialist doctor accounts yet — create them in Staff &amp; Security (role &quot;Specialist Doctor&quot;).</div>
                )}
              </div>
            )}

            <label className="flex items-start gap-2 p-2.5 rounded-md border border-slate-200 bg-slate-50 text-xs cursor-pointer">
              <input type="checkbox" checked={hideJudgement} onChange={(e) => setHideJudgement(e.target.checked)} className="mt-0.5" />
              <span>
                <span className="font-semibold text-slate-700">Hide fitness judgement &amp; doctor remarks on client reports</span>
                <span className="block text-slate-500">
                  Removed from the A4 summary, client Excel and health card for this client. Doctors still record them, and Vyora staff still see them.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2 p-2.5 rounded-md border border-slate-200 bg-slate-50 text-xs cursor-pointer">
              <input type="checkbox" checked={signNotDone} onChange={(e) => setSignNotDone(e.target.checked)} className="mt-0.5" />
              <span>
                <span className="font-semibold text-slate-700">Final sign-off allowed when a test was not done</span>
                <span className="block text-slate-500">
                  For employees who missed a test at the camp (absent / left early). The summary shows a blank for that test. A report not attached, lab results incomplete or a specialist not signed still block the sign-off.
                </span>
              </span>
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Plant / Office Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="GIDC / Industrial Estate address"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Agencies / Contractors / Departments (comma-separated)
              </label>
              <input
                type="text"
                value={agenciesInput}
                onChange={(e) => setAgenciesInput(e.target.value)}
                placeholder="Direct Payroll, Apex Staffing, TeamLease"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="pt-2 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700 flex items-center space-x-1.5">
                  <Users className="w-4 h-4 text-indigo-500" />
                  <span>Additional Contact Persons (EHS, Plant Head, Accounts)</span>
                </label>
                <button
                  type="button"
                  onClick={addContactRow}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 flex items-center space-x-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Contact</span>
                </button>
              </div>

              {additionalContacts.map((contact, idx) => (
                <div key={idx} className="grid grid-cols-1 md:grid-cols-6 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg items-center">
                  <input type="text" placeholder="Name *" value={contact.name} onChange={(e) => updateContactRow(idx, "name", e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white" />
                  <input type="text" placeholder="Designation" value={contact.designation || ""} onChange={(e) => updateContactRow(idx, "designation", e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white" />
                  <input type="text" placeholder="Department" value={contact.department || ""} onChange={(e) => updateContactRow(idx, "department", e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white" />
                  <input type="email" placeholder="Email" value={contact.email || ""} onChange={(e) => updateContactRow(idx, "email", e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white" />
                  <input type="tel" placeholder="Phone" value={contact.phone || ""} onChange={(e) => updateContactRow(idx, "phone", e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white" />
                  <button type="button" onClick={() => removeContactRow(idx)} className="p-1.5 text-rose-600 hover:bg-rose-50 rounded justify-self-end" title="Remove contact">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <hr className="border-slate-100" />

          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-800 flex items-center space-x-2">
                <Stethoscope className="w-5 h-5 text-indigo-500" />
                <span>2. Dynamic Service Package Setup (By Main Station)</span>
              </h2>
              <span className="text-xs bg-indigo-50 text-indigo-700 font-semibold px-2.5 py-1 rounded-full">
                {selectedServices.length} Services Selected
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Package Name</label>
              <input
                type="text"
                value={packageName}
                onChange={(e) => setPackageName(e.target.value)}
                className="w-full max-w-md px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-5">
              {Object.entries(MAIN_CATEGORY_LABELS).map(([mcKey, mcTitle]) => {
                const subMap = groupedServices[mcKey] || {};
                const allInGroup = Object.values(subMap).flat();
                if (allInGroup.length === 0) return null;
                const allChecked = allInGroup.every((s) => selectedServices.includes(s.id));

                return (
                  <div key={mcKey} className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <h3 className="text-sm font-bold text-slate-800">{mcTitle}</h3>
                      <button
                        type="button"
                        onClick={() => toggleCategoryAll(allInGroup)}
                        className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                      >
                        {allChecked ? "Clear Group" : "Select All"}
                      </button>
                    </div>

                    <div className="space-y-3">
                      {Object.entries(subMap).map(([subName, items]) => (
                        <div key={subName} className="space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            {subName}
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {items.map((srv) => {
                              const isChecked = selectedServices.includes(srv.id);
                              return (
                                <div
                                  key={srv.id}
                                  onClick={() => toggleService(srv.id)}
                                  className={`cursor-pointer border rounded-lg p-3 transition flex items-start space-x-3 select-none ${
                                    isChecked
                                      ? "border-indigo-600 bg-indigo-50/60 text-slate-900"
                                      : "border-slate-200 bg-white hover:border-slate-300 text-slate-600"
                                  }`}
                                >
                                  <div
                                    className={`w-5 h-5 mt-0.5 rounded flex items-center justify-center border transition shrink-0 ${
                                      isChecked
                                        ? "bg-indigo-600 border-indigo-600 text-white"
                                        : "border-slate-300 bg-white"
                                    }`}
                                  >
                                    {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-sm font-semibold truncate">{srv.name}</div>
                                    <div className="text-xs text-slate-400 font-mono mt-0.5">{srv.code}</div>
                                    {srv.code === "SRV_OFFICE_REVIEW" && (
                                      <div className="text-[11px] font-semibold text-teal-700 mt-1">Always included – every final report is signed here.</div>
                                    )}
                                    {srv.code === "SRV_FIELD_EXAM" && (
                                      <div className="text-[11px] text-slate-500 mt-1">Doctor examination at the camp. Untick if this client has no field doctor.</div>
                                    )}
                                    {srv.code === "SRV_PFR" && (
                                      <div className="text-[11px] text-slate-500 mt-1">Done at the PFT desk. Ticked = the PFT technician must enter PFR (L/min).</div>
                                    )}
                                    {isChecked && pfrService && srv.station === "SPIROMETRY_PFT" && srv.code !== "SRV_PFR" && (
                                      <div className="mt-2 flex items-center gap-1.5 text-[11px] font-bold" onClick={(e) => e.stopPropagation()}>
                                        <span className="text-slate-600">PFR with PFT:</span>
                                        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                                          {[
                                            { v: true, label: "Yes" },
                                            { v: false, label: "No" },
                                          ].map((o) => {
                                            const on = selectedServices.includes(pfrService.id) === o.v;
                                            return (
                                              <button
                                                key={o.label}
                                                type="button"
                                                onClick={() => setPfrWithPft(srv.id, o.v)}
                                                className={`px-2 py-1 rounded-md ${on ? (o.v ? "bg-teal-600 text-white" : "bg-slate-600 text-white") : "text-slate-500"}`}
                                              >
                                                {o.label}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    )}
                                    {isChecked && srv.code !== "SRV_OFFICE_REVIEW" && (
                                      // 0026: for everyone, or only for employees the client selects (import / camp day)
                                      <div className="mt-2 inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] font-bold" onClick={(e) => e.stopPropagation()}>
                                        {[
                                          { v: false, label: "Everyone" },
                                          { v: true, label: "Selected only" },
                                        ].map((o) => {
                                          const on = optionalServices.includes(srv.id) === o.v;
                                          return (
                                            <button
                                              key={o.label}
                                              type="button"
                                              onClick={() => setOptionalServices((prev) => (o.v ? Array.from(new Set([...prev, srv.id])) : prev.filter((x) => x !== srv.id)))}
                                              className={`px-2 py-1 rounded-md ${on ? (o.v ? "bg-amber-500 text-white" : "bg-indigo-600 text-white") : "text-slate-500"}`}
                                            >
                                              {o.label}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            {editingClientId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-5 py-2.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium text-sm rounded-lg"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm rounded-lg shadow-sm transition flex items-center space-x-2 disabled:opacity-50"
            >
              {editingClientId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>
                {isSubmitting
                  ? "Saving..."
                  : editingClientId
                  ? "Update Client & Package"
                  : "Save & Onboard Client"}
              </span>
            </button>
          </div>
        </form>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-800">Onboarded Clients ({clientsList.length})</h2>
              <p className="text-xs text-slate-500">
                Click Edit on any client to update contacts, strength, camp month, or contracted stations.
              </p>
            </div>
            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search client name, code, month..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {filteredClients.length === 0 ? (
            <div className="text-center py-8 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
              No clients found.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
              {filteredClients.map((c) => (
                <div
                  key={c.id}
                  className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 transition"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{c.name}</span>
                      <span className="text-xs font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">{c.code}</span>
                      {c.campMonth && (
                        <span className="text-xs bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded font-medium">{c.campMonth}</span>
                      )}
                      {c.totalStrength && (
                        <span className="text-xs bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded font-medium">Strength: {c.totalStrength}</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        Primary: {c.contactPerson || "N/A"}
                        {c.contactDesignation ? ` (${c.contactDesignation})` : ""}
                        {c.phone ? ` • ${c.phone}` : ""}
                      </span>
                      {c.additionalContacts?.length > 0 && (
                        <span className="text-indigo-600 font-medium">+{c.additionalContacts.length} extra contact(s)</span>
                      )}
                      <span>Package: {c.packageName} ({c.selectedServiceIds?.length || 0} services)</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleEditClient(c)}
                    className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold rounded-lg flex items-center space-x-1.5 self-start md:self-center shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit Client</span>
                  </button>
                  <div className="self-start md:self-center">
                    <DeleteToBinButton kind="client" id={c.id} name={c.name} onDeleted={loadData} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}