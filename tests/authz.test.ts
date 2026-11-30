// Tests the DB-backed authorization boundary with an in-memory fake database.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  session: null as null | { userId: string; role: string; tv: number; name: string; email: string },
  rows: new Map<unknown, unknown[]>(),
}));

vi.mock("react", () => ({ cache: <T,>(fn: T) => fn }));

vi.mock("@/lib/auth", () => ({ getSession: async () => state.session }));

vi.mock("@/db", () => {
  // Minimal chainable query builder: select().from(table).where(...).limit(n) → rows for that table.
  const db = {
    select: () => {
      let table: unknown;
      const chain = {
        from: (t: unknown) => {
          table = t;
          return chain;
        },
        where: () => chain,
        limit: async () => state.rows.get(table) ?? [],
        then: (resolve: (v: unknown[]) => unknown) => resolve(state.rows.get(table) ?? []),
      };
      return chain;
    },
  };
  return { db };
});

import { users, camps, employees } from "@/db/schema";
import { AuthError, assertCampAccess, assertEmployeeInCamp, forgetCachedCamp, forgetCachedUser, requireUser } from "@/lib/authz";

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "usr_1",
    name: "Test User",
    email: "t@example.com",
    role: "NURSE",
    assignedClientId: null,
    assignedStation: null,
    isActive: true,
    tokenVersion: 0,
    qualification: null,
    registrationNumber: null,
    registrationCouncil: null,
    ...overrides,
  };
}

beforeEach(() => {
  // Each case uses different fake rows: clear the short-lived user / camp memory.
  forgetCachedUser();
  forgetCachedCamp();
  state.session = { userId: "usr_1", role: "NURSE", tv: 0, name: "Test User", email: "t@example.com" };
  state.rows = new Map();
  state.rows.set(users, [userRow()]);
});

describe("requireUser", () => {
  it("rejects when there is no session", async () => {
    state.session = null;
    await expect(requireUser()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("rejects deactivated users even with a valid token", async () => {
    state.rows.set(users, [userRow({ isActive: false })]);
    await expect(requireUser()).rejects.toBeInstanceOf(AuthError);
  });

  it("rejects revoked sessions (token version mismatch)", async () => {
    state.rows.set(users, [userRow({ tokenVersion: 3 })]);
    await expect(requireUser()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("uses the role from the database, not from the token", async () => {
    state.session = { ...state.session!, role: "SUPER_ADMIN" }; // forged/stale token role
    state.rows.set(users, [userRow({ role: "NURSE" })]);
    await expect(requireUser(["SUPER_ADMIN"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(requireUser(["NURSE"])).resolves.toMatchObject({ role: "NURSE" });
  });

  it("rejects client-scoped accounts that are not linked to a client", async () => {
    state.rows.set(users, [userRow({ role: "CLIENT_HR", assignedClientId: null })]);
    await expect(requireUser()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("tenant isolation", () => {
  it("blocks a client HR user from another client's camp", async () => {
    state.rows.set(users, [userRow({ role: "CLIENT_HR", assignedClientId: "cli_A" })]);
    state.rows.set(camps, [{ id: "cmp_B", clientId: "cli_B", status: "ACTIVE" }]);
    const user = await requireUser();
    await expect(assertCampAccess(user, "cmp_B")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("allows a client HR user into their own client's camp", async () => {
    state.rows.set(users, [userRow({ role: "CLIENT_HR", assignedClientId: "cli_A" })]);
    state.rows.set(camps, [{ id: "cmp_A", clientId: "cli_A", status: "ACTIVE" }]);
    const user = await requireUser();
    await expect(assertCampAccess(user, "cmp_A")).resolves.toMatchObject({ clientId: "cli_A" });
  });

  it("rejects an employee id that belongs to a different camp", async () => {
    state.rows.set(camps, [{ id: "cmp_A", clientId: "cli_A", status: "ACTIVE" }]);
    state.rows.set(employees, [{ id: "emp_1", campId: "cmp_OTHER", clientId: "cli_A" }]);
    const user = await requireUser();
    await expect(assertEmployeeInCamp(user, "emp_1", "cmp_A")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects unknown camps", async () => {
    const user = await requireUser();
    await expect(assertCampAccess(user, "cmp_missing")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
