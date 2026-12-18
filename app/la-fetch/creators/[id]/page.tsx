import Link from "next/link";
import { notFound } from "next/navigation";
import { BioPreviewCard } from "@/web/components/lafetch/BioPreview";
import { CheckButton } from "@/web/components/lafetch/CheckButton";
import { CreatorEditor } from "@/web/components/lafetch/CreatorEditor";
import { EVENT_LABEL, EVENT_TONE, fmtDate } from "@/web/components/lafetch/format";
import { Empty, PageHeader, Panel, StatusBadge } from "@/web/components/lafetch/ui";
import type { MonitoredCreator, MonitoringLog, NotificationLog, StatusEvent } from "@/core/lafetch/types";
import { canEdit, getLafetchMember, lafetchDb, lafetchStore } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function CreatorDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { member } = await getLafetchMember();
  const db = lafetchDb();
  const [c, ev, logs, notes, settings] = await Promise.all([
    db.from("lafetch_monitored_creators").select("*").eq("id", id).maybeSingle(),
    db.from("lafetch_status_events").select("*").eq("creator_id", id).order("occurred_at", { ascending: false }).limit(500),
    db.from("lafetch_monitoring_logs").select("*").eq("creator_id", id).order("checked_at", { ascending: false }).limit(60),
    db.from("lafetch_notification_logs").select("id,kind,subject,status,recipients,created_at,sent_at,last_error").eq("creator_id", id).order("created_at", { ascending: false }).limit(100),
    lafetchStore().getSettings(),
  ]);
  const creator = c.data as MonitoredCreator | null;
  if (!creator) notFound();
  const events = (ev.data ?? []) as StatusEvent[];
  const checks = (logs.data ?? []) as MonitoringLog[];
  const notifications = (notes.data ?? []) as NotificationLog[];
  const tz = settings.timezone;
  const removals = events.filter((e) => e.event_type === "LINK_REMOVED");
  const restorations = events.filter((e) => e.event_type === "LINK_RESTORED");
  const edit = canEdit(member?.role);

  const facts: [string, React.ReactNode][] = [
    ["Creator name", creator.display_name ?? "—"],
    ["Instagram", <a key="ig" href={creator.profile_url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">@{creator.instagram_username}</a>],
    ["LaFetch username", creator.lafetch_username ?? (creator.previous_lafetch_username ? <span key="p" className="line-through text-muted-foreground">{creator.previous_lafetch_username}</span> : "—")],
    ["Relay URL", creator.relay_url ? <a key="r" href={creator.relay_url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline break-all">{creator.relay_url}</a> : creator.previous_relay_url ? <span key="pr" className="line-through text-muted-foreground break-all">{creator.previous_relay_url}</span> : "—"],
    ["Current status", <StatusBadge key="s" status={creator.status} />],
    ["First detected", fmtDate(creator.first_detected_at, tz)],
    ["Last checked", fmtDate(creator.last_checked_at, tz)],
    ["Last confirmed active", fmtDate(creator.last_confirmed_at, tz)],
    ["Removed", fmtDate(creator.removed_at, tz)],
    ["Restored", fmtDate(creator.restored_at, tz)],
    ["Next check", fmtDate(creator.next_check_at, tz)],
    ["Monitoring since", fmtDate(creator.created_at, tz)],
  ];

  return (
    <div className="space-y-6">
      <div className="text-sm"><Link href="/la-fetch/creators" className="text-muted-foreground hover:text-foreground">← All creators</Link></div>
      <PageHeader title={`@${creator.instagram_username}`} description={creator.display_name ?? undefined} actions={edit ? <CheckButton ids={[creator.id]} label="Check now" /> : undefined} />
      {creator.last_error && creator.status === "CHECK_FAILED" && (
        <div className="rounded-lg border border-orange-500/40 bg-orange-500/10 p-3 text-sm">Last check failed: {creator.last_error}. This is not treated as a removal; it will retry automatically.</div>
      )}
      <Panel title="Instagram bio preview">
        <BioPreviewCard
          username={creator.instagram_username}
          displayName={creator.display_name}
          snapshot={(() => { const l = checks.find((x) => x.bio_excerpt != null); return l ? { bio_excerpt: l.bio_excerpt, links: l.links ?? [], checked_at: l.checked_at, provider: l.provider, outcome: l.outcome, error: l.error } : null; })()}
        />
      </Panel>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel title="Details" className="lg:col-span-1">
          <dl className="space-y-2.5 text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
            ))}
          </dl>
          {edit && <div className="mt-5 pt-4 border-t border-border"><CreatorEditor id={creator.id} displayName={creator.display_name} notes={creator.notes} /></div>}
          {!edit && creator.notes && <p className="mt-4 text-sm text-muted-foreground">{creator.notes}</p>}
        </Panel>

        <Panel title="Activity timeline" className="lg:col-span-2">
          {events.length === 0 ? <Empty>No activity yet.</Empty> : (
            <ol className="relative border-l border-border ml-2 space-y-4">
              {events.map((e) => (
                <li key={e.id} className="ml-5">
                  <span className={"absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full " + (EVENT_TONE[e.event_type] ?? "bg-neutral-400")} />
                  <div className="text-sm font-medium">{EVENT_LABEL[e.event_type] ?? e.event_type}</div>
                  <div className="text-xs text-muted-foreground">{fmtDate(e.occurred_at, tz)}</div>
                  <div className="text-xs mt-0.5 text-foreground/80">
                    {e.event_type === "LINK_DETECTED" && <>Relay: {e.lafetch_username} · {e.relay_url}</>}
                    {e.event_type === "LINK_RESTORED" && <>Relay: {e.lafetch_username} · {e.relay_url}</>}
                    {e.event_type === "LINK_REMOVED" && <>Previous relay: {e.previous_lafetch_username} · {e.previous_relay_url} · last confirmed {fmtDate(e.last_confirmed_at, tz)}</>}
                    {e.event_type === "RELAY_CHANGED" && <>{e.previous_lafetch_username} → {e.lafetch_username}</>}
                    {(e.event_type === "CHECK_FAILED" || e.event_type === "PROFILE_UNAVAILABLE") && <>{String((e.details as { error?: string }).error ?? "")}</>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title={`Removal history (${removals.length})`}>
          {removals.length === 0 ? <Empty>Never removed.</Empty> : (
            <table className="w-full text-sm"><thead className="text-xs text-muted-foreground text-left"><tr><th className="py-1">Removed</th><th>Relay username</th><th>Last confirmed</th></tr></thead>
              <tbody>{removals.map((e) => <tr key={e.id} className="border-t border-border"><td className="py-1.5">{fmtDate(e.occurred_at, tz)}</td><td>{e.previous_lafetch_username}</td><td>{fmtDate(e.last_confirmed_at, tz)}</td></tr>)}</tbody></table>
          )}
        </Panel>
        <Panel title={`Restoration history (${restorations.length})`}>
          {restorations.length === 0 ? <Empty>No restorations.</Empty> : (
            <table className="w-full text-sm"><thead className="text-xs text-muted-foreground text-left"><tr><th className="py-1">Restored</th><th>Relay username</th></tr></thead>
              <tbody>{restorations.map((e) => <tr key={e.id} className="border-t border-border"><td className="py-1.5">{fmtDate(e.occurred_at, tz)}</td><td>{e.lafetch_username}</td></tr>)}</tbody></table>
          )}
        </Panel>
        <Panel title="Notification history">
          {notifications.length === 0 ? <Empty>No emails about this creator.</Empty> : (
            <ul className="divide-y divide-border text-sm">{notifications.map((n) => <li key={n.id} className="py-2 flex justify-between gap-3"><span className="truncate min-w-0">{n.subject}</span><span className={"text-xs whitespace-nowrap " + (n.status === "sent" ? "text-emerald-600" : "text-red-600")}>{n.status} · {fmtDate(n.created_at, tz)}</span></li>)}</ul>
          )}
        </Panel>
        <Panel title="Recent checks">
          {checks.length === 0 ? <Empty>Not checked yet.</Empty> : (
            <ul className="divide-y divide-border text-sm">{checks.map((l) => (
              <li key={l.id} className="py-2 flex justify-between gap-3">
                <span>{fmtDate(l.checked_at, tz)}</span>
                <span className="truncate text-muted-foreground">{l.outcome === "found" ? `✓ ${l.lafetch_username}` : l.outcome === "not_found" ? "No Relay link" : l.error}</span>
                <span className="text-xs text-muted-foreground">{l.provider}</span>
              </li>
            ))}</ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
