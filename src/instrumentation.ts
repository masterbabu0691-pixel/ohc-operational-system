// Server start-up hook (Next.js). On a CAMP SERVER (zero-internet camp) it sends the camp's new work to the
// main system automatically every minute whenever the internet is there (owner 30-11-2026).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.CAMP_SERVER !== "1") return;
  const { syncNow, getConfig } = await import("@/lib/camp-sync/server");
  const tick = async () => {
    try {
      if (await getConfig()) await syncNow();
    } catch {
      // no camp / no internet: try again next minute
    }
  };
  setTimeout(tick, 15_000);
  setInterval(tick, 60_000);
}
