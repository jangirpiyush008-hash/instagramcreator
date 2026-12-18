// Next.js server start hook. Only starts the LaFetch background scheduler;
// nothing else in the app is affected.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if ((process.env.LAFETCH_INTERNAL_SCHEDULER ?? "").toLowerCase() === "off") return;
  if (!process.env.SUPABASE_SERVICE_ROLE) return;
  const { startLafetchScheduler } = await import("./web/lib/lafetch-scheduler");
  startLafetchScheduler();
}
