// Regression guard: every exported server action must authorize before doing work.
// Server actions are public HTTP endpoints; middleware does not protect them.
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const ACTIONS_DIR = path.resolve(__dirname, "../src/actions");
const AUTH_CALL = /\b(requireUser|requireExitDesk|requireUserOrPermission|requireStationWrite|requireStationRead|requireStationArrival|getCurrentUser|loadRecordForChange)\s*\(/;

// Intentionally public / self-authorizing functions.
const ALLOWLIST = new Set([
  "auth-actions.ts:loginUser", // performs authentication itself
  "auth-actions.ts:verifyLoginCode", // two-step login: protected by the signed 5-minute ticket from loginUser
  "auth-actions.ts:logoutUser", // only destroys the caller's own session
  // Camp server setup (zero-internet camps): runs before any staff login exists on an EMPTY camp server.
  // Only on a camp server, only while empty, and the main system checks the coordinator's own login.
  "camp-server-actions.ts:getCampServerBasics", // only says "empty / camp name"
  "camp-server-actions.ts:listCampsOnMain",
  "camp-server-actions.ts:downloadCampToServer",
]);

// Server actions that delegate to another authorized action after their own check.
function exportedFunctions(source: string) {
  const out: { name: string; body: string }[] = [];
  const re = /export async function (\w+)\s*\(/g;
  const starts: { name: string; index: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) starts.push({ name: m[1], index: m.index });
  starts.forEach((s, i) => {
    out.push({ name: s.name, body: source.slice(s.index, i + 1 < starts.length ? starts[i + 1].index : undefined) });
  });
  return out;
}

const files = fs.readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts"));

describe("server action authorization guard", () => {
  it("finds the action files", () => {
    expect(files.length).toBeGreaterThanOrEqual(9);
  });

  for (const file of files) {
    const source = fs.readFileSync(path.join(ACTIONS_DIR, file), "utf8");
    it(`${file} is a server action module`, () => {
      expect(source).toMatch(/^\s*(\/\/.*\n)*\s*"use server";/m);
    });
    it(`${file} exports only async functions (Next.js "use server" rule)`, () => {
      expect(source).not.toMatch(/^export\s+(const|let|var|class|default)\b/m);
    });
    for (const fn of exportedFunctions(source)) {
      const key = `${file}:${fn.name}`;
      if (ALLOWLIST.has(key)) continue;
      it(`${key} calls an authorization helper`, () => {
        expect(fn.body).toMatch(AUTH_CALL);
      });
    }
  }

  it("the hardcoded default-account reset action is gone", () => {
    const auth = fs.readFileSync(path.join(ACTIONS_DIR, "auth-actions.ts"), "utf8");
    expect(auth).not.toMatch(/export async function seedInitialAdmin/);
    expect(auth).not.toContain("Admin@123");
  });

  it("no fallback JWT secret exists anywhere in src", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
      );
    const offenders = walk(path.resolve(__dirname, "../src"))
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => /JWT_SECRET\s*\|\|/.test(fs.readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("no hardcoded shared doctor identity remains in src", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
      );
    const offenders = walk(path.resolve(__dirname, "../src"))
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => /Mukherjee|G-44210|doc_office_01|doc_field_01|doc_primary/.test(fs.readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
