import { NextResponse } from "next/server";
import { ensureDefaultRules } from "@/core/lafetch/engine";
import { ruleSchema } from "@/core/lafetch/validation";
import { audit, bad, engineDeps, lafetchDb, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const m = await requireLafetch("viewer");
  if (m instanceof NextResponse) return m;
  await ensureDefaultRules(engineDeps());
  const db = lafetchDb();
  const [rules, execs] = await Promise.all([
    db.from("lafetch_automation_rules").select("*").order("created_at"),
    db.from("lafetch_automation_executions").select("*").order("created_at", { ascending: false }).limit(200),
  ]);
  return NextResponse.json({ ok: true, rules: rules.data ?? [], executions: execs.data ?? [] });
}

export async function POST(req: Request) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const parsed = ruleSchema.safeParse(await readJson(req));
  if (!parsed.success) return bad(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const { data, error } = await lafetchDb().from("lafetch_automation_rules").insert({ ...parsed.data, created_by: m.userId }).select("*").single();
  if (error) return bad(error.message, 500);
  await audit(m, "automation.create", "automation", data.id, { name: data.name, trigger: data.trigger_type });
  return NextResponse.json({ ok: true, rule: data });
}
