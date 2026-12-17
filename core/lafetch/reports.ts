// Text summaries for daily / weekly / new-creator emails.

import { daysBetween, formatDate } from "./time";
import type { MonitoredCreator, StatusEvent } from "./types";

const MAX_LIST = 50;

function line(c: MonitoredCreator, extra = ""): string {
  const name = c.display_name ? `${c.display_name} ` : "";
  return `• ${name}@${c.instagram_username}${extra ? ` — ${extra}` : ""}  ${c.profile_url}`;
}

function list(cs: MonitoredCreator[], fmt: (c: MonitoredCreator) => string = (c) => line(c)): string {
  if (cs.length === 0) return "  (none)";
  const shown = cs.slice(0, MAX_LIST).map(fmt);
  if (cs.length > MAX_LIST) shown.push(`  …and ${cs.length - MAX_LIST} more (see dashboard)`);
  return shown.join("\n");
}

export interface Counts {
  total: number;
  active: number;
  removed: number;
  notAdded: number;
  failed: number;
  pending: number;
  activePct: number;
}

export function countStatuses(creators: MonitoredCreator[]): Counts {
  const total = creators.length;
  const by = (s: string) => creators.filter((c) => c.status === s).length;
  const active = by("ACTIVE");
  const failed = by("CHECK_FAILED") + by("PROFILE_UNAVAILABLE");
  return {
    total,
    active,
    removed: by("REMOVED"),
    notAdded: by("NOT_ADDED"),
    failed,
    pending: by("PENDING"),
    activePct: total ? Math.round((active / total) * 1000) / 10 : 0,
  };
}

function creatorsFromEvents(events: StatusEvent[], type: StatusEvent["event_type"], byId: Map<string, MonitoredCreator>): MonitoredCreator[] {
  const ids = [...new Set(events.filter((e) => e.event_type === type).map((e) => e.creator_id))];
  return ids.map((id) => byId.get(id)).filter((c): c is MonitoredCreator => !!c);
}

export function dailySummary(creators: MonitoredCreator[], eventsLast24h: StatusEvent[], now: Date, tz: string): string {
  const k = countStatuses(creators);
  const byId = new Map(creators.map((c) => [c.id, c]));
  const removed = creatorsFromEvents(eventsLast24h, "LINK_REMOVED", byId);
  const restored = creatorsFromEvents(eventsLast24h, "LINK_RESTORED", byId);
  const never = creators.filter((c) => c.status === "NOT_ADDED");
  const failed = creators.filter((c) => c.status === "CHECK_FAILED" || c.status === "PROFILE_UNAVAILABLE");
  return [
    `LaFetch daily monitoring summary — ${formatDate(now.toISOString(), tz)}`,
    "",
    `Total monitored creators: ${k.total}`,
    `Active Relay links: ${k.active} (${k.activePct}%)`,
    `Newly removed (last 24h): ${removed.length}`,
    `Restored (last 24h): ${restored.length}`,
    `Never added: ${never.length}`,
    `Failed checks: ${failed.length}`,
    "",
    "Newly removed:",
    list(removed, (c) => line(c, `was ${c.previous_lafetch_username ?? "?"}`)),
    "",
    "Restored:",
    list(restored, (c) => line(c, c.lafetch_username ?? "")),
    "",
    "Never added:",
    list(never, (c) => line(c, `${daysBetween(c.not_added_since, now)} days`)),
    "",
    "Failed checks (not counted as removals):",
    list(failed, (c) => line(c, c.last_error ?? c.status)),
  ].join("\n");
}

export function weeklySummary(creators: MonitoredCreator[], eventsLast7d: StatusEvent[], now: Date, tz: string): string {
  const k = countStatuses(creators);
  const removals = eventsLast7d.filter((e) => e.event_type === "LINK_REMOVED").length;
  const restorations = eventsLast7d.filter((e) => e.event_type === "LINK_RESTORED").length;
  const never = creators.filter((c) => c.status === "NOT_ADDED");
  const longest = creators
    .filter((c) => c.link_state === "removed" && c.removed_at)
    .sort((a, b) => (a.removed_at ?? "").localeCompare(b.removed_at ?? ""))
    .slice(0, 10);
  return [
    `LaFetch weekly report — week ending ${formatDate(now.toISOString(), tz)}`,
    "",
    `Total creators monitored: ${k.total}`,
    `Active Relay link percentage: ${k.activePct}% (${k.active} of ${k.total})`,
    `Total removals this week: ${removals}`,
    `Total restorations this week: ${restorations}`,
    `Creators who have not added their Relay link: ${never.length}`,
    "",
    "Longest removal duration:",
    list(longest, (c) => line(c, `removed ${daysBetween(c.removed_at, now)} days ago (was ${c.previous_lafetch_username ?? "?"})`)),
    "",
    "Not added:",
    list(never, (c) => line(c, `${daysBetween(c.not_added_since, now)} days`)),
  ].join("\n");
}

export function newCreatorsSummary(creators: MonitoredCreator[]): string {
  const has = creators.filter((c) => c.status === "ACTIVE");
  const missing = creators.filter((c) => c.status === "NOT_ADDED");
  const failed = creators.filter((c) => c.status === "CHECK_FAILED" || c.status === "PROFILE_UNAVAILABLE");
  return [
    `${creators.length} newly added creator${creators.length === 1 ? "" : "s"} checked.`,
    "",
    `Have the LaFetch Relay link (${has.length}):`,
    list(has, (c) => line(c, c.relay_url ?? "")),
    "",
    `Do NOT have the Relay link (${missing.length}):`,
    list(missing),
    ...(failed.length ? ["", `Could not be checked — will retry automatically (${failed.length}):`, list(failed, (c) => line(c, c.last_error ?? c.status))] : []),
  ].join("\n");
}

export function noLinkList(creators: MonitoredCreator[], now: Date): string {
  return list(creators, (c) => line(c, `${daysBetween(c.link_state === "removed" ? c.removed_at : c.not_added_since, now)} days without link`));
}
