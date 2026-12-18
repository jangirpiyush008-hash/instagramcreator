import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, bad, lafetchDb, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const m = await requireLafetch("viewer");
  if (m instanceof NextResponse) return m;
  const { id } = await params;
  const db = lafetchDb();
  if (new URL(req.url).searchParams.get("preview") === "1") {
    // Latest check that actually read the profile (bio + links).
    const { data, error } = await db
      .from("lafetch_monitoring_logs")
      .select("bio_excerpt,links,checked_at,provider,outcome,error")
      .eq("creator_id", id)
      .not("bio_excerpt", "is", null)
      .order("checked_at", { ascending: false })
      .limit(1);
    if (error) return bad(error.message, 500);
    return NextResponse.json({ ok: true, snapshot: data?.[0] ?? null });
  }
  const [c, ev, logs, notes] = await Promise.all([
    db.from("lafetch_monitored_creators").select("*").eq("id", id).maybeSingle(),
    db.from("lafetch_status_events").select("*").eq("creator_id", id).order("occurred_at", { ascending: false }).limit(500),
    db.from("lafetch_monitoring_logs").select("*").eq("creator_id", id).order("checked_at", { ascending: false }).limit(200),
    db.from("lafetch_notification_logs").select("id,kind,subject,status,recipients,created_at,sent_at,last_error").eq("creator_id", id).order("created_at", { ascending: false }).limit(200),
  ]);
  if (!c.data) return bad("Not found", 404);
  return NextResponse.json({ ok: true, creator: c.data, events: ev.data ?? [], logs: logs.data ?? [], notifications: notes.data ?? [] });
}

const patchSchema = z.object({ display_name: z.string().trim().max(120).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional() });

export async function PATCH(req: Request, { params }: Ctx) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const { id } = await params;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success) return bad("Invalid input");
  const { error } = await lafetchDb().from("lafetch_monitored_creators").update({ ...parsed.data, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return bad(error.message, 500);
  await audit(m, "creator.update", "creator", id, parsed.data);
  return NextResponse.json({ ok: true });
}

// Stop monitoring. History is kept (soft archive), never deleted.
export async function DELETE(_req: Request, { params }: Ctx) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const { id } = await params;
  const { error } = await lafetchDb().from("lafetch_monitored_creators").update({ archived_at: new Date().toISOString(), next_check_at: null }).eq("id", id);
  if (error) return bad(error.message, 500);
  await audit(m, "creator.archive", "creator", id);
  return NextResponse.json({ ok: true });
}
