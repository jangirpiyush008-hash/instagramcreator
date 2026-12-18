import { NextResponse } from "next/server";
import { settingsSchema } from "@/core/lafetch/validation";
import { audit, bad, lafetchStore, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const m = await requireLafetch("viewer");
  if (m instanceof NextResponse) return m;
  return NextResponse.json({ ok: true, settings: await lafetchStore().getSettings() });
}

export async function PATCH(req: Request) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const parsed = settingsSchema.safeParse(await readJson(req));
  if (!parsed.success) return bad(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  try {
    await lafetchStore().updateSettings({ ...parsed.data });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/sheet_/.test(msg)) return bad("Database is missing the sheet columns: run supabase/migrations/0015_lafetch_sheet_sync.sql in Supabase", 500);
    return bad(msg, 500);
  }
  await audit(m, "settings.update", "settings", "1", parsed.data);
  return NextResponse.json({ ok: true });
}
