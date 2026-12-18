// Shared types for the LaFetch Creator Monitor module.

export const CREATOR_STATUSES = ["ACTIVE", "REMOVED", "NOT_ADDED", "CHECK_FAILED", "PROFILE_UNAVAILABLE", "PENDING"] as const;
export type CreatorStatus = (typeof CREATOR_STATUSES)[number];

/** The underlying link state survives failed checks, so a failure can never look like a removal. */
export type LinkState = "never" | "active" | "removed";

export interface MonitoredCreator {
  id: string;
  instagram_username: string;
  profile_url: string;
  display_name: string | null;
  notes: string | null;
  status: CreatorStatus;
  link_state: LinkState;
  lafetch_username: string | null;
  relay_url: string | null;
  previous_lafetch_username: string | null;
  previous_relay_url: string | null;
  first_detected_at: string | null;
  last_confirmed_at: string | null;
  last_checked_at: string | null;
  last_success_at: string | null;
  removed_at: string | null;
  restored_at: string | null;
  not_added_since: string;
  pending_removal_count: number;
  consecutive_failures: number;
  last_error: string | null;
  next_check_at: string | null;
  import_batch_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export const EVENT_TYPES = [
  "CREATOR_ADDED",
  "LINK_DETECTED",
  "LINK_REMOVED",
  "LINK_RESTORED",
  "RELAY_CHANGED",
  "NOT_ADDED_CONFIRMED",
  "CHECK_FAILED",
  "PROFILE_UNAVAILABLE",
  "CHECK_RECOVERED",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface StatusEvent {
  id: string;
  creator_id: string;
  event_type: EventType;
  from_status: CreatorStatus | null;
  to_status: CreatorStatus | null;
  lafetch_username: string | null;
  relay_url: string | null;
  previous_lafetch_username: string | null;
  previous_relay_url: string | null;
  last_confirmed_at: string | null;
  occurred_at: string;
  details: Record<string, unknown>;
}

export type CheckOutcome = "found" | "not_found" | "failed" | "unavailable";

export interface MonitoringLog {
  id?: number;
  creator_id: string;
  run_id: string | null;
  checked_at: string;
  outcome: CheckOutcome;
  provider: string | null;
  lafetch_username: string | null;
  relay_url: string | null;
  bio_excerpt: string | null;
  links: string[];
  error: string | null;
  duration_ms: number | null;
}

export interface MonitoringSettings {
  check_frequency_hours: number;
  batch_size: number;
  concurrency: number;
  removal_confirmations: number;
  max_retries: number;
  timezone: string;
  default_recipients: string[];
  monitoring_enabled: boolean;
  lock_until: string | null;
  lock_owner: string | null;
  last_tick_at: string | null;
  /** Google Sheet the creator list is synced from (null = off). */
  sheet_url?: string | null;
  sheet_sync_enabled?: boolean;
  sheet_last_synced_at?: string | null;
  sheet_last_status?: string | null;
}

export const DEFAULT_SETTINGS: MonitoringSettings = {
  check_frequency_hours: 24,
  batch_size: 25,
  concurrency: 3,
  removal_confirmations: 2,
  max_retries: 3,
  timezone: "Asia/Kolkata",
  default_recipients: [],
  monitoring_enabled: true,
  lock_until: null,
  lock_owner: null,
  last_tick_at: null,
  sheet_url: null,
  sheet_sync_enabled: false,
  sheet_last_synced_at: null,
  sheet_last_status: null,
};

export const TRIGGER_TYPES = [
  "link_removed",
  "link_restored",
  "link_detected",
  "no_link",
  "status_changed",
  "check_failed",
  "initial_check_complete",
  "schedule_daily",
  "schedule_weekly",
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const CONDITION_FIELDS = [
  "status",
  "days_without_link",
  "days_since_removal",
  "instagram_username",
  "lafetch_username",
  "is_new_removal",
  "is_new_restoration",
] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export const CONDITION_OPS = ["eq", "neq", "gte", "lte", "contains", "in"] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

export interface RuleCondition {
  field: ConditionField;
  op: ConditionOp;
  value: string | number | boolean | string[];
}

export const ACTION_TYPES = ["send_email", "daily_summary", "weekly_summary", "log_event"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export interface RuleAction {
  type: ActionType;
}

export interface RuleSchedule {
  /** "HH:MM" 24h, in settings.timezone */
  time?: string;
  /** 0 = Sunday … 6 = Saturday (weekly triggers) */
  weekday?: number;
}

export interface RuleOptions {
  /**
   * For no_link rules: re-send to the same creator every N days (null =
   * only once per creator while they stay NOT ADDED).
   */
  repeat_every_days?: number | null;
  /** For no_link rules: "per_creator" email each, or one "digest". */
  delivery?: "per_creator" | "digest";
}

export interface AutomationRule {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  trigger_type: TriggerType;
  conditions: RuleCondition[];
  actions: RuleAction[];
  recipients: string[];
  schedule: RuleSchedule;
  options: RuleOptions;
  template_subject: string;
  template_body: string;
  system_key: string | null;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ExecutionStatus = "sent" | "skipped" | "failed" | "logged" | "test" | "pending";

export interface AutomationExecution {
  id: string;
  rule_id: string | null;
  rule_name: string;
  dedup_key: string;
  trigger_type: TriggerType;
  creator_id: string | null;
  event_id: string | null;
  status: ExecutionStatus;
  detail: string | null;
  created_at: string;
}

export type NotificationStatus = "queued" | "sent" | "failed";

export interface NotificationLog {
  id: string;
  execution_id: string | null;
  rule_id: string | null;
  creator_id: string | null;
  kind: string;
  recipients: string[];
  subject: string;
  body_text: string;
  body_html: string;
  status: NotificationStatus;
  provider_message_id: string | null;
  attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface MonitoringRun {
  id: string;
  trigger: "scheduled" | "manual";
  started_at: string;
  finished_at: string | null;
  checked: number;
  succeeded: number;
  failed: number;
  status: "running" | "completed" | "aborted";
  note: string | null;
}
