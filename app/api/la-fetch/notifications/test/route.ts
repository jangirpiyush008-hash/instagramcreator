import { NextResponse } from "next/server";
import { z } from "zod";
import { sendAndLog } from "@/core/lafetch/engine";
import { audit, bad, engineDeps, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ to: z.array(z.string().trim().toLowerCase().email()).min(1).max(10) });

export async function POST(req: Request) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return bad("Enter at least one valid email address");
  const n = await sendAndLog(engineDeps(), {
    executionId: null, ruleId: null, creatorId: null, kind: "test", recipients: parsed.data.to,
    subject: "[TEST] LaFetch Creator Monitor email delivery",
    text: "This is a test email from LaFetch Creator Monitor on DecodeCreator.\n\nIf you received it, email notifications are configured correctly.",
  });
  await audit(m, "notification.test", "notification", n.id, { to: parsed.data.to });
  return NextResponse.json({ ok: n.status === "sent", status: n.status, error: n.last_error });
}
