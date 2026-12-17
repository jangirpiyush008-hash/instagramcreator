import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { runTick } from "@/core/lafetch/engine";
import { engineDeps } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Background scheduler entry point. Call every 5–15 minutes from Railway
// Cron (or Supabase pg_cron / any uptime pinger):
//
//   curl -fsS -X POST https://decodecreator.com/api/la-fetch/cron \
//        -H "Authorization: Bearer $LAFETCH_CRON_SECRET"
//
// Each tick: checks creators that are due (batch_size), sends event
// alerts, runs daily/weekly/reminder automations, notifies finished
// imports and retries failed emails. State lives in Postgres, so ticks
// are idempotent and a lease prevents overlapping runs.

function authorized(req: Request): boolean {
  const secret = (process.env.LAFETCH_CRON_SECRET ?? "").trim();
  if (secret.length < 16) return false;
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handle(req: Request) {
  if (!authorized(req)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  try {
    const result = await runTick(engineDeps(), { trigger: "scheduled" });
    return NextResponse.json(result);
  } catch (e) {
    console.error("[la-fetch cron]", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Tick failed" }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
