import { NextResponse } from "next/server";
import { getCurrentUser } from "@/web/lib/supabase-server";
import { supabaseService } from "@/core/database/supabase";
import { SupabaseLafetchStore } from "@/core/lafetch/supabase-store";
import { defaultBioProvider } from "@/core/lafetch/bio-provider";
import { ResendMailer } from "@/core/lafetch/mailer";
import type { EngineDeps } from "@/core/lafetch/engine";

// Access control for the LaFetch Creator Monitor.
//
// Sign-in reuses DecodeCreator's Supabase auth. Access to /la-fetch is
// then limited to members of lafetch_members:
//   owner  — everything, incl. managing members
//   editor — add/check creators, automations, settings
//   viewer — read only
//
// Bootstrap: emails listed in LAFETCH_OWNER_EMAILS (comma-separated)
// become owners on first visit. Pending invites (lafetch_member_invites)
// are claimed the same way.

export type LafetchRole = "owner" | "editor" | "viewer";
const RANK: Record<LafetchRole, number> = { viewer: 1, editor: 2, owner: 3 };

export interface LafetchMember {
  userId: string;
  email: string;
  role: LafetchRole;
}

function ownerEmails(): string[] {
  return (process.env.LAFETCH_OWNER_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export async function getLafetchMember(): Promise<{ signedIn: boolean; member: LafetchMember | null; email?: string }> {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return { signedIn: false, member: null };
  const email = (user.email ?? "").toLowerCase();
  const db = supabaseService();

  const { data: existing } = await db.from("lafetch_members").select("role").eq("user_id", user.id).maybeSingle();
  if (existing) return { signedIn: true, email, member: { userId: user.id, email, role: existing.role as LafetchRole } };

  // Claim bootstrap ownership or a pending invite.
  let role: LafetchRole | null = null;
  if (email && ownerEmails().includes(email)) role = "owner";
  if (!role && email) {
    const { data: invite } = await db.from("lafetch_member_invites").select("role").eq("email", email).maybeSingle();
    if (invite) role = invite.role as LafetchRole;
  }
  if (!role || !email) return { signedIn: true, email, member: null };

  await db.from("lafetch_members").upsert({ user_id: user.id, email, role }, { onConflict: "user_id" });
  await db.from("lafetch_member_invites").delete().eq("email", email);
  await audit({ userId: user.id, email, role }, "member.joined", "member", user.id, { role });
  return { signedIn: true, email, member: { userId: user.id, email, role } };
}

/** For API routes: returns the member, or a JSON error response. */
export async function requireLafetch(min: LafetchRole = "viewer"): Promise<LafetchMember | NextResponse> {
  const { signedIn, member } = await getLafetchMember();
  if (!signedIn) return NextResponse.json({ ok: false, error: "Sign in required" }, { status: 401 });
  if (!member) return NextResponse.json({ ok: false, error: "You do not have access to LaFetch Creator Monitor" }, { status: 403 });
  if (RANK[member.role] < RANK[min]) return NextResponse.json({ ok: false, error: `Requires ${min} role` }, { status: 403 });
  return member;
}

export function canEdit(role: LafetchRole | undefined): boolean {
  return !!role && RANK[role] >= RANK.editor;
}

export async function audit(actor: LafetchMember | null, action: string, targetType: string | null, targetId: string | null, details: Record<string, unknown> = {}) {
  try {
    await supabaseService().from("lafetch_audit_logs").insert({
      actor_id: actor?.userId ?? null,
      actor_email: actor?.email ?? null,
      action,
      target_type: targetType,
      target_id: targetId,
      details,
    });
  } catch {
    // auditing must never break the request
  }
}

export function lafetchStore() {
  return new SupabaseLafetchStore(supabaseService());
}

export function engineDeps(): EngineDeps {
  return { store: lafetchStore(), provider: defaultBioProvider(), mailer: new ResendMailer() };
}

export function lafetchDb() {
  return supabaseService();
}

export async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}
