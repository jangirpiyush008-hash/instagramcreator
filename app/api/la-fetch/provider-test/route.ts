import { NextResponse } from "next/server";
import { z } from "zod";
import { defaultBioProvider } from "@/core/lafetch/bio-provider";
import { parseInstagramRef } from "@/core/lafetch/import";
import { primaryRelayLink } from "@/core/lafetch/relay";
import { bad, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ input: z.string().trim().min(1).max(300) });

// Settings → "Test a username": runs one live bio check through the
// configured data sources without saving anything.
export async function POST(req: Request) {
  const m = await requireLafetch("editor");
  if (m instanceof NextResponse) return m;
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return bad("Enter an Instagram username or URL");
  const ref = parseInstagramRef(parsed.data.input);
  if ("error" in ref) return bad(ref.error);
  const r = await defaultBioProvider().fetchBio(ref.username);
  if (r.kind !== "ok") return NextResponse.json({ ok: false, username: ref.username, provider: r.provider, error: r.kind === "failed" ? r.error : r.reason });
  const link = primaryRelayLink([r.bio, ...r.links]);
  return NextResponse.json({ ok: true, username: ref.username, provider: r.provider, bio: r.bio.slice(0, 300), links: r.links, relay: link });
}
