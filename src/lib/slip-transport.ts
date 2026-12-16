// src/lib/slip-transport.ts
// Owner 16-12-2026: the check-in slip prints the moment the UHID is made – no print preview, no app opening
// (like a supermarket bill). Browser side, tried in this order on a phone / tablet:
//   1. "Vyora Print" Android app (Bluetooth printer) – a small background service on the phone at 127.0.0.1.
//   2. USB printer on the phone (OTG cable) – Chrome WebUSB; Chrome asks "Allow?" once per printer.
//   3. RawBT app (as before).
// Everything here talks only to the device itself or the printer, so it also works with no internet (camp mode).

/** Port of the Vyora Print app on the phone (must match the app). */
export const VYORA_PRINT_PORT = 18089;
const APP_URL = `http://127.0.0.1:${VYORA_PRINT_PORT}`;

/** Sends ESC/POS bytes to the Vyora Print app. false = app not installed / not running / no printer. */
export async function printViaVyoraApp(bytes: Uint8Array, timeoutMs = 4000): Promise<boolean> {
  try {
    const res = await fetch(`${APP_URL}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes as unknown as BodyInit,
      // Chrome checks with the app first (local-network pre-check); the app answers yes. 127.0.0.1 = this phone only.
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// --- WebUSB (minimal types; not in every TypeScript DOM lib) -------------------------------------------------------
type UsbEndpoint = { endpointNumber: number; direction: "in" | "out"; type: string };
type UsbAlternate = { interfaceClass: number; endpoints: UsbEndpoint[] };
type UsbInterface = { interfaceNumber: number; claimed: boolean; alternate: UsbAlternate; alternates: UsbAlternate[] };
type UsbDevice = {
  opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(endpoint: number, data: BufferSource): Promise<{ status: string }>;
};
type Usb = { getDevices(): Promise<UsbDevice[]>; requestDevice(o: { filters: { classCode?: number }[] }): Promise<UsbDevice> };

function usb(): Usb | null {
  if (typeof navigator === "undefined") return null;
  return ((navigator as unknown as { usb?: Usb }).usb ?? null);
}

/** The bulk OUT endpoint a thermal printer takes data on (printer class 7 first, otherwise any). */
function findOut(d: UsbDevice): { iface: number; ep: number } | null {
  const ifs = d.configuration?.interfaces ?? [];
  const ordered = [...ifs].sort((a, b) => Number(b.alternate.interfaceClass === 7) - Number(a.alternate.interfaceClass === 7));
  for (const i of ordered) {
    const ep = (i.alternate?.endpoints ?? []).find((e) => e.direction === "out" && e.type === "bulk");
    if (ep) return { iface: i.interfaceNumber, ep: ep.endpointNumber };
  }
  return null;
}

async function sendUsb(d: UsbDevice, bytes: Uint8Array): Promise<boolean> {
  if (!d.opened) await d.open();
  if (!d.configuration) await d.selectConfiguration(1);
  const out = findOut(d);
  if (!out) return false;
  const iface = d.configuration!.interfaces.find((i) => i.interfaceNumber === out.iface);
  if (!iface?.claimed) await d.claimInterface(out.iface);
  for (let i = 0; i < bytes.length; i += 4096) {
    const r = await d.transferOut(out.ep, bytes.slice(i, i + 4096));
    if (r.status !== "ok") return false;
  }
  return true;
}

/**
 * Prints on a USB printer. Uses a printer Chrome was already allowed to use; if there is none and `mayAsk`, Chrome
 * shows its one-time "Allow access?" list (only works right after a tap – check-in or the Print button).
 * false = no USB support, no printer, the person cancelled, or the printer refused.
 */
export async function printViaUsb(bytes: Uint8Array, mayAsk: boolean): Promise<boolean> {
  const u = usb();
  if (!u) return false;
  try {
    for (const d of await u.getDevices()) {
      try {
        if (await sendUsb(d, bytes)) return true;
      } catch {
        /* this one is unplugged / busy – try the next */
      }
    }
    if (!mayAsk) return false;
    const d = await u.requestDevice({ filters: [] });
    return await sendUsb(d, bytes);
  } catch {
    return false;
  }
}
