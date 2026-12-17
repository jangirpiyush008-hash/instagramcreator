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
  await lafetchStore().updateSettings({ ...parsed.data });
  await audit(m, "settings.update", "settings", "1", parsed.data);
  return NextResponse.json({ ok: true });
}
