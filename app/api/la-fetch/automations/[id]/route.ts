import { NextResponse } from "next/server";
import { ruleSchema } from "@/core/lafetch/validation";
import { audit, bad, lafetchDb, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const { id } = await params;
  const parsed = ruleSchema.partial().safeParse(await readJson(req));
  if (!parsed.success) return bad(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const { data, error } = await lafetchDb().from("lafetch_automation_rules").update(parsed.data).eq("id", id).select("*").single();
  if (error) return bad(error.message, 500);
  await audit(m, "automation.update", "automation", id, { fields: Object.keys(parsed.data) });
  return NextResponse.json({ ok: true, rule: data });
}

// Execution history is kept (rule_id is set null, rule_name preserved).
export async function DELETE(_req: Request, { params }: Ctx) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const { id } = await params;
  const { error } = await lafetchDb().from("lafetch_automation_rules").delete().eq("id", id);
  if (error) return bad(error.message, 500);
  await audit(m, "automation.delete", "automation", id);
  return NextResponse.json({ ok: true });
}
