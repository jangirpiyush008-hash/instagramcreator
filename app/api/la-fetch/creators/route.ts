import { NextResponse } from "next/server";
import { addCreators, runTick } from "@/core/lafetch/engine";
import { buildImportPreview } from "@/core/lafetch/import";
import { importSchema } from "@/core/lafetch/validation";
import { CREATOR_STATUSES } from "@/core/lafetch/types";
import { audit, bad, engineDeps, lafetchDb, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/la-fetch/creators?status=ACTIVE&q=name
export async function GET(req: Request) {
  const m = await requireLafetch("viewer");
  if (m instanceof NextResponse) return m;
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  let query = lafetchDb().from("lafetch_monitored_creators").select("*").is("archived_at", null).order("created_at", { ascending: false }).limit(5000);
  if (status && (CREATOR_STATUSES as readonly string[]).includes(status)) query = query.eq("status", status);
  if (q) query = query.or(`instagram_username.ilike.%${q.replace(/[%,()]/g, "")}%,display_name.ilike.%${q.replace(/[%,()]/g, "")}%,lafetch_username.ilike.%${q.replace(/[%,()]/g, "")}%`);
  const { data, error } = await query;
  if (error) return bad(error.message, 500);
  return NextResponse.json({ ok: true, creators: data });
}

// POST /api/la-fetch/creators  { rows: [{input, displayName?, notes?}], preview?: true }
// Single creator = one row; bulk paste / CSV / Excel = many rows.
export async function POST(req: Request) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const parsed = importSchema.safeParse(await readJson(req));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Invalid input");
  const deps = engineDeps();

  const usernames = parsed.data.rows.map((r) => r.input);
  const prelim = buildImportPreview(parsed.data.rows, []);
  const existing = await deps.store.existingUsernames(prelim.flatMap((p) => (p.instagramUsername ? [p.instagramUsername] : [])));
  const preview = buildImportPreview(parsed.data.rows, existing);
  if (parsed.data.preview) return NextResponse.json({ ok: true, preview });

  const ready = preview.filter((p) => p.status === "ready" && p.instagramUsername && p.profileUrl);
  const result = await addCreators(
    deps,
    ready.map((p) => ({ instagram_username: p.instagramUsername!, profile_url: p.profileUrl!, display_name: p.displayName ?? null, notes: p.notes ?? null })),
  );
  if (result.inserted.length > 0) {
    await lafetchDb().from("lafetch_monitored_creators").update({ created_by: m.userId }).in("id", result.inserted.map((c) => c.id));
    await audit(m, "creators.import", "import_batch", result.batchId, { count: result.inserted.length, received: usernames.length });
    // Check the first few right away; the scheduler picks up the rest.
    await runTick(deps, { trigger: "manual", maxCreators: Math.min(10, result.inserted.length) }).catch(() => null);
  }
  return NextResponse.json({ ok: true, preview, imported: result.inserted.length, skipped: preview.length - result.inserted.length, batchId: result.batchId });
}
