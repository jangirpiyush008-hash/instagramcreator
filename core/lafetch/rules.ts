// Automation rule evaluation + templating (pure).

import { daysBetween, formatDate } from "./time";
import type { AutomationRule, MonitoredCreator, RuleCondition, StatusEvent, TriggerType } from "./types";

export interface RuleContext {
  creator?: MonitoredCreator | null;
  event?: StatusEvent | null;
  now: Date;
}

function fieldValue(field: RuleCondition["field"], ctx: RuleContext): string | number | boolean | null {
  const c = ctx.creator;
  switch (field) {
    case "status":
      return c?.status ?? null;
    case "days_without_link":
      // Days since the creator was last ACTIVE, or since added if never.
      if (!c) return null;
      if (c.link_state === "active") return 0;
      return daysBetween(c.link_state === "removed" ? c.removed_at : c.not_added_since, ctx.now);
    case "days_since_removal":
      return c && c.link_state === "removed" ? daysBetween(c.removed_at, ctx.now) : null;
    case "instagram_username":
      return c?.instagram_username ?? null;
    case "lafetch_username":
      return c?.lafetch_username ?? c?.previous_lafetch_username ?? null;
    case "is_new_removal":
      return ctx.event?.event_type === "LINK_REMOVED";
    case "is_new_restoration":
      return ctx.event?.event_type === "LINK_RESTORED";
  }
}

export function conditionMatches(cond: RuleCondition, ctx: RuleContext): boolean {
  const actual = fieldValue(cond.field, ctx);
  const v = cond.value;
  switch (cond.op) {
    case "eq":
      if (typeof actual === "boolean") return actual === (v === true || v === "true");
      return String(actual ?? "").toLowerCase() === String(v).toLowerCase();
    case "neq":
      if (typeof actual === "boolean") return actual !== (v === true || v === "true");
      return String(actual ?? "").toLowerCase() !== String(v).toLowerCase();
    case "gte":
      return actual !== null && Number(actual) >= Number(v);
    case "lte":
      return actual !== null && Number(actual) <= Number(v);
    case "contains":
      return String(actual ?? "").toLowerCase().includes(String(v).toLowerCase());
    case "in": {
      const list = Array.isArray(v) ? v : String(v).split(",");
      return list.map((s) => s.trim().toLowerCase()).includes(String(actual ?? "").toLowerCase());
    }
  }
}

export function allConditionsMatch(rule: Pick<AutomationRule, "conditions">, ctx: RuleContext): boolean {
  return (rule.conditions ?? []).every((c) => conditionMatches(c, ctx));
}

/** Which event types fire which event-based triggers. */
export function triggersForEvent(e: Pick<StatusEvent, "event_type" | "from_status" | "to_status">): TriggerType[] {
  const out: TriggerType[] = [];
  if (e.event_type === "LINK_REMOVED") out.push("link_removed");
  if (e.event_type === "LINK_RESTORED") out.push("link_restored");
  if (e.event_type === "LINK_DETECTED") out.push("link_detected");
  if (e.event_type === "CHECK_FAILED" || e.event_type === "PROFILE_UNAVAILABLE") out.push("check_failed");
  if (e.from_status && e.to_status && e.from_status !== e.to_status) out.push("status_changed");
  return out;
}

// ── Templates ───────────────────────────────────────────────────────

export const TEMPLATE_VARIABLES = [
  "creator_name",
  "instagram_username",
  "instagram_url",
  "relay_username",
  "relay_url",
  "previous_relay_username",
  "previous_relay_url",
  "status",
  "first_detected",
  "last_confirmed_active",
  "removal_detected",
  "restored_at",
  "last_checked",
  "days_without_link",
  "creator_url",
  "dashboard_url",
  "summary",
  "creator_list",
  "date",
] as const;

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://decodecreator.com").replace(/\/$/, "");
}

export function templateVars(ctx: RuleContext, timeZone: string, extra: Record<string, string> = {}): Record<string, string> {
  const c = ctx.creator;
  const e = ctx.event;
  const vars: Record<string, string> = {
    dashboard_url: `${siteUrl()}/la-fetch`,
    date: formatDate(ctx.now.toISOString(), timeZone),
    summary: "",
    creator_list: "",
  };
  if (c) {
    Object.assign(vars, {
      creator_name: c.display_name || `@${c.instagram_username}`,
      instagram_username: `@${c.instagram_username}`,
      instagram_url: c.profile_url,
      relay_username: c.lafetch_username ?? e?.lafetch_username ?? "—",
      relay_url: c.relay_url ?? e?.relay_url ?? "—",
      previous_relay_username: e?.previous_lafetch_username ?? c.previous_lafetch_username ?? "—",
      previous_relay_url: e?.previous_relay_url ?? c.previous_relay_url ?? "—",
      status: c.status.replace("_", " "),
      first_detected: formatDate(c.first_detected_at, timeZone),
      last_confirmed_active: formatDate(e?.last_confirmed_at ?? c.last_confirmed_at, timeZone),
      removal_detected: formatDate(e?.event_type === "LINK_REMOVED" ? e.occurred_at : c.removed_at, timeZone),
      restored_at: formatDate(e?.event_type === "LINK_RESTORED" ? e.occurred_at : c.restored_at, timeZone),
      last_checked: formatDate(c.last_checked_at, timeZone),
      days_without_link: String(fieldValue("days_without_link", ctx) ?? 0),
      creator_url: `${siteUrl()}/la-fetch/creators/${c.id}`,
    });
  }
  return { ...vars, ...extra };
}

export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Plain-text body → simple branded HTML (links made clickable). */
export function textToHtml(text: string): string {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#c13584">$1</a>')
    .replace(/\n/g, "<br>");
  return `<!doctype html><html><body style="margin:0;background:#f6f6f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif"><div style="max-width:620px;margin:24px auto;background:#fff;border:1px solid #e5e5e5;border-radius:12px;overflow:hidden"><div style="padding:14px 20px;background:linear-gradient(90deg,#833ab4,#e1306c,#f77737);color:#fff;font-weight:600">LaFetch Creator Monitor</div><div style="padding:20px;font-size:14px;line-height:1.6;color:#171717">${body}</div><div style="padding:12px 20px;font-size:11px;color:#737373;border-top:1px solid #eee">Sent by DecodeCreator · LaFetch Creator Monitor</div></div></body></html>`;
}

// ── Default automations (seeded once) ───────────────────────────────

export interface RuleSeed {
  system_key: string;
  name: string;
  description: string;
  trigger_type: TriggerType;
  conditions: RuleCondition[];
  actions: { type: "send_email" | "daily_summary" | "weekly_summary" | "log_event" }[];
  schedule: { time?: string; weekday?: number };
  options: { repeat_every_days?: number | null; delivery?: "per_creator" | "digest" };
  template_subject: string;
  template_body: string;
}

export const DEFAULT_RULES: RuleSeed[] = [
  {
    system_key: "creator_removed",
    name: "Creator removes Relay link",
    description: "Email immediately when a previously verified Relay link disappears from a creator's bio.",
    trigger_type: "link_removed",
    conditions: [],
    actions: [{ type: "send_email" }, { type: "log_event" }],
    schedule: {},
    options: {},
    template_subject: "LaFetch Alert – {{instagram_username}} Removed Relay Link",
    template_body: [
      "Creator: {{creator_name}}",
      "Instagram: {{instagram_username}}",
      "Relay Username: {{previous_relay_username}}",
      "Relay URL: {{previous_relay_url}}",
      "Last Confirmed Active: {{last_confirmed_active}}",
      "Removal Detected: {{removal_detected}}",
      "Status: REMOVED",
      "Instagram Profile: {{instagram_url}}",
      "",
      "View creator history: {{creator_url}}",
    ].join("\n"),
  },
  {
    system_key: "creator_not_added",
    name: "Creator has not added Relay link",
    description: "Reminder when a creator still has no Relay link 3 days after being added. Sent once per creator, then every 7 days.",
    trigger_type: "no_link",
    conditions: [
      { field: "status", op: "eq", value: "NOT_ADDED" },
      { field: "days_without_link", op: "gte", value: 3 },
    ],
    actions: [{ type: "send_email" }],
    schedule: { time: "10:00" },
    options: { repeat_every_days: 7, delivery: "digest" },
    template_subject: "LaFetch Reminder – {{count}} creators have not added their Relay link",
    template_body: [
      "These creators still have no LaFetch Relay link in their Instagram bio:",
      "",
      "{{creator_list}}",
      "",
      "Open the dashboard: {{dashboard_url}}/not-added",
    ].join("\n"),
  },
  {
    system_key: "creator_restored",
    name: "Creator restores Relay link",
    description: "Notify when a creator puts a previously removed Relay link back.",
    trigger_type: "link_restored",
    conditions: [],
    actions: [{ type: "send_email" }, { type: "log_event" }],
    schedule: {},
    options: {},
    template_subject: "LaFetch – {{instagram_username}} restored their Relay link",
    template_body: [
      "Creator: {{creator_name}}",
      "Instagram: {{instagram_username}}",
      "Relay Username: {{relay_username}}",
      "Relay URL: {{relay_url}}",
      "Restored: {{restored_at}}",
      "Status: ACTIVE",
      "Instagram Profile: {{instagram_url}}",
      "",
      "View creator history: {{creator_url}}",
    ].join("\n"),
  },
  {
    system_key: "daily_summary",
    name: "Daily monitoring summary",
    description: "Every day at the configured time.",
    trigger_type: "schedule_daily",
    conditions: [],
    actions: [{ type: "daily_summary" }],
    schedule: { time: "09:00" },
    options: {},
    template_subject: "LaFetch Daily Summary – {{date}}",
    template_body: "{{summary}}\n\nDashboard: {{dashboard_url}}",
  },
  {
    system_key: "weekly_report",
    name: "Weekly report",
    description: "Every Monday at the configured time.",
    trigger_type: "schedule_weekly",
    conditions: [],
    actions: [{ type: "weekly_summary" }],
    schedule: { time: "09:00", weekday: 1 },
    options: {},
    template_subject: "LaFetch Weekly Report – {{date}}",
    template_body: "{{summary}}\n\nDashboard: {{dashboard_url}}",
  },
  {
    system_key: "initial_check",
    name: "New creators checked",
    description: "After you add creators (one or a bulk list), email which of them already have the Relay link and which don't.",
    trigger_type: "initial_check_complete",
    conditions: [],
    actions: [{ type: "send_email" }],
    schedule: {},
    options: {},
    template_subject: "LaFetch – {{count}} new creators checked",
    template_body: "{{summary}}\n\nDashboard: {{dashboard_url}}/creators",
  },
];
