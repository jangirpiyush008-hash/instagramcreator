import { NextResponse } from "next/server";
import { runTick, syncSheet } from "@/core/lafetch/engine";
import { audit, engineDeps, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/la-fetch/sheet-sync: read the linked Google Sheet now, add new
// creators, and check the first few right away.
export async function POST() {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const deps = engineDeps();
  const result = await syncSheet(deps, { force: true });
  if (result.skipped) return NextResponse.json({ ok: false, error: "Turn on sheet sync and save a sheet link first" }, { status: 400 });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 502 });
  await audit(m, "sheet.sync", "settings", "1", { added: result.added, alreadyMonitored: result.alreadyMonitored, invalid: result.invalid });
  if (result.added > 0) await runTick(deps, { trigger: "manual", maxCreators: Math.min(10, result.added) }).catch(() => null);
  return NextResponse.json({ ...result, ok: true });
}
