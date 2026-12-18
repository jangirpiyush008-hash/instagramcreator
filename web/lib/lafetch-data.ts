import { lafetchDb } from "@/web/lib/lafetch-server";
import { countStatuses } from "@/core/lafetch/reports";
import type { AutomationExecution, AutomationRule, MonitoredCreator, MonitoringRun, NotificationLog, StatusEvent } from "@/core/lafetch/types";

// Read helpers for /la-fetch server components (service role, called
// only after the layout has verified LaFetch membership).

export async function loadCreators(status?: string): Promise<MonitoredCreator[]> {
  const out: MonitoredCreator[] = [];
  for (let from = 0; ; from += 1000) {
    let q = lafetchDb().from("lafetch_monitored_creators").select("*").is("archived_at", null).order("created_at", { ascending: false }).range(from, from + 999);
    if (status) q = q.eq("status", status);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as MonitoredCreator[]));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

export async function loadStatusCounts() {
  const { data } = await lafetchDb().from("lafetch_monitored_creators").select("status,link_state,id,instagram_username,display_name,removed_at,restored_at,previous_lafetch_username,lafetch_username,profile_url,not_added_since,created_at,next_check_at,last_error").is("archived_at", null).limit(20000);
  const rows = (data ?? []) as MonitoredCreator[];
  return { rows, counts: countStatuses(rows) };
}

export async function loadRecentEvents(limit = 20, types?: string[]): Promise<(StatusEvent & { creator?: Pick<MonitoredCreator, "id" | "instagram_username" | "display_name"> })[]> {
  let q = lafetchDb().from("lafetch_status_events").select("*, creator:lafetch_monitored_creators(id,instagram_username,display_name)").order("occurred_at", { ascending: false }).limit(limit);
  if (types?.length) q = q.in("event_type", types);
  const { data } = await q;
  return (data ?? []) as never;
}

export async function loadRecentNotifications(limit = 10): Promise<NotificationLog[]> {
  const { data } = await lafetchDb().from("lafetch_notification_logs").select("id,kind,subject,status,recipients,attempts,last_error,next_retry_at,sent_at,created_at,creator_id,rule_id,execution_id").order("created_at", { ascending: false }).limit(limit);
  return (data ?? []) as NotificationLog[];
}

export async function loadRuns(limit = 10): Promise<MonitoringRun[]> {
  const { data } = await lafetchDb().from("lafetch_monitoring_runs").select("*").order("started_at", { ascending: false }).limit(limit);
  return (data ?? []) as MonitoringRun[];
}

export async function loadLogs(limit = 100) {
  const { data } = await lafetchDb().from("lafetch_monitoring_logs").select("id,checked_at,outcome,provider,lafetch_username,relay_url,error,duration_ms,creator:lafetch_monitored_creators(id,instagram_username,display_name)").order("checked_at", { ascending: false }).limit(limit);
  return (data ?? []) as unknown as {
    id: number; checked_at: string; outcome: string; provider: string | null; lafetch_username: string | null; relay_url: string | null; error: string | null; duration_ms: number | null;
    creator: { id: string; instagram_username: string; display_name: string | null } | null;
  }[];
}

export async function loadRulesAndExecutions(): Promise<{ rules: AutomationRule[]; executions: AutomationExecution[] }> {
  const db = lafetchDb();
  const [r, e] = await Promise.all([
    db.from("lafetch_automation_rules").select("*").order("created_at"),
    db.from("lafetch_automation_executions").select("*").order("created_at", { ascending: false }).limit(200),
  ]);
  return { rules: (r.data ?? []) as AutomationRule[], executions: (e.data ?? []) as AutomationExecution[] };
}
