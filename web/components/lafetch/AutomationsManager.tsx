"use client";

import { cn } from "@/web/lib/cn";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AutomationExecution, AutomationRule, RuleCondition, TriggerType } from "@/core/lafetch/types";
import { TEMPLATE_VARIABLES } from "@/core/lafetch/rules";
import { fmtAgo } from "./format";
import { btn, field } from "./ui";

const TRIGGERS: { id: TriggerType; label: string; help: string }[] = [
  { id: "link_removed", label: "Creator removes link", help: "A previously verified Relay link is gone (after confirmation checks)." },
  { id: "link_restored", label: "Creator restores link", help: "A removed Relay link is back in the bio." },
  { id: "link_detected", label: "Link detected for the first time", help: "A creator adds their Relay link for the first time." },
  { id: "no_link", label: "Creator has no link", help: "Creator is NOT ADDED / REMOVED. Checked once a day at the chosen time; never re-sent every cycle." },
  { id: "status_changed", label: "Creator status changes", help: "Any status transition." },
  { id: "check_failed", label: "Monitoring fails", help: "A profile check starts failing or the profile becomes unavailable." },
  { id: "initial_check_complete", label: "New creators checked", help: "After you add creators (single or bulk) and their first check finishes." },
  { id: "schedule_daily", label: "Scheduled daily", help: "Once a day at the chosen time." },
  { id: "schedule_weekly", label: "Scheduled weekly", help: "Once a week on the chosen day and time." },
];
const TRIGGER_LABEL = Object.fromEntries(TRIGGERS.map((t) => [t.id, t.label])) as Record<TriggerType, string>;

const FIELDS: { id: RuleCondition["field"]; label: string; kind: "status" | "number" | "text" | "bool" }[] = [
  { id: "status", label: "Creator status", kind: "status" },
  { id: "days_without_link", label: "Days without a link", kind: "number" },
  { id: "days_since_removal", label: "Days since removal", kind: "number" },
  { id: "instagram_username", label: "Instagram username", kind: "text" },
  { id: "lafetch_username", label: "LaFetch username", kind: "text" },
  { id: "is_new_removal", label: "Is a new removal event", kind: "bool" },
  { id: "is_new_restoration", label: "Is a new restoration event", kind: "bool" },
];
const OPS_FOR: Record<string, { id: RuleCondition["op"]; label: string }[]> = {
  status: [{ id: "eq", label: "is" }, { id: "neq", label: "is not" }],
  number: [{ id: "gte", label: "≥" }, { id: "lte", label: "≤" }, { id: "eq", label: "=" }],
  text: [{ id: "eq", label: "is" }, { id: "contains", label: "contains" }, { id: "in", label: "is one of (comma list)" }],
  bool: [{ id: "eq", label: "is" }],
};
const STATUSES = ["ACTIVE", "REMOVED", "NOT_ADDED", "CHECK_FAILED", "PROFILE_UNAVAILABLE"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Draft = Omit<AutomationRule, "id" | "created_at" | "updated_at" | "last_run_at" | "system_key"> & { id?: string; recipientsText: string };

function blankDraft(): Draft {
  return {
    name: "",
    description: "",
    enabled: true,
    trigger_type: "link_removed",
    conditions: [],
    actions: [{ type: "send_email" }],
    recipients: [],
    recipientsText: "",
    schedule: { time: "09:00", weekday: 1 },
    options: { repeat_every_days: 7, delivery: "digest" },
    template_subject: "LaFetch – {{instagram_username}} {{status}}",
    template_body: "Creator: {{creator_name}}\nInstagram: {{instagram_username}}\nStatus: {{status}}\nRelay: {{relay_url}}\nProfile: {{instagram_url}}\n\n{{creator_url}}",
  };
}

function toDraft(r: AutomationRule): Draft {
  return { ...r, recipientsText: (r.recipients ?? []).join(", ") };
}

export function AutomationsManager({ rules, executions, canEdit, defaultRecipients }: { rules: AutomationRule[]; executions: AutomationExecution[]; canEdit: boolean; defaultRecipients: string[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function api(path: string, method: string, body?: unknown) {
    const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return (await res.json().catch(() => ({ ok: false, error: "Bad response" }))) as { ok: boolean; error?: string; notification?: { status: string; error?: string; recipients?: string[] } };
  }

  async function toggle(r: AutomationRule) {
    await api(`/api/la-fetch/automations/${r.id}`, "PATCH", { enabled: !r.enabled });
    router.refresh();
  }
  async function remove(r: AutomationRule) {
    if (!confirm(`Delete automation "${r.name}"? Its execution history is kept.`)) return;
    await api(`/api/la-fetch/automations/${r.id}`, "DELETE");
    router.refresh();
  }
  async function test(r: AutomationRule) {
    setMsg((m) => ({ ...m, [r.id]: "Sending test…" }));
    const res = await api(`/api/la-fetch/automations/${r.id}/test`, "POST", {});
    setMsg((m) => ({ ...m, [r.id]: res.ok ? `Test sent to ${res.notification?.recipients?.join(", ")}` : `Test failed: ${res.error ?? res.notification?.error ?? "unknown"}` }));
    router.refresh();
  }
  async function save() {
    if (!editing) return;
    setBusy(true);
    const recipients = editing.recipientsText.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
    const payload = {
      name: editing.name,
      description: editing.description || null,
      enabled: editing.enabled,
      trigger_type: editing.trigger_type,
      conditions: editing.conditions,
      actions: editing.actions,
      recipients,
      schedule: editing.schedule,
      options: editing.options,
      template_subject: editing.template_subject,
      template_body: editing.template_body,
    };
    const res = editing.id ? await api(`/api/la-fetch/automations/${editing.id}`, "PATCH", payload) : await api("/api/la-fetch/automations", "POST", payload);
    setBusy(false);
    if (!res.ok) {
      setMsg((m) => ({ ...m, editor: res.error ?? "Save failed" }));
      return;
    }
    setEditing(null);
    setMsg({});
    router.refresh();
  }

  const scheduled = editing && ["schedule_daily", "schedule_weekly", "no_link"].includes(editing.trigger_type);

  return (
    <div className="space-y-6">
      {canEdit && !editing && (
        <button type="button" className={btn.primary} onClick={() => setEditing(blankDraft())}>+ New automation</button>
      )}

      {editing && (
        <div className="rounded-xl border border-primary/40 bg-card p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">{editing.id ? "Edit automation" : "New automation"}</h2>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editing.enabled} onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })} /> Enabled</label>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="text-xs font-medium" htmlFor="ar-name">Automation name</label><input id="ar-name" className={field} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. VIP creator removed link" /></div>
            <div><label className="text-xs font-medium" htmlFor="ar-desc">Description</label><input id="ar-desc" className={field} value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></div>
          </div>

          {/* WHEN */}
          <fieldset className="rounded-lg border border-border p-4 space-y-3">
            <legend className="px-1 text-xs font-bold uppercase tracking-wider text-primary">When</legend>
            <select className={field} value={editing.trigger_type} onChange={(e) => setEditing({ ...editing, trigger_type: e.target.value as TriggerType })} aria-label="Trigger">
              {TRIGGERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">{TRIGGERS.find((t) => t.id === editing.trigger_type)?.help}</p>
            {scheduled && (
              <div className="flex flex-wrap gap-3 items-end">
                {editing.trigger_type === "schedule_weekly" && (
                  <div><label className="text-xs font-medium" htmlFor="ar-day">Day</label>
                    <select id="ar-day" className={field} value={editing.schedule.weekday ?? 1} onChange={(e) => setEditing({ ...editing, schedule: { ...editing.schedule, weekday: Number(e.target.value) } })}>
                      {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                    </select></div>
                )}
                <div><label className="text-xs font-medium" htmlFor="ar-time">Time</label><input id="ar-time" type="time" className={field} value={editing.schedule.time ?? "09:00"} onChange={(e) => setEditing({ ...editing, schedule: { ...editing.schedule, time: e.target.value } })} /></div>
                {editing.trigger_type === "no_link" && (
                  <>
                    <div><label className="text-xs font-medium" htmlFor="ar-repeat">Remind again every (days)</label><input id="ar-repeat" type="number" min={1} className={cn(field, "w-32")} value={editing.options.repeat_every_days ?? ""} placeholder="once" onChange={(e) => setEditing({ ...editing, options: { ...editing.options, repeat_every_days: e.target.value ? Number(e.target.value) : null } })} /></div>
                    <div><label className="text-xs font-medium" htmlFor="ar-delivery">Delivery</label>
                      <select id="ar-delivery" className={field} value={editing.options.delivery ?? "digest"} onChange={(e) => setEditing({ ...editing, options: { ...editing.options, delivery: e.target.value as "digest" | "per_creator" } })}>
                        <option value="digest">One summary email</option><option value="per_creator">One email per creator</option>
                      </select></div>
                  </>
                )}
              </div>
            )}
          </fieldset>

          {/* CONDITIONS */}
          <fieldset className="rounded-lg border border-border p-4 space-y-3">
            <legend className="px-1 text-xs font-bold uppercase tracking-wider text-primary">Conditions (all must match)</legend>
            {editing.conditions.length === 0 && <p className="text-xs text-muted-foreground">No conditions — runs for every matching trigger.</p>}
            {editing.conditions.map((c, i) => {
              const f = FIELDS.find((x) => x.id === c.field)!;
              const set = (patch: Partial<RuleCondition>) => setEditing({ ...editing, conditions: editing.conditions.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              return (
                <div key={i} className="flex flex-wrap gap-2 items-center">
                  <select className={cn(field, "w-auto")} value={c.field} aria-label="Field" onChange={(e) => {
                    const nf = FIELDS.find((x) => x.id === e.target.value)!;
                    set({ field: nf.id, op: OPS_FOR[nf.kind]![0]!.id, value: nf.kind === "number" ? 3 : nf.kind === "bool" ? true : nf.kind === "status" ? "NOT_ADDED" : "" });
                  }}>{FIELDS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
                  <select className={cn(field, "w-auto")} value={c.op} aria-label="Operator" onChange={(e) => set({ op: e.target.value as RuleCondition["op"] })}>
                    {OPS_FOR[f.kind]!.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                  {f.kind === "status" ? (
                    <select className={cn(field, "w-auto")} value={String(c.value)} aria-label="Value" onChange={(e) => set({ value: e.target.value })}>{STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select>
                  ) : f.kind === "bool" ? (
                    <select className={cn(field, "w-auto")} value={String(c.value)} aria-label="Value" onChange={(e) => set({ value: e.target.value === "true" })}><option value="true">yes</option><option value="false">no</option></select>
                  ) : f.kind === "number" ? (
                    <span className="inline-flex gap-1 items-center">
                      <input type="number" min={0} className={cn(field, "w-24")} value={Number(c.value)} aria-label="Value" onChange={(e) => set({ value: Number(e.target.value) })} />
                      {[3, 7, 15].map((d) => <button type="button" key={d} className={btn.ghost + " text-xs"} onClick={() => set({ value: d })}>{d}d</button>)}
                    </span>
                  ) : (
                    <input className={cn(field, "w-56")} value={String(c.value)} aria-label="Value" onChange={(e) => set({ value: e.target.value })} />
                  )}
                  <button type="button" className={btn.ghost} aria-label="Remove condition" onClick={() => setEditing({ ...editing, conditions: editing.conditions.filter((_, j) => j !== i) })}>✕</button>
                </div>
              );
            })}
            <button type="button" className={btn.outline} onClick={() => setEditing({ ...editing, conditions: [...editing.conditions, { field: "status", op: "eq", value: "NOT_ADDED" }] })}>+ Add condition</button>
          </fieldset>

          {/* THEN */}
          <fieldset className="rounded-lg border border-border p-4 space-y-3">
            <legend className="px-1 text-xs font-bold uppercase tracking-wider text-primary">Then</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {([
                ["send_email", "Send email"],
                ["daily_summary", "Send daily summary"],
                ["weekly_summary", "Send weekly summary"],
                ["log_event", "Log an event"],
              ] as const).map(([id, label]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="checkbox" checked={editing.actions.some((a) => a.type === id)} onChange={(e) => {
                    const next = e.target.checked ? [...editing.actions, { type: id }] : editing.actions.filter((a) => a.type !== id);
                    setEditing({ ...editing, actions: next.length ? next : [{ type: "log_event" }] });
                  }} /> {label}
                </label>
              ))}
            </div>
            <div><label className="text-xs font-medium" htmlFor="ar-to">Recipient email addresses</label>
              <input id="ar-to" className={field} value={editing.recipientsText} onChange={(e) => setEditing({ ...editing, recipientsText: e.target.value })} placeholder={defaultRecipients.length ? `Default: ${defaultRecipients.join(", ")}` : "you@company.com, team@company.com"} />
              <p className="text-xs text-muted-foreground mt-1">Leave empty to use the default recipients from Settings.</p>
            </div>
            <div><label className="text-xs font-medium" htmlFor="ar-subj">Email subject</label><input id="ar-subj" className={field} value={editing.template_subject} onChange={(e) => setEditing({ ...editing, template_subject: e.target.value })} /></div>
            <div><label className="text-xs font-medium" htmlFor="ar-body">Email body</label><textarea id="ar-body" className={cn(field, "h-44 py-2 font-mono text-xs")} value={editing.template_body} onChange={(e) => setEditing({ ...editing, template_body: e.target.value })} /></div>
            <p className="text-xs text-muted-foreground">Variables: {[...TEMPLATE_VARIABLES, "count"].map((v) => <code key={v} className="mr-1.5">{`{{${v}}}`}</code>)}</p>
          </fieldset>

          {msg.editor && <p className="text-sm text-red-600" role="alert">{msg.editor}</p>}
          <div className="flex gap-2">
            <button type="button" className={btn.primary} disabled={busy || !editing.name.trim()} onClick={save}>{busy ? "Saving…" : "Save automation"}</button>
            <button type="button" className={btn.outline} onClick={() => { setEditing(null); setMsg({}); }}>Cancel</button>
          </div>
        </div>
      )}

      <div className="grid gap-3">
        {rules.map((r) => (
          <div key={r.id} className={"rounded-xl border bg-card p-4 " + (r.enabled ? "border-border" : "border-border opacity-70")}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold">{r.name}</h3>
                  <span className={"text-[11px] rounded-full px-2 py-0.5 border " + (r.enabled ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-border text-muted-foreground")}>{r.enabled ? "On" : "Off"}</span>
                </div>
                {r.description && <p className="text-sm text-muted-foreground mt-0.5">{r.description}</p>}
                <p className="text-xs text-muted-foreground mt-2">
                  <strong>When</strong> {TRIGGER_LABEL[r.trigger_type]}
                  {r.trigger_type === "schedule_weekly" && ` · ${WEEKDAYS[r.schedule?.weekday ?? 1]}`}
                  {["schedule_daily", "schedule_weekly", "no_link"].includes(r.trigger_type) && ` at ${r.schedule?.time ?? (r.trigger_type === "no_link" ? "10:00" : "09:00")}`}
                  {r.conditions?.length ? <> · <strong>if</strong> {r.conditions.map((c) => `${c.field.replace(/_/g, " ")} ${c.op} ${String(c.value)}`).join(" and ")}</> : null}
                  {" · "}<strong>then</strong> {r.actions.map((a) => a.type.replace("_", " ")).join(", ")}
                  {" → "}{r.recipients?.length ? r.recipients.join(", ") : defaultRecipients.length ? `default (${defaultRecipients.join(", ")})` : <span className="text-amber-600">no recipients set</span>}
                </p>
                <p className="text-xs text-muted-foreground mt-1">Last run: {fmtAgo(r.last_run_at)}</p>
                {msg[r.id] && <p className="text-xs mt-1" role="status">{msg[r.id]}</p>}
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={btn.ghost} onClick={() => toggle(r)}>{r.enabled ? "Disable" : "Enable"}</button>
                  <button type="button" className={btn.ghost} onClick={() => test(r)}>Test</button>
                  <button type="button" className={btn.ghost} onClick={() => setEditing(toDraft(r))}>Edit</button>
                  <button type="button" className={btn.danger} onClick={() => remove(r)}>Delete</button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <section className="rounded-xl border border-border bg-card">
        <h2 className="text-sm font-semibold px-5 py-3 border-b border-border">Execution history</h2>
        {executions.length === 0 ? <p className="text-sm text-muted-foreground p-6 text-center">No executions yet.</p> : (
          <div className="overflow-x-auto max-h-[480px]">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted-foreground text-left sticky top-0 bg-card"><tr><th className="p-3">When</th><th>Automation</th><th>Trigger</th><th>Result</th><th className="hidden md:table-cell">Detail</th></tr></thead>
              <tbody>{executions.map((e) => (
                <tr key={e.id} className="border-t border-border">
                  <td className="p-3 whitespace-nowrap text-muted-foreground">{fmtAgo(e.created_at)}</td>
                  <td>{e.rule_name}</td>
                  <td className="text-muted-foreground">{TRIGGER_LABEL[e.trigger_type] ?? e.trigger_type}</td>
                  <td className={e.status === "sent" ? "text-emerald-600" : e.status === "failed" ? "text-red-600" : e.status === "skipped" ? "text-amber-600" : "text-muted-foreground"}>{e.status}</td>
                  <td className="hidden md:table-cell text-xs text-muted-foreground truncate max-w-[320px]" title={e.detail ?? ""}>{e.detail}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
