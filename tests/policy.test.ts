import { describe, expect, it } from "vitest";
import {
  ALL_ROLES,
  canAccessClient,
  canAccessPath,
  canApproveUnlock,
  EXIT_DESK_ROLES,
  canWorkExitDesk,
  PERSON_HISTORY_ROLES,
  PERSON_LINK_ROLES,
  stationArrivalRoles,
  canManageUser,
  landingPathForRole,
  ROUTE_PERMISSIONS,
  stationReadRoles,
  stationWriteRoles,
  technicianStationAllowed,
} from "@/lib/policy";
import { roleEnum } from "@/db/schema";

describe("role catalogue", () => {
  it("policy covers exactly the roles in the database enum", () => {
    expect([...ALL_ROLES].sort()).toEqual([...roleEnum.enumValues].sort());
    for (const role of roleEnum.enumValues) expect(ROUTE_PERMISSIONS[role]).toBeDefined();
  });
});

describe("tenant isolation", () => {
  it("client-scoped users only reach their own client", () => {
    const hr = { role: "CLIENT_HR", assignedClientId: "cli_A" };
    expect(canAccessClient(hr, "cli_A")).toBe(true);
    expect(canAccessClient(hr, "cli_B")).toBe(false);
  });
  it("client-scoped users without an assigned client reach nothing", () => {
    expect(canAccessClient({ role: "CLIENT_COORDINATOR", assignedClientId: null }, "cli_A")).toBe(false);
  });
  it("Vyora staff are not client-restricted", () => {
    expect(canAccessClient({ role: "NURSE", assignedClientId: null }, "cli_B")).toBe(true);
  });
  it("a missing client id is never accessible", () => {
    expect(canAccessClient({ role: "SUPER_ADMIN", assignedClientId: null }, null)).toBe(false);
  });
});

describe("user management privileges", () => {
  it("only SUPER_ADMIN manages admin accounts", () => {
    expect(canManageUser("SUPER_ADMIN", "SUPER_ADMIN")).toBe(true);
    expect(canManageUser("ADMIN", "SUPER_ADMIN")).toBe(false);
    expect(canManageUser("ADMIN", "ADMIN")).toBe(false);
    expect(canManageUser("ADMIN", "NURSE")).toBe(true);
  });
  it("non-admin roles cannot manage anyone", () => {
    for (const role of ["CAMP_COORDINATOR", "RECEPTIONIST", "NURSE", "OFFICE_DOCTOR", "AUDITOR", "CLIENT_HR"]) {
      expect(canManageUser(role, "NURSE")).toBe(false);
    }
  });
});

describe("station permissions", () => {
  it("only doctors may sign the office review", () => {
    expect(stationWriteRoles("OFFICE_DOCTOR_REVIEW").sort()).toEqual(["DOCTOR_EXAMINER", "OFFICE_DOCTOR"]);
  });
  it("admins cannot author doctor examinations", () => {
    for (const st of ["FIELD_DOCTOR_EXAM", "OFFICE_DOCTOR_REVIEW", "DOCTOR_EXAMINATION"] as const) {
      expect(stationWriteRoles(st)).not.toContain("SUPER_ADMIN");
      expect(stationWriteRoles(st)).not.toContain("CAMP_COORDINATOR");
    }
  });
  it("nurse writes nursing but not phlebotomy or lab", () => {
    expect(stationWriteRoles("NURSING_STATION")).toContain("NURSE");
    expect(stationWriteRoles("PHLEBOTOMY")).not.toContain("NURSE");
    expect(stationWriteRoles("PATHOLOGY_LAB")).not.toContain("NURSE");
  });
  it("client-side and auditor roles never write station data", () => {
    for (const st of ["NURSING_STATION", "PHLEBOTOMY", "PATHOLOGY_LAB", "ECG", "OFFICE_DOCTOR_REVIEW"] as const) {
      for (const role of ["CLIENT_HR", "CLIENT_COORDINATOR", "AUDITOR", "MRD_OFFICER"] as const) {
        expect(stationWriteRoles(st)).not.toContain(role);
      }
    }
  });
  it("auditor can read station queues", () => {
    expect(stationReadRoles("ECG")).toContain("AUDITOR");
  });
  it("diagnostic technicians pinned to a station cannot write others", () => {
    const tech = { role: "DIAGNOSTIC_TECHNICIAN", assignedStation: "ECG" };
    expect(technicianStationAllowed(tech, "ECG")).toBe(true);
    expect(technicianStationAllowed(tech, "CHEST_XRAY")).toBe(false);
    expect(technicianStationAllowed({ role: "DIAGNOSTIC_TECHNICIAN", assignedStation: null }, "CHEST_XRAY")).toBe(true);
  });
});

describe("editing saved data (owner decision 24-11-2026)", () => {
  it("Camp Coordinator and Super Admin approve station unlocks; Admin does not", () => {
    expect(canApproveUnlock("CAMP_COORDINATOR", "NURSING_STATION")).toBe(true);
    expect(canApproveUnlock("SUPER_ADMIN", "PHLEBOTOMY")).toBe(true);
    expect(canApproveUnlock("ADMIN", "NURSING_STATION")).toBe(false);
  });
  it("only Super Admin reopens a signed doctor report", () => {
    for (const st of ["OFFICE_DOCTOR_REVIEW", "DOCTOR_EXAMINATION"] as const) {
      expect(canApproveUnlock("SUPER_ADMIN", st)).toBe(true);
      expect(canApproveUnlock("CAMP_COORDINATOR", st)).toBe(false);
      expect(canApproveUnlock("ADMIN", st)).toBe(false);
      expect(canApproveUnlock("OFFICE_DOCTOR", st)).toBe(false);
    }
  });
  it("desk roles never approve unlocks", () => {
    for (const role of ["NURSE", "RECEPTIONIST", "PHLEBOTOMIST", "LAB_TECHNICIAN", "AUDITOR", "CLIENT_HR"]) {
      expect(canApproveUnlock(role, "NURSING_STATION")).toBe(false);
    }
  });
});

describe("doctor-desk arrival (owner decision 24-11-2026)", () => {
  it("Coordinator and Super Admin may mark arrival on doctor desks, but not write findings", () => {
    for (const st of ["FIELD_DOCTOR_EXAM", "OFFICE_DOCTOR_REVIEW"] as const) {
      expect(stationArrivalRoles(st)).toContain("CAMP_COORDINATOR");
      expect(stationArrivalRoles(st)).toContain("SUPER_ADMIN");
      expect(stationWriteRoles(st)).not.toContain("CAMP_COORDINATOR");
      expect(stationWriteRoles(st)).not.toContain("SUPER_ADMIN");
    }
  });
  it("Admin and desk staff cannot mark arrival on doctor desks", () => {
    expect(stationArrivalRoles("FIELD_DOCTOR_EXAM")).not.toContain("ADMIN");
    expect(stationArrivalRoles("FIELD_DOCTOR_EXAM")).not.toContain("NURSE");
  });
  it("non-doctor desks keep their normal operators", () => {
    expect(stationArrivalRoles("NURSING_STATION")).toEqual(stationWriteRoles("NURSING_STATION"));
  });
});

describe("Phase 2 roles", () => {
  it("client users can never see cross-client history or confirm person links", () => {
    for (const role of ["CLIENT_HR", "CLIENT_COORDINATOR"] as const) {
      expect(PERSON_HISTORY_ROLES).not.toContain(role);
      expect(PERSON_LINK_ROLES).not.toContain(role);
    }
  });
  it("Exit desk is open to reception and coordinators", () => {
    expect(canAccessPath("RECEPTIONIST", "/exit")).toBe(true);
    expect(canAccessPath("CAMP_COORDINATOR", "/exit")).toBe(true);
    // 05-12-2026: staff may open the page; only those given Exit desk duty can use it (server check)
    expect(canAccessPath("NURSE", "/exit")).toBe(true);
    expect(canAccessPath("CLIENT_HR", "/exit")).toBe(false);
    expect(canAccessPath("FIELD_DOCTOR", "/exit")).toBe(false);
    expect(canWorkExitDesk({ role: "NURSE", extraStations: [] })).toBe(false);
    expect(canWorkExitDesk({ role: "NURSE", extraStations: ["EXIT_DESK"] })).toBe(true);
    expect(canWorkExitDesk({ role: "FIELD_DOCTOR", extraStations: ["EXIT_DESK"] })).toBe(false);
    expect(canWorkExitDesk({ role: "RECEPTIONIST" })).toBe(true);
    expect(EXIT_DESK_ROLES).not.toContain("CLIENT_HR");
  });
});

describe("page routing", () => {
  it("matches whole path segments only", () => {
    expect(canAccessPath("NURSE", "/nurse")).toBe(true);
    expect(canAccessPath("NURSE", "/nurse/x")).toBe(true);
    expect(canAccessPath("NURSE", "/nursery")).toBe(false);
    expect(canAccessPath("FIELD_DOCTOR", "/doctor/office")).toBe(false);
  });
  it("unknown roles reach only the home page", () => {
    expect(canAccessPath("HACKER", "/admin")).toBe(false);
    expect(canAccessPath("HACKER", "/")).toBe(true);
    expect(landingPathForRole("HACKER")).toBe("/");
  });
  it("client roles cannot open admin or clinical desks", () => {
    for (const p of ["/admin", "/clients", "/reception", "/doctor/office", "/lab"]) {
      expect(canAccessPath("CLIENT_HR", p)).toBe(false);
    }
  });
  it("every role's landing page is accessible to that role", () => {
    for (const role of roleEnum.enumValues) expect(canAccessPath(role, landingPathForRole(role))).toBe(true);
  });
});
