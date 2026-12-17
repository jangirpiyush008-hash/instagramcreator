// Storage interface for the monitoring engine. Production uses
// SupabaseLafetchStore (supabase-store.ts); tests use MemoryLafetchStore.

import type {
  AutomationExecution,
  AutomationRule,
  MonitoredCreator,
  MonitoringLog,
  MonitoringRun,
  MonitoringSettings,
  NotificationLog,
  StatusEvent,
} from "./types";
import { DEFAULT_SETTINGS } from "./types";
import type { PendingEvent } from "./state-machine";
import type { RuleSeed } from "./rules";

export interface NewCreator {
  instagram_username: string;
  profile_url: string;
  display_name?: string | null;
  notes?: string | null;
  import_batch_id?: string | null;
}

export interface ImportBatch {
  id: string;
  total: number;
  created_at: string;
  notified_at: string | null;
}

export type StoredSettings = MonitoringSettings & { rules_seeded: boolean };

export interface LafetchStore {
  getSettings(): Promise<StoredSettings>;
  updateSettings(patch: Partial<StoredSettings>): Promise<void>;
  tryAcquireLock(owner: string, untilIso: string, nowIso: string): Promise<boolean>;
  releaseLock(owner: string): Promise<void>;

  listCreators(): Promise<MonitoredCreator[]>;
  getCreator(id: string): Promise<MonitoredCreator | null>;
  listDueCreators(nowIso: string, limit: number): Promise<MonitoredCreator[]>;
  existingUsernames(usernames: string[]): Promise<string[]>;
  insertCreators(rows: NewCreator[], nowIso: string): Promise<MonitoredCreator[]>;
  updateCreator(id: string, patch: Partial<MonitoredCreator>): Promise<void>;

  createImportBatch(total: number, nowIso: string): Promise<ImportBatch>;
  listUnnotifiedBatches(): Promise<ImportBatch[]>;
  listCreatorsInBatch(batchId: string): Promise<MonitoredCreator[]>;
  markBatchNotified(batchId: string, nowIso: string): Promise<void>;

  insertLog(log: MonitoringLog): Promise<void>;
  insertEvent(creatorId: string, e: PendingEvent, occurredAt: string): Promise<StatusEvent>;
  listEventsSince(sinceIso: string): Promise<StatusEvent[]>;

  listRules(): Promise<AutomationRule[]>;
  insertRule(seed: RuleSeed & { enabled: boolean; recipients: string[] }, nowIso: string): Promise<AutomationRule>;
  updateRule(id: string, patch: Partial<AutomationRule>): Promise<void>;

  /** Insert an execution; returns null if dedup_key already exists. */
  claimExecution(e: Omit<AutomationExecution, "id" | "created_at">, nowIso: string): Promise<AutomationExecution | null>;
  updateExecution(id: string, patch: Partial<AutomationExecution>): Promise<void>;
  hasExecution(dedupKey: string): Promise<boolean>;

  insertNotification(n: Omit<NotificationLog, "id" | "created_at">, nowIso: string): Promise<NotificationLog>;
  updateNotification(id: string, patch: Partial<NotificationLog>): Promise<void>;
  listRetryableNotifications(nowIso: string, limit: number): Promise<NotificationLog[]>;

  insertRun(run: Omit<MonitoringRun, "id">): Promise<MonitoringRun>;
  updateRun(id: string, patch: Partial<MonitoringRun>): Promise<void>;
}

// ── In-memory implementation (tests / local simulation) ─────────────

let seq = 0;
const uid = (p: string) => `${p}_${(++seq).toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export class MemoryLafetchStore implements LafetchStore {
  settings: StoredSettings = { ...DEFAULT_SETTINGS, rules_seeded: false };
  creators = new Map<string, MonitoredCreator>();
  logs: MonitoringLog[] = [];
  events: StatusEvent[] = [];
  rules: AutomationRule[] = [];
  executions: AutomationExecution[] = [];
  notifications: NotificationLog[] = [];
  runs: MonitoringRun[] = [];
  batches: ImportBatch[] = [];

  async getSettings() {
    return { ...this.settings };
  }
  async updateSettings(patch: Partial<StoredSettings>) {
    this.settings = { ...this.settings, ...patch };
  }
  async tryAcquireLock(owner: string, untilIso: string, nowIso: string) {
    if (this.settings.lock_until && this.settings.lock_until > nowIso && this.settings.lock_owner !== owner) return false;
    this.settings.lock_until = untilIso;
    this.settings.lock_owner = owner;
    return true;
  }
  async releaseLock(owner: string) {
    if (this.settings.lock_owner === owner) {
      this.settings.lock_until = null;
      this.settings.lock_owner = null;
    }
  }
  async listCreators() {
    return [...this.creators.values()].filter((c) => !c.archived_at);
  }
  async getCreator(id: string) {
    return this.creators.get(id) ?? null;
  }
  async listDueCreators(nowIso: string, limit: number) {
    return [...this.creators.values()]
      .filter((c) => !c.archived_at && (!c.next_check_at || c.next_check_at <= nowIso))
      .sort((a, b) => (a.next_check_at ?? "").localeCompare(b.next_check_at ?? ""))
      .slice(0, limit);
  }
  async existingUsernames(usernames: string[]) {
    const all = new Set([...this.creators.values()].map((c) => c.instagram_username));
    return usernames.filter((u) => all.has(u));
  }
  async insertCreators(rows: NewCreator[], nowIso: string) {
    const out: MonitoredCreator[] = [];
    for (const r of rows) {
      if ([...this.creators.values()].some((c) => c.instagram_username === r.instagram_username)) continue;
      const c: MonitoredCreator = {
        id: uid("cr"),
        instagram_username: r.instagram_username,
        profile_url: r.profile_url,
        display_name: r.display_name ?? null,
        notes: r.notes ?? null,
        status: "PENDING",
        link_state: "never",
        lafetch_username: null,
        relay_url: null,
        previous_lafetch_username: null,
        previous_relay_url: null,
        first_detected_at: null,
        last_confirmed_at: null,
        last_checked_at: null,
        last_success_at: null,
        removed_at: null,
        restored_at: null,
        not_added_since: nowIso,
        pending_removal_count: 0,
        consecutive_failures: 0,
        last_error: null,
        next_check_at: nowIso,
        import_batch_id: r.import_batch_id ?? null,
        archived_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      this.creators.set(c.id, c);
      out.push(c);
    }
    return out;
  }
  async updateCreator(id: string, patch: Partial<MonitoredCreator>) {
    const c = this.creators.get(id);
    if (c) this.creators.set(id, { ...c, ...patch });
  }
  async createImportBatch(total: number, nowIso: string) {
    const b = { id: uid("batch"), total, created_at: nowIso, notified_at: null };
    this.batches.push(b);
    return b;
  }
  async listUnnotifiedBatches() {
    return this.batches.filter((b) => !b.notified_at);
  }
  async listCreatorsInBatch(batchId: string) {
    return [...this.creators.values()].filter((c) => c.import_batch_id === batchId && !c.archived_at);
  }
  async markBatchNotified(batchId: string, nowIso: string) {
    const b = this.batches.find((x) => x.id === batchId);
    if (b) b.notified_at = nowIso;
  }
  async insertLog(log: MonitoringLog) {
    this.logs.push(log);
  }
  async insertEvent(creatorId: string, e: PendingEvent, occurredAt: string) {
    const ev: StatusEvent = { id: uid("ev"), creator_id: creatorId, occurred_at: occurredAt, ...e };
    this.events.push(ev);
    return ev;
  }
  async listEventsSince(sinceIso: string) {
    return this.events.filter((e) => e.occurred_at >= sinceIso);
  }
  async listRules() {
    return [...this.rules];
  }
  async insertRule(seed: RuleSeed & { enabled: boolean; recipients: string[] }, nowIso: string) {
    const r: AutomationRule = { id: uid("rule"), last_run_at: null, created_at: nowIso, updated_at: nowIso, ...seed };
    this.rules.push(r);
    return r;
  }
  async updateRule(id: string, patch: Partial<AutomationRule>) {
    this.rules = this.rules.map((r) => (r.id === id ? { ...r, ...patch } : r));
  }
  async claimExecution(e: Omit<AutomationExecution, "id" | "created_at">, nowIso: string) {
    if (this.executions.some((x) => x.dedup_key === e.dedup_key)) return null;
    const ex: AutomationExecution = { id: uid("ex"), created_at: nowIso, ...e };
    this.executions.push(ex);
    return ex;
  }
  async updateExecution(id: string, patch: Partial<AutomationExecution>) {
    this.executions = this.executions.map((x) => (x.id === id ? { ...x, ...patch } : x));
  }
  async hasExecution(dedupKey: string) {
    return this.executions.some((x) => x.dedup_key === dedupKey);
  }
  async insertNotification(n: Omit<NotificationLog, "id" | "created_at">, nowIso: string) {
    const row: NotificationLog = { id: uid("n"), created_at: nowIso, ...n };
    this.notifications.push(row);
    return row;
  }
  async updateNotification(id: string, patch: Partial<NotificationLog>) {
    this.notifications = this.notifications.map((x) => (x.id === id ? { ...x, ...patch } : x));
  }
  async listRetryableNotifications(nowIso: string, limit: number) {
    return this.notifications.filter((n) => n.status === "failed" && n.next_retry_at && n.next_retry_at <= nowIso).slice(0, limit);
  }
  async insertRun(run: Omit<MonitoringRun, "id">) {
    const r = { id: uid("run"), ...run };
    this.runs.push(r);
    return r;
  }
  async updateRun(id: string, patch: Partial<MonitoringRun>) {
    this.runs = this.runs.map((r) => (r.id === id ? { ...r, ...patch } : r));
  }
}
