"use client";

import { cn } from "@/web/lib/cn";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MonitoringSettings, NotificationLog } from "@/core/lafetch/types";
import { fmtAgo } from "./format";
import { btn, field } from "./ui";

type S = Pick<MonitoringSettings, "check_frequency_hours" | "batch_size" | "concurrency" | "removal_confirmations" | "max_retries" | "timezone" | "default_recipients" | "monitoring_enabled">;

async function call(path: string, method: string, body?: unknown) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return (await res.json().catch(() => ({ ok: false, error: "Bad response" }))) as { ok: boolean; error?: string; status?: string };
}

export function EmailSettings({ initial, canEdit }: { initial: string[]; canEdit: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(initial.join(", "));
  const [msg, setMsg] = useState<string | null>(null);
  const list = () => text.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

  async function save() {
    const res = await call("/api/la-fetch/settings", "PATCH", { default_recipients: list() });
    setMsg(res.ok ? "Saved — all reminders will go to these addresses." : res.error ?? "Save failed");
    router.refresh();
  }
  async function test() {
    const to = list();
    if (to.length === 0) return setMsg("Add an email address first.");
    setMsg("Sending…");
    const res = await call("/api/la-fetch/notifications/test", "POST", { to });
    setMsg(res.ok ? `Test email sent to ${to.join(", ")}.` : `Test failed: ${res.error ?? "unknown"}`);
    router.refresh();
  }
  return (
    <div className="space-y-3">
      <label htmlFor="lf-recipients" className="text-sm font-medium">Send reminders to</label>
      <input id="lf-recipients" className={field} value={text} disabled={!canEdit} onChange={(e) => setText(e.target.value)} placeholder="you@company.com, teammate@company.com" />
      <p className="text-xs text-muted-foreground">One or more emails, separated by commas. Every automation emails these addresses unless it has its own recipients.</p>
      {canEdit && (
        <div className="flex flex-wrap gap-2 items-center">
          <button type="button" className={btn.primary} onClick={save}>Save recipients</button>
          <button type="button" className={btn.outline} onClick={test}>Send test email</button>
          {msg && <span className="text-sm" role="status">{msg}</span>}
        </div>
      )}
    </div>
  );
}

export function MonitoringSettingsForm({ initial, canEdit }: { initial: S; canEdit: boolean }) {
  const router = useRouter();
  const [s, setS] = useState<S>(initial);
  const [msg, setMsg] = useState<string | null>(null);
  async function save() {
    const { default_recipients: _r, ...rest } = s;
    const res = await call("/api/la-fetch/settings", "PATCH", rest);
    setMsg(res.ok ? "Saved" : res.error ?? "Save failed");
    router.refresh();
  }
  const num = (k: keyof S) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setS({ ...s, [k]: Number(e.target.value) });
  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" disabled={!canEdit} checked={s.monitoring_enabled} onChange={(e) => setS({ ...s, monitoring_enabled: e.target.checked })} /> Automatic monitoring enabled</label>
      <div className="grid sm:grid-cols-2 gap-4">
        <div><label className="text-xs font-medium" htmlFor="st-freq">Check every</label>
          <select id="st-freq" className={field} disabled={!canEdit} value={s.check_frequency_hours} onChange={num("check_frequency_hours")}>
            {[6, 12, 24, 48, 72, 168].map((h) => <option key={h} value={h}>{h < 24 ? `${h} hours` : h === 24 ? "24 hours (default)" : `${h / 24} days`}</option>)}
            {![6, 12, 24, 48, 72, 168].includes(s.check_frequency_hours) && <option value={s.check_frequency_hours}>{s.check_frequency_hours} hours</option>}
          </select></div>
        <div><label className="text-xs font-medium" htmlFor="st-tz">Time zone (for schedules & email dates)</label><input id="st-tz" className={field} disabled={!canEdit} value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} /></div>
        <div><label className="text-xs font-medium" htmlFor="st-batch">Creators per scheduler run</label><input id="st-batch" type="number" min={1} max={500} className={field} disabled={!canEdit} value={s.batch_size} onChange={num("batch_size")} /></div>
        <div><label className="text-xs font-medium" htmlFor="st-conc">Parallel checks (rate-limit safety)</label><input id="st-conc" type="number" min={1} max={10} className={field} disabled={!canEdit} value={s.concurrency} onChange={num("concurrency")} /></div>
        <div><label className="text-xs font-medium" htmlFor="st-conf">Successful checks without link before "Removed"</label><input id="st-conf" type="number" min={1} max={5} className={field} disabled={!canEdit} value={s.removal_confirmations} onChange={num("removal_confirmations")} />
          <p className="text-[11px] text-muted-foreground mt-1">2 = a removal is confirmed by a second check 1 hour later. Failed checks never count.</p></div>
        <div><label className="text-xs font-medium" htmlFor="st-retry">Fast retries for failed checks</label><input id="st-retry" type="number" min={0} max={10} className={field} disabled={!canEdit} value={s.max_retries} onChange={num("max_retries")} />
          <p className="text-[11px] text-muted-foreground mt-1">Retries after 15 min, 1 h, 4 h, then the normal schedule.</p></div>
      </div>
      {canEdit && <div className="flex gap-2 items-center"><button type="button" className={btn.primary} onClick={save}>Save settings</button>{msg && <span className="text-sm" role="status">{msg}</span>}</div>}
    </div>
  );
}

export function EmailLog({ rows, canEdit }: { rows: NotificationLog[]; canEdit: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Record<string, string>>({});
  async function retry(id: string) {
    setMsg((m) => ({ ...m, [id]: "Retrying…" }));
    const res = await call(`/api/la-fetch/notifications/${id}/retry`, "POST");
    setMsg((m) => ({ ...m, [id]: res.ok ? "Delivered" : res.error ?? "Failed again" }));
    router.refresh();
  }
  if (rows.length === 0) return <p className="text-sm text-muted-foreground py-6 text-center">No emails yet.</p>;
  return (
    <div className="overflow-x-auto max-h-[480px]">
      <table className="w-full text-sm">
        <thead className="text-xs uppercase tracking-wider text-muted-foreground text-left sticky top-0 bg-card"><tr><th className="py-2">When</th><th>Subject</th><th className="hidden md:table-cell">To</th><th>Status</th><th /></tr></thead>
        <tbody>{rows.map((n) => (
          <tr key={n.id} className="border-t border-border align-top">
            <td className="py-2 whitespace-nowrap text-muted-foreground pr-3">{fmtAgo(n.created_at)}</td>
            <td className="pr-3 max-w-[320px] truncate" title={n.subject}>{n.subject}</td>
            <td className="hidden md:table-cell text-xs text-muted-foreground pr-3">{n.recipients.join(", ")}</td>
            <td className="pr-3">
              <span className={n.status === "sent" ? "text-emerald-600" : n.status === "failed" ? "text-red-600" : "text-muted-foreground"}>{n.status}</span>
              {n.attempts > 1 && <span className="text-xs text-muted-foreground"> · {n.attempts} attempts</span>}
              {n.last_error && n.status !== "sent" && <div className="text-[11px] text-muted-foreground">{n.last_error}{n.next_retry_at ? ` · auto-retry ${fmtAgo(n.next_retry_at)}` : ""}</div>}
            </td>
            <td className="text-right">{canEdit && n.status === "failed" && <button type="button" className={btn.ghost} onClick={() => retry(n.id)}>{msg[n.id] ?? "Retry"}</button>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function MembersPanel({ members, invites, selfEmail }: { members: { email: string; role: string }[]; invites: { email: string; role: string }[]; selfEmail: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [msg, setMsg] = useState<string | null>(null);
  async function add() {
    const res = await call("/api/la-fetch/members", "POST", { email, role });
    setMsg(res.ok ? "Saved. They get access when they sign in to DecodeCreator with this email." : res.error ?? "Failed");
    setEmail("");
    router.refresh();
  }
  async function remove(e: string) {
    if (!confirm(`Remove access for ${e}?`)) return;
    const res = await call("/api/la-fetch/members", "DELETE", { email: e });
    if (!res.ok) setMsg(res.error ?? "Failed");
    router.refresh();
  }
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-border text-sm">
        {members.map((m) => (
          <li key={m.email} className="py-2 flex items-center justify-between gap-3"><span>{m.email}{m.email === selfEmail && <span className="text-muted-foreground"> (you)</span>}</span><span className="flex items-center gap-2"><span className="text-muted-foreground">{m.role}</span>{m.email !== selfEmail && <button type="button" className={btn.ghost} onClick={() => remove(m.email)}>Remove</button>}</span></li>
        ))}
        {invites.map((m) => (
          <li key={m.email} className="py-2 flex items-center justify-between gap-3"><span>{m.email} <span className="text-xs text-muted-foreground">(invited)</span></span><span className="flex items-center gap-2"><span className="text-muted-foreground">{m.role}</span><button type="button" className={btn.ghost} onClick={() => remove(m.email)}>Revoke</button></span></li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 items-end">
        <div className="flex-1 min-w-[200px]"><label className="text-xs font-medium" htmlFor="mb-email">Email</label><input id="mb-email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" /></div>
        <div><label className="text-xs font-medium" htmlFor="mb-role">Role</label>
          <select id="mb-role" className={field} value={role} onChange={(e) => setRole(e.target.value)}><option value="viewer">Viewer</option><option value="editor">Editor</option><option value="owner">Owner</option></select></div>
        <button type="button" className={btn.primary} disabled={!email.includes("@")} onClick={add}>Add member</button>
      </div>
      {msg && <p className="text-sm" role="status">{msg}</p>}
    </div>
  );
}

export function ProviderTest() {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setOut(null);
    const res = await fetch("/api/la-fetch/provider-test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input }) });
    const j = (await res.json().catch(() => ({ ok: false, error: "Bad response" }))) as { ok: boolean; error?: string; provider?: string; username?: string; relay?: { lafetchUsername: string; relayUrl: string } | null; links?: string[] };
    setBusy(false);
    if (!j.ok) return setOut(`❌ ${j.error ?? "Failed"}`);
    setOut(j.relay ? `✅ @${j.username}: Relay link found — ${j.relay.lafetchUsername} (${j.relay.relayUrl}) · via ${j.provider}` : `✅ @${j.username}: profile read via ${j.provider}, no Relay link in bio${j.links?.length ? ` (link: ${j.links[0]})` : ""}`);
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input className={cn(field, "max-w-xs")} value={input} onChange={(e) => setInput(e.target.value)} placeholder="@username or Instagram URL" aria-label="Instagram username to test" />
        <button type="button" className={btn.outline} disabled={busy || !input.trim()} onClick={run}>{busy ? "Checking…" : "Test a username"}</button>
      </div>
      {out && <p className="text-sm" role="status">{out}</p>}
      <p className="text-xs text-muted-foreground">Runs one live check through the data sources above. Nothing is saved.</p>
    </div>
  );
}

export function GoogleSheetSync({ initial, canEdit }: { initial: { sheet_url: string | null; sheet_sync_enabled: boolean; sheet_last_synced_at: string | null; sheet_last_status: string | null }; canEdit: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState(initial.sheet_url ?? "");
  const [enabled, setEnabled] = useState(initial.sheet_sync_enabled || !initial.sheet_url);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save(): Promise<boolean> {
    const res = await call("/api/la-fetch/settings", "PATCH", { sheet_url: url.trim() || null, sheet_sync_enabled: !!url.trim() && enabled });
    setMsg(res.ok ? "Saved." : res.error ?? "Save failed");
    router.refresh();
    return res.ok;
  }
  async function syncNow() {
    setBusy(true);
    setMsg("Reading the sheet…");
    if (!(await save())) return setBusy(false);
    const res = await fetch("/api/la-fetch/sheet-sync", { method: "POST" });
    const j = (await res.json().catch(() => ({ ok: false, error: "Bad response" }))) as { ok: boolean; error?: string; added?: number; alreadyMonitored?: number; invalid?: number; addedUsernames?: string[] };
    setBusy(false);
    setMsg(j.ok
      ? `Synced: ${j.added} new creator${j.added === 1 ? "" : "s"} added${j.addedUsernames?.length ? ` (${j.addedUsernames.slice(0, 8).map((u) => "@" + u).join(", ")}${j.addedUsernames.length > 8 ? "…" : ""})` : ""} · ${j.alreadyMonitored} already monitored${j.invalid ? ` · ${j.invalid} invalid rows` : ""}.`
      : `❌ ${j.error ?? "Sync failed"}`);
    router.refresh();
  }
  const status = initial.sheet_last_status;
  return (
    <div className="space-y-3">
      <label htmlFor="lf-sheet" className="text-sm font-medium">Google Sheet link</label>
      <input id="lf-sheet" className={field} value={url} disabled={!canEdit} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…/edit" />
      <p className="text-xs text-muted-foreground">
        Share the sheet as <b>Anyone with the link → Viewer</b>. Put Instagram links or @usernames in a column named <b>Instagram</b> (optional columns: <b>Name</b>, <b>Notes</b>), or just one link per row.
        The sheet is read every {10} minutes: new usernames are added, checked and emailed to you. Deleting a row never deletes a creator or its history.
      </p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canEdit} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Keep syncing automatically</label>
      {canEdit && (
        <div className="flex flex-wrap gap-2 items-center">
          <button type="button" className={btn.primary} disabled={busy} onClick={save}>Save</button>
          <button type="button" className={btn.outline} disabled={busy || !url.trim()} onClick={syncNow}>{busy ? "Syncing…" : "Sync now"}</button>
          {msg && <span className="text-sm" role="status">{msg}</span>}
        </div>
      )}
      {status && (
        <p className={cn("text-xs", status.startsWith("Error") ? "text-red-600" : "text-muted-foreground")}>
          Last sync{initial.sheet_last_synced_at ? ` ${fmtAgo(initial.sheet_last_synced_at)}` : ""}: {status}
        </p>
      )}
    </div>
  );
}
