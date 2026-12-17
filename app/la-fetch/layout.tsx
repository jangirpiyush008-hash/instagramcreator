import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLafetchMember } from "@/web/lib/lafetch-server";
import { loadStatusCounts } from "@/web/lib/lafetch-data";
import { LafetchMobileNav, LafetchSidebar } from "@/web/components/lafetch/LafetchNav";

export const metadata: Metadata = {
  title: "LaFetch Creator Monitor — DecodeCreator",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

// /la-fetch — LaFetch Creator Monitor, a separate product area inside
// DecodeCreator. Reuses DecodeCreator sign-in; access limited to
// LaFetch members (see web/lib/lafetch-server.ts).
export default async function LafetchLayout({ children }: { children: React.ReactNode }) {
  const { signedIn, member, email } = await getLafetchMember();
  if (!signedIn) redirect(`/login?next=${encodeURIComponent("/la-fetch")}`);

  if (!member) {
    return (
      <div className="container py-16 max-w-xl">
        <div className="rounded-xl border border-border bg-card p-8 text-center">
          <h1 className="text-xl font-bold">LaFetch Creator Monitor</h1>
          <p className="text-sm text-muted-foreground mt-2">
            {email ? <>You are signed in as <strong>{email}</strong>, which doesn&apos;t have access yet.</> : "Your account doesn't have access yet."} Ask a LaFetch owner to invite this email.
          </p>
          <Link href="/" className="inline-block mt-6 text-sm font-medium text-primary hover:underline">← Back to Decode Creators</Link>
        </div>
      </div>
    );
  }

  const { counts } = await loadStatusCounts().catch(() => ({ counts: null }));
  const navCounts: Record<string, number> = counts
    ? { "/la-fetch/creators": counts.total, "/la-fetch/active": counts.active, "/la-fetch/removed": counts.removed, "/la-fetch/not-added": counts.notAdded }
    : {};

  return (
    <div className="min-h-[calc(100vh-4rem)] flex" data-lafetch-role={member.role}>
      <aside className="hidden md:flex md:w-60 lg:w-64 shrink-0 border-r border-border bg-card/40 flex-col">
        <div className="px-5 pt-6">
          <div className="flex items-center gap-2">
            <span className="h-7 w-7 rounded-lg bg-gradient-ig" aria-hidden />
            <div>
              <div className="text-sm font-bold leading-tight">LaFetch</div>
              <div className="text-[11px] text-muted-foreground leading-tight">Creator Monitor</div>
            </div>
          </div>
        </div>
        <LafetchSidebar counts={navCounts} />
        <div className="p-4 border-t border-border text-xs space-y-2">
          <div className="text-muted-foreground truncate" title={member.email}>{member.email} · {member.role}</div>
          <Link href="/" className="block font-medium text-foreground/80 hover:text-foreground">← Back to Decode Creators</Link>
        </div>
      </aside>
      <div className="flex-1 min-w-0 px-4 sm:px-6 py-4 lg:py-8">
        <div className="md:hidden mb-4">
          <div className="flex items-center justify-between mb-2">
            <div className="font-bold">LaFetch Creator Monitor</div>
            <Link href="/" className="text-xs font-medium text-muted-foreground">← Decode Creators</Link>
          </div>
          <LafetchMobileNav />
        </div>
        {children}
      </div>
    </div>
  );
}
