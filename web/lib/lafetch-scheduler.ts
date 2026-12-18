// Built-in LaFetch scheduler: runs the monitoring tick inside the
// long-running Next.js server every 5 minutes, so creators are checked and
// emails sent even without an external cron job. Overlapping runs (several
// instances, or the /api/la-fetch/cron endpoint) are prevented by the
// database lease in runTick. Turn off with LAFETCH_INTERNAL_SCHEDULER=off.

import { runTick } from "@/core/lafetch/engine";
import { engineDeps } from "@/web/lib/lafetch-server";

const EVERY_MS = 5 * 60_000;
const FIRST_RUN_MS = 60_000;

export function startLafetchScheduler(): void {
  const g = globalThis as { __lafetchScheduler?: boolean };
  if (g.__lafetchScheduler) return;
  g.__lafetchScheduler = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runTick(engineDeps(), { trigger: "scheduled", lockOwner: `internal_${process.pid}` });
      if (r.check?.checked) console.log(`[la-fetch scheduler] checked ${r.check.checked} (${r.check.failed} failed)`);
    } catch (e) {
      console.error("[la-fetch scheduler]", e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
  };
  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), EVERY_MS).unref?.();
  }, FIRST_RUN_MS).unref?.();
  console.log("[la-fetch scheduler] started (every 5 min)");
}
