import Link from "next/link";
import { CheckButton } from "@/web/components/lafetch/CheckButton";
import { RelayFirstList } from "@/web/components/lafetch/RelayFirstList";
import { Empty, Kpi, PageHeader, Panel, StatusBadge, btn } from "@/web/components/lafetch/ui";
import { EVENT_LABEL, fmtAgo, fmtDate } from "@/web/components/lafetch/format";
import { loadRecentEvents, loadRecentNotifications, loadRuns, loadStatusCounts } from "@/web/lib/lafetch-data";
import { getLafetchMember, lafetchStore } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function LafetchOverview() {
  const { member } = await getLafetchMember();
  const canEdit = member?.role !== "viewer";
  const [{ rows, counts }, removals, restorations, activity, notifications, runs, settings] = await Promise.all([
    loadStatusCounts(),
    loadRecentEvents(8, ["LINK_REMOVED"]),
    loadRecentEvents(8, ["LINK_RESTORED"]),
    loadRecentEvents(12),
    loadRecentNotifications(8),
    loadRuns(1),
    lafetchStore().getSettings(),
  ]);
  const tz = settings.timezone;
  const nextDue = rows.map((r) => r.next_check_at).filter((d): d is string => !!d).sort()[0] ?? null;
  const nowMs = Date.now();
  const queued = rows.filter((r) => r.next_check_at && new Date(r.next_check_at).getTime() <= nowMs).length;
  const lastRun = runs[0];
  // Free-API reads that saw another link first: the Relay link may be hidden.
  const relayNotFirst = rows.filter((r) => r.status === "CHECK_FAILED" && (r.last_error ?? "").startsWith("Only the first bio link"));

  return (
    <div className="space-y-6">
      <PageHeader
        title="LaFetch Creator Monitor"
        description="Tracks whether creators keep their LaFetch Relay link in their Instagram bio."
        actions={
          canEdit ? (
            <>
              <Link href="/la-fetch/creators?add=1" className={btn.primary}>Add Creators</Link>
              <Link href="/la-fetch/creators?add=1&tab=file" className={btn.outline}>Import CSV</Link>
              <CheckButton all label="Check All Creators" />
              <Link href="/la-fetch/removed" className={btn.outline}>View Removed</Link>
              <Link href="/la-fetch/automations" className={btn.outline}>Configure Automations</Link>
            </>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi label="Total Creators" value={counts.total} href="/la-fetch/creators" hint={counts.pending ? `${counts.pending} awaiting first check` : undefined} />
        <Kpi label="Active LaFetch Links" value={counts.active} tone="good" href="/la-fetch/active" hint={`${counts.activePct}% of creators`} />
        <Kpi label="Removed Links" value={counts.removed} tone="bad" href="/la-fetch/removed" />
        <Kpi label="Never Added" value={counts.notAdded} tone="warn" href="/la-fetch/not-added" />
        <Kpi label="Monitoring Errors" value={counts.failed} tone="muted" href="/la-fetch/creators?status=CHECK_FAILED" />
      </div>

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-[220px] flex-1">
            <div className="flex justify-between text-sm mb-1.5">
              <span className="font-medium">Active link rate</span>
              <span className="tabular-nums font-semibold">{counts.activePct}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, counts.activePct)}%` }} />
            </div>
          </div>
          <div className="text-sm">
            <div className="text-muted-foreground text-xs uppercase tracking-wider">Next scheduled check</div>
            <div className="font-medium">{!settings.monitoring_enabled ? "Paused" : queued > 0 ? `Now · ${queued} creator${queued === 1 ? "" : "s"} queued` : nextDue ? `${fmtDate(nextDue, tz)} (${fmtAgo(nextDue)})` : "—"}</div>
          </div>
          <div className="text-sm">
            <div className="text-muted-foreground text-xs uppercase tracking-wider">Last run</div>
            <div className="font-medium">{lastRun ? `${fmtAgo(lastRun.started_at)} · ${lastRun.checked} checked, ${lastRun.failed} failed` : "No runs yet"}</div>
          </div>
          <div className="text-sm">
            <div className="text-muted-foreground text-xs uppercase tracking-wider">Scheduler heartbeat</div>
            <div className="font-medium">{settings.last_tick_at ? fmtAgo(settings.last_tick_at) : <span className="text-amber-600">Not running — see Settings</span>}</div>
          </div>
        </div>
      </Panel>

      {relayNotFirst.length > 0 && (
        <Panel title={`Ask to move the Relay link first (${relayNotFirst.length})`}>
          <RelayFirstList rows={relayNotFirst.map((r) => ({ id: r.id, instagram_username: r.instagram_username, display_name: r.display_name }))} />
        </Panel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="Recent removals" action={<Link href="/la-fetch/removed" className="text-xs text-primary hover:underline">View all</Link>}>
          {removals.length === 0 ? <Empty>No removals yet.</Empty> : (
            <ul className="divide-y divide-border">
              {removals.map((e) => (
                <li key={e.id} className="py-2 flex items-center justify-between gap-3 text-sm min-w-0">
                  <Link href={`/la-fetch/creators/${e.creator_id}`} className="font-medium hover:underline truncate min-w-0">@{e.creator?.instagram_username}</Link>
                  <span className="text-muted-foreground truncate min-w-0">was {e.previous_lafetch_username ?? "—"}</span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{fmtAgo(e.occurred_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Recently restored">
          {restorations.length === 0 ? <Empty>No restorations yet.</Empty> : (
            <ul className="divide-y divide-border">
              {restorations.map((e) => (
                <li key={e.id} className="py-2 flex items-center justify-between gap-3 text-sm min-w-0">
                  <Link href={`/la-fetch/creators/${e.creator_id}`} className="font-medium hover:underline truncate min-w-0">@{e.creator?.instagram_username}</Link>
                  <span className="text-muted-foreground truncate min-w-0">{e.lafetch_username}</span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{fmtAgo(e.occurred_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Latest monitoring activity" action={<Link href="/la-fetch/history" className="text-xs text-primary hover:underline">Full history</Link>}>
          {activity.length === 0 ? <Empty>No activity yet — add creators to start monitoring.</Empty> : (
            <ul className="divide-y divide-border">
              {activity.map((e) => (
                <li key={e.id} className="py-2 flex items-center justify-between gap-3 text-sm min-w-0">
                  <span className="truncate min-w-0"><Link href={`/la-fetch/creators/${e.creator_id}`} className="font-medium hover:underline">@{e.creator?.instagram_username}</Link> <span className="text-muted-foreground">— {EVENT_LABEL[e.event_type] ?? e.event_type}</span></span>
                  {e.to_status && e.to_status !== "PENDING" ? <StatusBadge status={e.to_status} /> : null}
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{fmtAgo(e.occurred_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Recent email notifications" action={<Link href="/la-fetch/settings#emails" className="text-xs text-primary hover:underline">Delivery log</Link>}>
          {notifications.length === 0 ? <Empty>No emails sent yet.</Empty> : (
            <ul className="divide-y divide-border">
              {notifications.map((n) => (
                <li key={n.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                  <span className="truncate min-w-0">{n.subject}</span>
                  <span className={"text-xs whitespace-nowrap " + (n.status === "sent" ? "text-emerald-600" : n.status === "failed" ? "text-red-600" : "text-muted-foreground")}>{n.status} · {fmtAgo(n.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
