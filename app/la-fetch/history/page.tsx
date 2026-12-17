import Link from "next/link";
import { EVENT_LABEL, EVENT_TONE, fmtDate } from "@/web/components/lafetch/format";
import { Empty, PageHeader, Panel, StatusBadge } from "@/web/components/lafetch/ui";
import { loadLogs, loadRecentEvents, loadRuns } from "@/web/lib/lafetch-data";
import { lafetchStore } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

const FILTERS = [
  ["", "All events"],
  ["LINK_REMOVED", "Removals"],
  ["LINK_RESTORED", "Restorations"],
  ["LINK_DETECTED", "Detections"],
  ["CHECK_FAILED", "Failures"],
] as const;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  const valid = FILTERS.some(([v]) => v === type) ? type : "";
  const [events, runs, logs, settings] = await Promise.all([
    loadRecentEvents(300, valid ? [valid] : undefined),
    loadRuns(15),
    loadLogs(100),
    lafetchStore().getSettings(),
  ]);
  const tz = settings.timezone;
  return (
    <div className="space-y-6">
      <PageHeader title="Monitoring History" description="Every status change is recorded permanently — history is never overwritten or deleted." />
      <div className="flex flex-wrap gap-2">
        {FILTERS.map(([v, label]) => (
          <Link key={v} href={v ? `/la-fetch/history?type=${v}` : "/la-fetch/history"} className={"px-3 py-1.5 rounded-full text-sm border " + (valid === v ? "bg-primary text-primary-foreground border-primary" : "border-border hover:bg-muted")}>{label}</Link>
        ))}
      </div>
      <Panel title="Status events">
        {events.length === 0 ? <Empty>No events yet.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted-foreground text-left"><tr><th className="py-2">When</th><th>Creator</th><th>Event</th><th>Status</th><th className="hidden md:table-cell">Relay</th></tr></thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="border-t border-border">
                    <td className="py-2 whitespace-nowrap text-muted-foreground">{fmtDate(e.occurred_at, tz)}</td>
                    <td><Link href={`/la-fetch/creators/${e.creator_id}`} className="font-medium hover:underline">@{e.creator?.instagram_username}</Link></td>
                    <td><span className="inline-flex items-center gap-2"><span className={"h-2 w-2 rounded-full " + (EVENT_TONE[e.event_type] ?? "bg-neutral-400")} />{EVENT_LABEL[e.event_type] ?? e.event_type}</span></td>
                    <td>{e.to_status ? <StatusBadge status={e.to_status} /> : null}</td>
                    <td className="hidden md:table-cell text-muted-foreground truncate max-w-[240px]">{e.lafetch_username ?? e.previous_lafetch_username ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="Monitoring runs">
          {runs.length === 0 ? <Empty>No runs yet.</Empty> : (
            <ul className="divide-y divide-border text-sm">{runs.map((r) => (
              <li key={r.id} className="py-2 flex justify-between gap-3">
                <span className="whitespace-nowrap">{fmtDate(r.started_at, tz)} <span className="text-xs text-muted-foreground">({r.trigger})</span></span>
                <span className="text-muted-foreground">{r.checked} checked · {r.failed} failed{r.note ? ` · ${r.note}` : ""}</span>
              </li>
            ))}</ul>
          )}
        </Panel>
        <Panel title="Latest bio checks">
          {logs.length === 0 ? <Empty>No checks yet.</Empty> : (
            <ul className="divide-y divide-border text-sm max-h-[420px] overflow-auto">{logs.map((l) => (
              <li key={l.id} className="py-2 flex justify-between gap-3">
                <span className="whitespace-nowrap text-muted-foreground">{fmtDate(l.checked_at, tz)}</span>
                <Link href={`/la-fetch/creators/${l.creator?.id}`} className="font-medium hover:underline truncate min-w-0">@{l.creator?.instagram_username}</Link>
                <span className={"truncate " + (l.outcome === "found" ? "text-emerald-600" : l.outcome === "not_found" ? "text-amber-600" : "text-red-600")}>{l.outcome === "found" ? l.lafetch_username : l.outcome === "not_found" ? "no link" : l.error ?? l.outcome}</span>
              </li>
            ))}</ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
