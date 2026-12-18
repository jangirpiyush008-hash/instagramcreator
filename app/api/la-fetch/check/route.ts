import { NextResponse } from "next/server";
import { z } from "zod";
import { runUntilDrained } from "@/core/lafetch/engine";
import { audit, bad, engineDeps, lafetchDb, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ ids: z.array(z.string().uuid()).max(5000).optional(), all: z.boolean().optional() });

// POST /api/la-fetch/check  { ids: [...] } or { all: true }
// Queues the creators for an immediate check, runs the first batch now,
// and leaves the rest to the background scheduler.
export async function POST(req: Request) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success || (!parsed.data.all && !parsed.data.ids?.length)) return bad("Pass ids or all:true");
  const db = lafetchDb();
  // Epoch timestamp puts these ahead of normally-scheduled creators.
  const queuedAt = new Date(0).toISOString();
  let q = db.from("lafetch_monitored_creators").update({ next_check_at: queuedAt }).is("archived_at", null);
  q = parsed.data.all ? q.not("id", "is", null) : q.in("id", parsed.data.ids!);
  const { error } = await q;
  if (error) return bad(error.message, 500);
  const count = parsed.data.all ? null : parsed.data.ids!.length;
  await audit(m, "creators.check_now", "creator", null, { all: !!parsed.data.all, count });
  // Check the whole queue now (about 45 s of work); any rest stays queued.
  const res = await runUntilDrained(engineDeps(), { budgetMs: 45_000 });
  return NextResponse.json({ ok: true, result: res });
}
