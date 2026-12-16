import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeSlipSettings } from "@/lib/checkin-slip";
import { printCheckInSlip } from "@/lib/print-slip";
import { printViaUsb, printViaVyoraApp, VYORA_PRINT_PORT } from "@/lib/slip-transport";

const slip = {
  uhid: "VYOHC-2026-000149", empCode: "ADH0283", fullName: "Ravi Testkar", gender: "MALE", age: 34, department: "Production",
  heightCm: "170", weightKg: "68", bmi: "23.5", company: "Demo Co", agency: null, campName: "DEMO Camp", checkedInAt: "2026-12-10T04:30:00Z",
  desks: [], tests: { blood: ["CBC"], urine: [], other: [] },
};
const direct = normalizeSlipSettings({ directPrint: true });

function usbPrinter(ok = true) {
  const sent: Uint8Array[] = [];
  const dev = {
    opened: false,
    configuration: { interfaces: [{ interfaceNumber: 0, claimed: false, alternate: { interfaceClass: 7, endpoints: [{ endpointNumber: 2, direction: "out", type: "bulk" }] }, alternates: [] }] },
    open: vi.fn(async () => { dev.opened = true; }),
    selectConfiguration: vi.fn(async () => {}),
    claimInterface: vi.fn(async () => { dev.configuration.interfaces[0].claimed = true; }),
    transferOut: vi.fn(async (_ep: number, d: Uint8Array) => { sent.push(d); return { status: ok ? "ok" : "stall" }; }),
  };
  return { dev, sent };
}

function phone(opts: { appOk: boolean; usb?: { getDevices: () => Promise<unknown[]>; requestDevice: () => Promise<unknown> } }) {
  const loc = { href: "" };
  const fetchMock = vi.fn(async () => {
    if (!opts.appOk) throw new TypeError("Failed to fetch");
    return { ok: true } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", {});
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14; SM-A145F) Chrome/131 Mobile", usb: opts.usb });
  vi.stubGlobal("window", { location: loc });
  return { loc, fetchMock };
}

afterEach(() => vi.unstubAllGlobals());

describe("instant slip printing without preview (owner 16-12-2026)", () => {
  it("phone: the Vyora Print app gets the slip – nothing opens (no RawBT)", async () => {
    const { loc, fetchMock } = phone({ appOk: true });
    await printCheckInSlip(slip, direct);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://127.0.0.1:${VYORA_PRINT_PORT}/print`);
    expect(init.method).toBe("POST");
    expect(String.fromCharCode(...(init.body as Uint8Array))).toContain("VYOHC-2026-000149");
    expect(loc.href).toBe("");
  });

  it("phone without the app: an allowed USB printer prints straight away", async () => {
    const { dev, sent } = usbPrinter();
    const { loc } = phone({ appOk: false, usb: { getDevices: async () => [dev], requestDevice: vi.fn() } });
    await printCheckInSlip(slip, direct, false);
    expect(sent.length).toBeGreaterThan(0);
    expect(dev.claimInterface).toHaveBeenCalledWith(0);
    expect(loc.href).toBe("");
  });

  it("first USB use after a tap: Chrome's one-time 'Allow?' list is shown, then it prints", async () => {
    const { dev, sent } = usbPrinter();
    const requestDevice = vi.fn(async () => dev);
    phone({ appOk: false, usb: { getDevices: async () => [], requestDevice } });
    await printCheckInSlip(slip, direct, true);
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(sent.length).toBeGreaterThan(0);
  });

  it("no app, no USB printer → RawBT as before", async () => {
    const { loc } = phone({ appOk: false, usb: { getDevices: async () => [], requestDevice: async () => { throw new Error("NotFoundError"); } } });
    await printCheckInSlip(slip, direct);
    expect(loc.href.startsWith("intent:base64,")).toBe(true);
  });

  it("automatic print does not pop up the USB list by itself", async () => {
    const requestDevice = vi.fn();
    phone({ appOk: false, usb: { getDevices: async () => [], requestDevice } });
    expect(await printViaUsb(new Uint8Array([1]), false)).toBe(false);
    expect(requestDevice).not.toHaveBeenCalled();
  });

  it("a printer that refuses the data is not counted as printed", async () => {
    const { dev } = usbPrinter(false);
    phone({ appOk: false, usb: { getDevices: async () => [dev], requestDevice: vi.fn() } });
    expect(await printViaUsb(new Uint8Array([1, 2]), false)).toBe(false);
  });

  it("app not running → false quickly (no throw)", async () => {
    phone({ appOk: false });
    expect(await printViaVyoraApp(new Uint8Array([1]))).toBe(false);
  });
});

describe("laptop / PC (owner 16-12-2026)", () => {
  it("Vyora Print for Windows gets the slip – no print dialog", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true }) as Response);
    const print = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("document", {});
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131" });
    vi.stubGlobal("window", { print, location: { href: "" } });
    await printCheckInSlip(slip, direct);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
  });
});
