import { NextResponse } from "next/server";
import { z } from "zod";
import { testRule } from "@/core/lafetch/engine";
import type { AutomationRule } from "@/core/lafetch/types";
import { audit, bad, engineDeps, lafetchDb, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ recipients: z.array(z.string().trim().toLowerCase().email()).max(10).optional() }).nullable();

// Sends the rule's email with real or sample data, marked [TEST].
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const { id } = await params;
  const parsed = schema.safeParse(await readJson(req));
  const { data: rule } = await lafetchDb().from("lafetch_automation_rules").select("*").eq("id", id).maybeSingle();
  if (!rule) return bad("Not found", 404);
  const res = await testRule(engineDeps(), rule as AutomationRule, parsed.success ? parsed.data?.recipients : undefined);
  await audit(m, "automation.test", "automation", id);
  if ("skipped" in res) return bad(res.skipped);
  return NextResponse.json({ ok: res.status === "sent", notification: { status: res.status, error: res.last_error, recipients: res.recipients } });
}
