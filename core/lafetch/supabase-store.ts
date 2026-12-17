// Supabase (service-role) implementation of LafetchStore. Server only.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PendingEvent } from "./state-machine";
import type { ImportBatch, LafetchStore, NewCreator, StoredSettings } from "./store";
import type { RuleSeed } from "./rules";
import type {
  AutomationExecution,
  AutomationRule,
  MonitoredCreator,
  MonitoringLog,
  MonitoringRun,
  NotificationLog,
  StatusEvent,
} from "./types";
import { DEFAULT_SETTINGS } from "./types";

function must<T>(res: { data: T | null; error: { message: string; code?: string } | null }, what: string): T {
  if (res.error) throw new Error(`lafetch ${what}: ${res.error.message}`);
  return res.data as T;
}

const PAGE = 1000;

export class SupabaseLafetchStore implements LafetchStore {
  constructor(private readonly db: SupabaseClient) {}

  async getSettings(): Promise<StoredSettings> {
    const res = await this.db.from("lafetch_monitoring_settings").select("*").eq("id", 1).maybeSingle();
    const row = must(res, "getSettings") as (StoredSettings & { id: number }) | null;
    if (!row) {
      await this.db.from("lafetch_monitoring_settings").upsert({ id: 1 });
      return { ...DEFAULT_SETTINGS, rules_seeded: false };
    }
    return row;
  }

  async updateSettings(patch: Partial<StoredSettings>) {
    must(await this.db.from("lafetch_monitoring_settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1), "updateSettings");
  }

  async tryAcquireLock(owner: string, untilIso: string, nowIso: string) {
    const res = await this.db.rpc("lafetch_try_lock", { p_owner: owner, p_until: untilIso, p_now: nowIso });
    return must(res, "tryAcquireLock") === true;
  }

  async releaseLock(owner: string) {
    await this.db.from("lafetch_monitoring_settings").update({ lock_until: null, lock_owner: null }).eq("id", 1).eq("lock_owner", owner);
  }

  async listCreators(): Promise<MonitoredCreator[]> {
    const out: MonitoredCreator[] = [];
    for (let from = 0; ; from += PAGE) {
      const rows = must(
        await this.db.from("lafetch_monitored_creators").select("*").is("archived_at", null).order("created_at", { ascending: false }).range(from, from + PAGE - 1),
        "listCreators",
      ) as MonitoredCreator[];
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
    return out;
  }

  async getCreator(id: string) {
    return must(await this.db.from("lafetch_monitored_creators").select("*").eq("id", id).maybeSingle(), "getCreator") as MonitoredCreator | null;
  }

  async listDueCreators(nowIso: string, limit: number) {
    return must(
      await this.db
        .from("lafetch_monitored_creators")
        .select("*")
        .is("archived_at", null)
        .or(`next_check_at.is.null,next_check_at.lte.${nowIso}`)
        .order("next_check_at", { ascending: true, nullsFirst: true })
        .limit(limit),
      "listDueCreators",
    ) as MonitoredCreator[];
  }

  async existingUsernames(usernames: string[]) {
    if (usernames.length === 0) return [];
    const out: string[] = [];
    for (let i = 0; i < usernames.length; i += 200) {
      const rows = must(await this.db.from("lafetch_monitored_creators").select("instagram_username").in("instagram_username", usernames.slice(i, i + 200)), "existingUsernames") as { instagram_username: string }[];
      out.push(...rows.map((r) => r.instagram_username));
    }
    return out;
  }

  async insertCreators(rows: NewCreator[], nowIso: string) {
    if (rows.length === 0) return [];
    const out: MonitoredCreator[] = [];
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200).map((r) => ({ ...r, not_added_since: nowIso, next_check_at: nowIso, created_at: nowIso, updated_at: nowIso }));
      const res = await this.db.from("lafetch_monitored_creators").upsert(chunk, { onConflict: "instagram_username", ignoreDuplicates: true }).select("*");
      out.push(...(must(res, "insertCreators") as MonitoredCreator[]));
    }
    return out;
  }

  async updateCreator(id: string, patch: Partial<MonitoredCreator>) {
    must(await this.db.from("lafetch_monitored_creators").update(patch).eq("id", id), "updateCreator");
  }

  async createImportBatch(total: number, nowIso: string) {
    return must(await this.db.from("lafetch_import_batches").insert({ total, created_at: nowIso }).select("*").single(), "createImportBatch") as ImportBatch;
  }

  async listUnnotifiedBatches() {
    return must(await this.db.from("lafetch_import_batches").select("*").is("notified_at", null).order("created_at").limit(50), "listUnnotifiedBatches") as ImportBatch[];
  }

  async listCreatorsInBatch(batchId: string) {
    return must(await this.db.from("lafetch_monitored_creators").select("*").eq("import_batch_id", batchId).is("archived_at", null), "listCreatorsInBatch") as MonitoredCreator[];
  }

  async markBatchNotified(batchId: string, nowIso: string) {
    must(await this.db.from("lafetch_import_batches").update({ notified_at: nowIso }).eq("id", batchId), "markBatchNotified");
  }

  async insertLog(log: MonitoringLog) {
    const { id: _ignored, ...row } = log;
    must(await this.db.from("lafetch_monitoring_logs").insert(row), "insertLog");
  }

  async insertEvent(creatorId: string, e: PendingEvent, occurredAt: string) {
    return must(await this.db.from("lafetch_status_events").insert({ creator_id: creatorId, occurred_at: occurredAt, ...e }).select("*").single(), "insertEvent") as StatusEvent;
  }

  async listEventsSince(sinceIso: string) {
    return must(await this.db.from("lafetch_status_events").select("*").gte("occurred_at", sinceIso).order("occurred_at").limit(5000), "listEventsSince") as StatusEvent[];
  }

  async listRules() {
    return must(await this.db.from("lafetch_automation_rules").select("*").order("created_at"), "listRules") as AutomationRule[];
  }

  async insertRule(seed: RuleSeed & { enabled: boolean; recipients: string[] }, nowIso: string) {
    const res = await this.db.from("lafetch_automation_rules").upsert({ ...seed, created_at: nowIso, updated_at: nowIso }, { onConflict: "system_key", ignoreDuplicates: true }).select("*");
    const rows = must(res, "insertRule") as AutomationRule[];
    return rows[0]!;
  }

  async updateRule(id: string, patch: Partial<AutomationRule>) {
    must(await this.db.from("lafetch_automation_rules").update(patch).eq("id", id), "updateRule");
  }

  async claimExecution(e: Omit<AutomationExecution, "id" | "created_at">, nowIso: string) {
    const res = await this.db.from("lafetch_automation_executions").insert({ ...e, created_at: nowIso }).select("*").single();
    if (res.error) {
      if (res.error.code === "23505") return null; // unique dedup_key → already handled
      throw new Error(`lafetch claimExecution: ${res.error.message}`);
    }
    return res.data as AutomationExecution;
  }

  async updateExecution(id: string, patch: Partial<AutomationExecution>) {
    must(await this.db.from("lafetch_automation_executions").update(patch).eq("id", id), "updateExecution");
  }

  async hasExecution(dedupKey: string) {
    const rows = must(await this.db.from("lafetch_automation_executions").select("id").eq("dedup_key", dedupKey).limit(1), "hasExecution") as { id: string }[];
    return rows.length > 0;
  }

  async insertNotification(n: Omit<NotificationLog, "id" | "created_at">, nowIso: string) {
    return must(await this.db.from("lafetch_notification_logs").insert({ ...n, created_at: nowIso }).select("*").single(), "insertNotification") as NotificationLog;
  }

  async updateNotification(id: string, patch: Partial<NotificationLog>) {
    must(await this.db.from("lafetch_notification_logs").update(patch).eq("id", id), "updateNotification");
  }

  async listRetryableNotifications(nowIso: string, limit: number) {
    return must(
      await this.db.from("lafetch_notification_logs").select("*").eq("status", "failed").not("next_retry_at", "is", null).lte("next_retry_at", nowIso).order("next_retry_at").limit(limit),
      "listRetryableNotifications",
    ) as NotificationLog[];
  }

  async insertRun(run: Omit<MonitoringRun, "id">) {
    return must(await this.db.from("lafetch_monitoring_runs").insert(run).select("*").single(), "insertRun") as MonitoringRun;
  }

  async updateRun(id: string, patch: Partial<MonitoringRun>) {
    must(await this.db.from("lafetch_monitoring_runs").update(patch).eq("id", id), "updateRun");
  }
}
