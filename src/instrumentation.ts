// Server start-up hook (Next.js). On a CAMP SERVER (zero-internet camp) it sends the camp's new work to the
// main system automatically every minute whenever the internet is there (owner 30-11-2026), and copies the camp
// data to the pen drive every few minutes (owner 09-12-2026).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.CAMP_SERVER !== "1") return;
  const { syncNow, getConfig } = await import("@/lib/camp-sync/server");
  const { backupIfDue } = await import("@/lib/camp-sync/usb-backup");
  const tick = async () => {
    // owner 09-12-2026: copy to the pen drive first (works with zero internet), then send when the internet is there
    try {
      if (await getConfig()) await backupIfDue();
    } catch {
      // drive missing: shown on the camp server screen, tried again next minute
    }
    try {
      if (await getConfig()) await syncNow();
    } catch {
      // no camp / no internet: try again next minute
    }
  };
  setTimeout(tick, 15_000);
  setInterval(tick, 60_000);
}
