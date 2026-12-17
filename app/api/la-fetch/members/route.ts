import { NextResponse } from "next/server";
import { z } from "zod";
import { memberSchema } from "@/core/lafetch/validation";
import { audit, bad, lafetchDb, readJson, requireLafetch } from "@/web/lib/lafetch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const m = await requireLafetch("owner");
  if (m instanceof NextResponse) return m;
  const db = lafetchDb();
  const [members, invites] = await Promise.all([
    db.from("lafetch_members").select("user_id,email,role,created_at").order("created_at"),
    db.from("lafetch_member_invites").select("*").order("created_at"),
  ]);
  return NextResponse.json({ ok: true, members: members.data ?? [], invites: invites.data ?? [] });
}

// Add / change a member. Existing DecodeCreator users get access at once;
// others get an invite that is claimed when they sign in with that email.
export async function POST(req: Request) {
  const m = await requireLafetch("owner");
  if (m instanceof NextResponse) return m;
  const parsed = memberSchema.safeParse(await readJson(req));
  if (!parsed.success) return bad("Valid email and role required");
  const db = lafetchDb();
  const { email, role } = parsed.data;
  const { data: existing } = await db.from("lafetch_members").select("user_id").ilike("email", email).maybeSingle();
  if (existing) {
    if (existing.user_id === m.userId && role !== "owner") return bad("You cannot downgrade yourself");
    await db.from("lafetch_members").update({ role }).eq("user_id", existing.user_id);
  } else {
    await db.from("lafetch_member_invites").upsert({ email, role, created_by: m.userId });
  }
  await audit(m, "member.upsert", "member", email, { role });
  return NextResponse.json({ ok: true });
}

const delSchema = z.object({ email: z.string().trim().toLowerCase().email() });

export async function DELETE(req: Request) {
  const m = await requireLafetch("owner");
  if (m instanceof NextResponse) return m;
  const parsed = delSchema.safeParse(await readJson(req));
  if (!parsed.success) return bad("Email required");
  if (parsed.data.email === m.email) return bad("You cannot remove yourself");
  const db = lafetchDb();
  await db.from("lafetch_members").delete().ilike("email", parsed.data.email);
  await db.from("lafetch_member_invites").delete().eq("email", parsed.data.email);
  await audit(m, "member.remove", "member", parsed.data.email);
  return NextResponse.json({ ok: true });
}
