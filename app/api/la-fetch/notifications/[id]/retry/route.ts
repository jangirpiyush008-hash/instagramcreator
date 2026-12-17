import { NextResponse } from "next/server";
import { retryNotification } from "@/core/lafetch/engine";
import type { NotificationLog } from "@/core/lafetch/types";
import { audit, bad, engineDeps, lafetchDb, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const { id } = await params;
  const { data } = await lafetchDb().from("lafetch_notification_logs").select("*").eq("id", id).maybeSingle();
  if (!data) return bad("Not found", 404);
  if (data.status === "sent") return bad("Already delivered");
  const n = await retryNotification(engineDeps(), data as NotificationLog);
  await audit(m, "notification.retry", "notification", id, { status: n.status });
  return NextResponse.json({ ok: n.status === "sent", status: n.status, error: n.last_error });
}
