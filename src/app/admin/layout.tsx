// Last Updated: 21-11-2026 17:02 IST
// src/app/admin/layout.tsx
"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Building2,
  FileEdit,
  ClipboardList,
  HeartPulse,
  Droplet,
  Stethoscope,
  Microscope,
  FileText,
  Heart,
  Activity,
  Headphones,
  CheckSquare,
  TrendingUp,
  ShieldAlert,
  LogOut,
  Menu,
  X,
  Trash2,
  Inbox,
  Building,
  Download,
  Users,
  Settings,
  ChevronDown,
  Upload,
  Printer,
} from "lucide-react";
import { getCurrentUserSummary, logoutUser } from "@/actions/auth-actions";
import { canAccessPath } from "@/lib/policy";
import { myDesks } from "@/actions/desk-actions";
import { getHrInboxCount } from "@/actions/hr-actions";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [me, setMe] = useState<{ name: string; email: string; role: string } | null>(null);
  // Phones: the menu is a slide-in drawer (it used to fill the whole screen and hide the page).
  const [menuOpen, setMenuOpen] = useState(false);
  // "Settings" group in the menu: open when one of its pages is open, otherwise as the user left it.
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    try { setSettingsOpen(localStorage.getItem("vy_menu_settings") === "1"); } catch {}
  }, []);
  const toggleSettings = () => setSettingsOpen((v) => { try { localStorage.setItem("vy_menu_settings", v ? "0" : "1"); } catch {} return !v; });
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Desks added in Desks & Samples settings that this user works at.
  const [desks, setDesks] = useState<{ code: string; name: string; parent: string | null }[]>([]);
  useEffect(() => {
    getCurrentUserSummary().then(setMe);
    myDesks().then(setDesks);
  }, []);
  // Red badge: client HR messages waiting for a reply (checked on every page change).
  const [inboxCount, setInboxCount] = useState(0);
  useEffect(() => {
    getHrInboxCount().then(setInboxCount).catch(() => undefined);
  }, [pathname]);

  const routineItems = [
    { title: "Dashboard Home", href: "/admin", icon: LayoutDashboard },
    { title: "Client Manager", href: "/clients", icon: Building2 },
    { title: "Pre-Registration", href: "/camps", icon: FileEdit },
    { title: "Reception Desk", href: "/reception", icon: ClipboardList },
    { title: "Nurse Station", href: "/nurse", icon: HeartPulse, color: "text-pink-400" },
    { title: "Phlebotomy Queue", href: "/phlebotomy", icon: Droplet, color: "text-red-400" },
    { title: "Doctor Queue", href: "/doctor/field", icon: Stethoscope, color: "text-emerald-400" },
    { title: "Laboratory Queue", href: "/lab", icon: Microscope, color: "text-blue-400" },
    { title: "X-Ray Desk", href: "/diagnostics?station=CHEST_XRAY", icon: FileText, color: "text-cyan-400" },
    { title: "ECG Desk", href: "/diagnostics?station=ECG", icon: Heart, color: "text-rose-400" },
    { title: "PFT Desk", href: "/diagnostics?station=SPIROMETRY_PFT", icon: Activity, color: "text-red-400" },
    { title: "Audiometry Desk", href: "/diagnostics?station=AUDIOMETRY", icon: Headphones, color: "text-indigo-400" },
    { title: "Bulk Report Upload", href: "/admin/bulk-reports", icon: Upload, color: "text-emerald-300", adminOnly: true },
    { title: "Review & Sign-Off", href: "/doctor/office", icon: CheckSquare, color: "text-slate-300" },
    { title: "Client Reports (MRD)", href: "/mrd", icon: TrendingUp, color: "text-rose-400" },
    { title: "Print Centre", href: "/print-centre", icon: Printer, color: "text-emerald-300" },
    { title: "Camp Coordinator", href: "/coordinator", icon: ShieldAlert, color: "text-amber-400" },
    { title: "Assign desks", href: "/coordinator/desks", icon: Users, color: "text-amber-300", adminOnly: true },
    { title: "Downloads", href: "/admin/downloads", icon: Download, color: "text-emerald-300" },
    { title: "Exit Desk", href: "/exit", icon: LogOut, color: "text-rose-300" },
    // Owner 05-12-2026: settings / CMS pages together under one "Settings" heading in the menu.
    { title: "Staff & Users", href: "/admin/users", icon: Users, color: "text-teal-300", adminOnly: true, group: "settings" },
    { title: "Tests & OCR", href: "/admin/services", icon: Microscope, color: "text-teal-300", adminOnly: true, group: "settings" },
    { title: "Normal Templates", href: "/templates", icon: FileEdit, color: "text-amber-300", group: "settings" },
    { title: "Card & Report Settings", href: "/admin/settings", icon: ShieldAlert, color: "text-teal-300", group: "settings" },
    { title: "Desks & Samples", href: "/admin/desks", icon: ClipboardList, color: "text-teal-300", group: "settings" },
    { title: "Lists & Content", href: "/admin/content", icon: FileEdit, color: "text-teal-300", superAdminOnly: true, group: "settings" },
    { title: "Recycle Bin", href: "/admin/recycle-bin", icon: Trash2, color: "text-rose-300", superAdminOnly: true, group: "settings" },
    { title: "HR Messages", href: "/admin/messages", icon: Inbox, color: "text-teal-300", adminOnly: true, group: "settings" },
    { title: "My security", href: "/admin/security", icon: ShieldAlert, color: "text-emerald-300", adminOnly: true, group: "settings" },
    { title: "Camp laptop package", href: "/admin/camp-package", icon: Download, color: "text-teal-300", superAdminOnly: true, group: "settings" },
    { title: "Client HR Dashboard", href: "/hr", icon: Building, color: "text-teal-300", adminOnly: true },
  ];

  // Navigation is filtered by role for convenience; the server enforces access on every action.
  const visibleItems = me
    ? [
        ...routineItems.filter(
          (item) =>
            canAccessPath(me.role, item.href.split("?")[0]) &&
            (!("superAdminOnly" in item) || me.role === "SUPER_ADMIN") &&
            (!("adminOnly" in item) || me.role === "SUPER_ADMIN" || me.role === "ADMIN")
        ),
        // Own desks only; a "tab inside" desk opens from its parent desk.
        ...desks.filter((d) => !d.parent).map((d) => ({ title: d.name, href: `/desk?code=${d.code}`, icon: ClipboardList, color: "text-lime-300" })),
      ]
    : [];

  // 100dvh = the height phones really show (100vh includes the space under the address bar → bottom was cut off).
  return (
    <div className="h-[100dvh] w-full bg-[#F8FAFC] flex flex-col md:flex-row antialiased font-sans overflow-hidden">
      {/* Phone top bar */}
      <div className="md:hidden flex items-center justify-between bg-[#001e38] text-white px-3 py-2.5 shrink-0 print:hidden">
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#002f52] text-sm font-bold"
        >
          <Menu className="w-4 h-4" />
          Menu
        </button>
        <div className="text-right leading-tight">
          <div className="text-base font-black">Vyora</div>
          <div className="text-[9px] font-bold text-teal-400 uppercase tracking-wider">{me?.role?.replace(/_/g, " ") ?? ""}</div>
        </div>
      </div>
      {menuOpen && <div className="md:hidden fixed inset-0 z-40 bg-slate-950/60" onClick={() => setMenuOpen(false)} />}

      {/* Dark Navy Routine Sidebar (phones: slide-in drawer) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] transition-transform md:static md:z-auto md:translate-x-0 md:w-56 md:max-w-none bg-[#001e38] text-white p-3.5 flex flex-col justify-between shrink-0 select-none shadow-xl h-full print:hidden ${
          menuOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <button
          type="button"
          onClick={() => setMenuOpen(false)}
          className="md:hidden absolute top-3 right-3 p-2 rounded-lg bg-[#002f52]"
          aria-label="Close menu"
        >
          <X className="w-4 h-4" />
        </button>
        <div className="space-y-3 flex-1 flex flex-col min-h-0">
          {/* Brand Header */}
          <div className="px-2 pt-1 pb-1 shrink-0">
            <h1 className="text-xl font-black tracking-tight text-white leading-none">Vyora</h1>
            <p className="text-[9px] font-bold text-teal-400 tracking-wider mt-0.5 uppercase">CAMP SYSTEM</p>

            <div className="mt-2">
              <span className="inline-block px-2 py-0.5 rounded text-[9px] font-bold bg-[#005f5f] text-teal-200 uppercase tracking-wider">
                ROLE: {me?.role ?? "…"}
              </span>
            </div>
          </div>

          {/* Routine Workstation Links */}
          <nav className="space-y-0.5 overflow-y-auto flex-1 pr-1">
            {(() => {
              const isSettings = (it: (typeof visibleItems)[number]) => "group" in it && it.group === "settings";
              const main = visibleItems.filter((it) => !isSettings(it));
              const settings = visibleItems.filter(isSettings);
              const onSettingsPage = settings.some((it) => pathname === it.href.split("?")[0]);
              const open = settingsOpen || onSettingsPage;
              const render = (item: (typeof visibleItems)[number], indent = false) => {
                const Icon = item.icon;
                const isActive =
                  pathname === item.href ||
                  (item.href.includes("?") && pathname === item.href.split("?")[0] && !item.href.startsWith("/desk"));
                return (
                  <Link
                    key={item.title}
                    href={item.href}
                    className={`flex items-center space-x-2.5 ${indent ? "pl-5 pr-2.5" : "px-2.5"} py-2.5 md:py-1.5 rounded-lg text-xs font-semibold transition ${
                      isActive ? "bg-[#008C8C] text-white font-bold shadow-xs" : "text-slate-300 hover:text-white hover:bg-[#002f52]"
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${item.color || "text-slate-300"}`} />
                    <span className="truncate text-sm md:text-[11px] flex-1">{item.title}</span>
                    {item.href === "/admin/messages" && inboxCount > 0 && (
                      <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shadow-[0_0_10px_rgba(244,63,94,.7)]">{inboxCount}</span>
                    )}
                  </Link>
                );
              };
              return (
                <>
                  {main.map((it) => render(it))}
                  {settings.length > 0 && (
                    <div className="pt-2 mt-2 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={toggleSettings}
                        className="w-full flex items-center space-x-2.5 px-2.5 py-2.5 md:py-1.5 rounded-lg text-xs font-black uppercase tracking-wider text-teal-300 hover:bg-[#002f52]"
                        aria-expanded={open}
                      >
                        <Settings className="w-3.5 h-3.5 shrink-0" />
                        <span className="flex-1 text-left text-[11px]">Settings</span>
                        {!open && inboxCount > 0 && settings.some((it) => it.href === "/admin/messages") && <span className="w-2 h-2 rounded-full bg-rose-500" />}
                        <ChevronDown className={`w-3.5 h-3.5 transition ${open ? "rotate-180" : ""}`} />
                      </button>
                      {open && <div className="space-y-0.5 mt-0.5">{settings.map((it) => render(it, true))}</div>}
                    </div>
                  )}
                </>
              );
            })()}
          </nav>
        </div>

        {/* User Info & Logout */}
        <div className="pt-2 border-t border-slate-800/80 px-2 space-y-1 shrink-0">
          <div className="text-[11px] font-bold text-slate-300 truncate" title={me?.email}>
            {me?.name ?? ""}
          </div>
          {/* Real logout: server action destroys the session cookie (a plain link to /login did not). */}
          <form action={logoutUser}>
            <button
              type="submit"
              className="flex items-center space-x-1.5 text-[11px] font-bold text-rose-400 hover:text-rose-300 transition"
            >
              <LogOut className="w-3 h-3" />
              <span>Log Out</span>
            </button>
          </form>
        </div>
      </aside>

      {/* Scrollable Main Content Panel */}
      <main className="flex-1 min-h-0 p-3 md:p-6 md:h-full overflow-y-auto bg-white">
        {children}
      </main>
    </div>
  );
}