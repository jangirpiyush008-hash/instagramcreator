// The LaFetch monitoring + automation engine.
//
// Everything here runs server-side from the cron endpoint (or a manual
// "Check now"), against a LafetchStore — so automations never depend on a
// browser being open. All de-duplication is enforced by unique
// dedup_keys in the store, which makes every step safe to re-run.

import type { BioProvider } from "./bio-provider";
import { buildImportPreview } from "./import";
import { fetchSheetRows, SHEET_SYNC_MINUTES, type FetchLike } from "./sheet";
import type { Mailer } from "./mailer";
import { dailySummary, newCreatorsSummary, noLinkList, weeklySummary } from "./reports";
import { allConditionsMatch, DEFAULT_RULES, renderTemplate, templateVars, textToHtml, triggersForEvent } from "./rules";
import { applyCheckResult } from "./state-machine";
import type { LafetchStore, StoredSettings } from "./store";
import { isoWeekKey, parseHHMM, zonedParts } from "./time";
import type { AutomationRule, MonitoredCreator, NotificationLog, StatusEvent } from "./types";

const MAX_EMAIL_ATTEMPTS = 4;
const EMAIL_RETRY_MINUTES = [5, 30, 120];

export interface EngineDeps {
  store: LafetchStore;
  provider: BioProvider;
  mailer: Mailer;
  now?: () => Date;
  /** Used for the Google Sheet download (tests inject a fake). */
  fetch?: FetchLike;
}

const nowOf = (d: EngineDeps) => (d.now ? d.now() : new Date());

// ── Rules seeding ───────────────────────────────────────────────────

export async function ensureDefaultRules(deps: EngineDeps): Promise<void> {
  const s = await deps.store.getSettings();
  if (s.rules_seeded) return;
  const existing = new Set((await deps.store.listRules()).map((r) => r.system_key).filter(Boolean));
  const base = nowOf(deps).getTime();
  for (const [i, seed] of DEFAULT_RULES.entries()) {
    if (existing.has(seed.system_key)) continue;
    // Staggered timestamps keep the builder list in a stable, logical order.
    await deps.store.insertRule({ ...seed, enabled: true, recipients: [] }, new Date(base + i).toISOString());
  }
  await deps.store.updateSettings({ rules_seeded: true });
}

// ── Email sending with logging + retry bookkeeping ──────────────────

export async function sendAndLog(
  deps: EngineDeps,
  args: { executionId: string | null; ruleId: string | null; creatorId: string | null; kind: string; recipients: string[]; subject: string; text: string },
): Promise<NotificationLog> {
  const nowIso = nowOf(deps).toISOString();
  const html = textToHtml(args.text);
  const row = await deps.store.insertNotification(
    {
      execution_id: args.executionId,
      rule_id: args.ruleId,
      creator_id: args.creatorId,
      kind: args.kind,
      recipients: args.recipients,
      subject: args.subject,
      body_text: args.text,
      body_html: html,
      status: "queued",
      provider_message_id: null,
      attempts: 0,
      last_error: null,
      next_retry_at: null,
      sent_at: null,
    },
    nowIso,
  );
  return deliver(deps, row);
}

async function deliver(deps: EngineDeps, n: NotificationLog): Promise<NotificationLog> {
  const now = nowOf(deps);
  const res = await deps.mailer.send({ to: n.recipients, subject: n.subject, text: n.body_text, html: n.body_html });
  const attempts = n.attempts + 1;
  let patch: Partial<NotificationLog>;
  if (res.ok) {
    patch = { status: "sent", attempts, provider_message_id: res.id, sent_at: now.toISOString(), last_error: null, next_retry_at: null };
  } else {
    const canRetry = res.retryable && attempts < MAX_EMAIL_ATTEMPTS;
    const delay = EMAIL_RETRY_MINUTES[Math.min(attempts - 1, EMAIL_RETRY_MINUTES.length - 1)] ?? 120;
    patch = { status: "failed", attempts, last_error: res.error, next_retry_at: canRetry ? new Date(now.getTime() + delay * 60_000).toISOString() : null };
  }
  await deps.store.updateNotification(n.id, patch);
  return { ...n, ...patch };
}

/** Manual retry from the UI (ignores the backoff schedule). */
export async function retryNotification(deps: EngineDeps, n: NotificationLog): Promise<NotificationLog> {
  return deliver(deps, n);
}

export async function retryDueNotifications(deps: EngineDeps, limit = 20): Promise<number> {
  const due = await deps.store.listRetryableNotifications(nowOf(deps).toISOString(), limit);
  for (const n of due) await deliver(deps, n);
  return due.length;
}

function recipientsFor(rule: AutomationRule, s: StoredSettings): string[] {
  return rule.recipients?.length ? rule.recipients : s.default_recipients;
}

// ── Event-triggered automations ─────────────────────────────────────

export async function dispatchEvent(deps: EngineDeps, event: StatusEvent, creator: MonitoredCreator, rules?: AutomationRule[], settings?: StoredSettings): Promise<void> {
  const triggers = triggersForEvent(event);
  if (triggers.length === 0) return;
  const s = settings ?? (await deps.store.getSettings());
  const all = rules ?? (await deps.store.listRules());
  const now = nowOf(deps);
  const ctx = { creator, event, now };
  for (const rule of all) {
    if (!rule.enabled || !triggers.includes(rule.trigger_type)) continue;
    if (!allConditionsMatch(rule, ctx)) continue;
    const exec = await deps.store.claimExecution(
      { rule_id: rule.id, rule_name: rule.name, dedup_key: `${rule.id}:event:${event.id}`, trigger_type: rule.trigger_type, creator_id: creator.id, event_id: event.id, status: "pending", detail: null },
      now.toISOString(),
    );
    if (!exec) continue; // already handled — no duplicate emails
    await runRuleActions(deps, rule, exec.id, s, { creator, event, now }, {});
    await deps.store.updateRule(rule.id, { last_run_at: now.toISOString() });
  }
}

async function runRuleActions(
  deps: EngineDeps,
  rule: AutomationRule,
  executionId: string,
  s: StoredSettings,
  ctx: { creator?: MonitoredCreator | null; event?: StatusEvent | null; now: Date },
  extraVars: Record<string, string>,
): Promise<void> {
  const wantsEmail = rule.actions.some((a) => a.type === "send_email" || a.type === "daily_summary" || a.type === "weekly_summary");
  if (!wantsEmail) {
    await deps.store.updateExecution(executionId, { status: "logged", detail: "Event logged" });
    return;
  }
  const to = recipientsFor(rule, s);
  if (to.length === 0) {
    await deps.store.updateExecution(executionId, { status: "skipped", detail: "No recipients configured (set them on the rule or in Settings)" });
    return;
  }
  const vars = templateVars(ctx, s.timezone, extraVars);
  const subject = renderTemplate(rule.template_subject, vars).slice(0, 250);
  const text = renderTemplate(rule.template_body, vars);
  const n = await sendAndLog(deps, { executionId, ruleId: rule.id, creatorId: ctx.creator?.id ?? null, kind: rule.trigger_type, recipients: to, subject, text });
  await deps.store.updateExecution(executionId, {
    status: n.status === "sent" ? "sent" : "failed",
    detail: n.status === "sent" ? `Emailed ${to.join(", ")}` : `Email failed: ${n.last_error ?? "unknown"}${n.next_retry_at ? " (will retry)" : ""}`,
  });
}

// ── Checking creators ───────────────────────────────────────────────

export interface CheckSummary {
  checked: number;
  succeeded: number;
  failed: number;
  rateLimited: boolean;
  events: number;
}

export async function checkCreators(deps: EngineDeps, creators: MonitoredCreator[], opts: { runId?: string | null } = {}): Promise<CheckSummary> {
  const s = await deps.store.getSettings();
  const rules = await deps.store.listRules();
  const summary: CheckSummary = { checked: 0, succeeded: 0, failed: 0, rateLimited: false, events: 0 };
  const queue = [...creators];
  const workers = Math.max(1, Math.min(s.concurrency || 1, 10));

  async function worker() {
    while (queue.length > 0 && !summary.rateLimited) {
      const c = queue.shift()!;
      const started = Date.now();
      const result = await deps.provider.fetchBio(c.instagram_username);
      const now = nowOf(deps);
      const t = applyCheckResult(c, result, now, s);
      const updated: MonitoredCreator = { ...c, ...t.patch, updated_at: now.toISOString() };
      await deps.store.updateCreator(c.id, { ...t.patch, updated_at: now.toISOString() });
      await deps.store.insertLog({
        creator_id: c.id,
        run_id: opts.runId ?? null,
        checked_at: now.toISOString(),
        outcome: t.outcome,
        provider: result.provider,
        lafetch_username: t.lafetchUsername,
        relay_url: t.relayUrl,
        bio_excerpt: result.kind === "ok" ? result.bio.slice(0, 500) : result.kind === "failed" && result.partial ? result.partial.bio.slice(0, 500) : null,
        links: result.kind === "ok" ? result.links.slice(0, 10) : result.kind === "failed" && result.partial ? result.partial.links.slice(0, 10) : [],
        error: result.kind === "failed" ? result.error : result.kind === "unavailable" ? result.reason : null,
        duration_ms: Date.now() - started,
      });
      summary.checked++;
      if (result.kind === "ok") summary.succeeded++;
      else summary.failed++;
      if (result.kind === "failed" && result.rateLimited) summary.rateLimited = true;
      for (const pe of t.events) {
        const ev = await deps.store.insertEvent(c.id, pe, now.toISOString());
        summary.events++;
        await dispatchEvent(deps, ev, updated, rules, s);
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
  return summary;
}

// ── Scheduled automations (daily / weekly / no-link reminders) ──────

function scheduleReached(rule: AutomationRule, now: Date, tz: string): boolean {
  const p = zonedParts(now, tz);
  const { hour, minute } = parseHHMM(rule.schedule?.time, rule.trigger_type === "no_link" ? "10:00" : "09:00");
  return p.hour * 60 + p.minute >= hour * 60 + minute;
}

export async function runScheduledAutomations(deps: EngineDeps): Promise<number> {
  const s = await deps.store.getSettings();
  const rules = (await deps.store.listRules()).filter((r) => r.enabled);
  const now = nowOf(deps);
  const tz = s.timezone;
  const local = zonedParts(now, tz);
  let fired = 0;
  let creators: MonitoredCreator[] | null = null;
  const getCreators = async () => (creators ??= await deps.store.listCreators());

  for (const rule of rules) {
    if (rule.trigger_type === "schedule_daily" || rule.trigger_type === "schedule_weekly") {
      const weekly = rule.trigger_type === "schedule_weekly";
      if (weekly && local.weekday !== (rule.schedule?.weekday ?? 1)) continue;
      if (!scheduleReached(rule, now, tz)) continue;
      const key = weekly ? `${rule.id}:weekly:${isoWeekKey(local.date)}` : `${rule.id}:daily:${local.date}`;
      if (await deps.store.hasExecution(key)) continue;
      const exec = await deps.store.claimExecution({ rule_id: rule.id, rule_name: rule.name, dedup_key: key, trigger_type: rule.trigger_type, creator_id: null, event_id: null, status: "pending", detail: null }, now.toISOString());
      if (!exec) continue;
      const summary = await buildSummary(deps, rule, await getCreators(), now, tz);
      await runRuleActions(deps, rule, exec.id, s, { now }, { summary });
      await deps.store.updateRule(rule.id, { last_run_at: now.toISOString() });
      fired++;
    } else if (rule.trigger_type === "no_link") {
      if (!scheduleReached(rule, now, tz)) continue;
      const repeat = rule.options?.repeat_every_days ?? null;
      const candidates = (await getCreators()).filter((c) => c.link_state !== "active" && (c.status === "NOT_ADDED" || c.status === "REMOVED"));
      const due: { c: MonitoredCreator; key: string }[] = [];
      for (const c of candidates) {
        if (!allConditionsMatch(rule, { creator: c, now })) continue;
        const since = c.link_state === "removed" ? c.removed_at : c.not_added_since;
        const days = since ? Math.floor((now.getTime() - new Date(since).getTime()) / 86400000) : 0;
        const bucket = repeat && repeat > 0 ? Math.floor(days / repeat) : 0;
        const key = `${rule.id}:nolink:${c.id}:${c.link_state}:${since ?? ""}:${bucket}`;
        if (!(await deps.store.hasExecution(key))) due.push({ c, key });
      }
      if (due.length === 0) continue;
      if ((rule.options?.delivery ?? "digest") === "digest") {
        const claimed: MonitoredCreator[] = [];
        const execIds: string[] = [];
        for (const d of due) {
          const ex = await deps.store.claimExecution({ rule_id: rule.id, rule_name: rule.name, dedup_key: d.key, trigger_type: "no_link", creator_id: d.c.id, event_id: null, status: "pending", detail: null }, now.toISOString());
          if (ex) {
            claimed.push(d.c);
            execIds.push(ex.id);
          }
        }
        if (claimed.length === 0) continue;
        const [first, ...rest] = execIds;
        await runRuleActions(deps, rule, first!, s, { now }, { creator_list: noLinkList(claimed, now), count: String(claimed.length) });
        for (const id of rest) await deps.store.updateExecution(id, { status: "logged", detail: "Included in digest" });
        fired++;
      } else {
        for (const d of due) {
          const ex = await deps.store.claimExecution({ rule_id: rule.id, rule_name: rule.name, dedup_key: d.key, trigger_type: "no_link", creator_id: d.c.id, event_id: null, status: "pending", detail: null }, now.toISOString());
          if (!ex) continue;
          await runRuleActions(deps, rule, ex.id, s, { creator: d.c, now }, { creator_list: noLinkList([d.c], now), count: "1" });
          fired++;
        }
      }
      await deps.store.updateRule(rule.id, { last_run_at: now.toISOString() });
    }
  }
  return fired;
}

async function buildSummary(deps: EngineDeps, rule: AutomationRule, creators: MonitoredCreator[], now: Date, tz: string): Promise<string> {
  const weekly = rule.actions.some((a) => a.type === "weekly_summary") || (rule.trigger_type === "schedule_weekly" && !rule.actions.some((a) => a.type === "daily_summary"));
  const since = new Date(now.getTime() - (weekly ? 7 : 1) * 86400000).toISOString();
  const events = await deps.store.listEventsSince(since);
  return weekly ? weeklySummary(creators, events, now, tz) : dailySummary(creators, events, now, tz);
}

// ── "New creators checked" (single or bulk adds) ────────────────────

export async function notifyCompletedImports(deps: EngineDeps): Promise<number> {
  const batches = await deps.store.listUnnotifiedBatches();
  if (batches.length === 0) return 0;
  const s = await deps.store.getSettings();
  const rules = (await deps.store.listRules()).filter((r) => r.enabled && r.trigger_type === "initial_check_complete");
  const now = nowOf(deps);
  let sent = 0;
  for (const b of batches) {
    const members = await deps.store.listCreatorsInBatch(b.id);
    if (members.some((c) => c.status === "PENDING")) continue; // still checking
    for (const rule of rules) {
      const matching = members.filter((c) => allConditionsMatch(rule, { creator: c, now }));
      if (matching.length === 0) continue;
      const ex = await deps.store.claimExecution({ rule_id: rule.id, rule_name: rule.name, dedup_key: `${rule.id}:batch:${b.id}`, trigger_type: rule.trigger_type, creator_id: matching.length === 1 ? matching[0]!.id : null, event_id: null, status: "pending", detail: null }, now.toISOString());
      if (!ex) continue;
      await runRuleActions(deps, rule, ex.id, s, { creator: matching.length === 1 ? matching[0] : null, now }, { summary: newCreatorsSummary(matching), count: String(matching.length) });
      sent++;
    }
    await deps.store.markBatchNotified(b.id, now.toISOString());
  }
  return sent;
}

// ── Test an automation (sample data, never deduplicated) ────────────

export async function testRule(deps: EngineDeps, rule: AutomationRule, recipientsOverride?: string[]): Promise<NotificationLog | { skipped: string }> {
  const s = await deps.store.getSettings();
  const now = nowOf(deps);
  const creators = await deps.store.listCreators();
  const sample: MonitoredCreator =
    creators.find((c) => (rule.trigger_type === "link_removed" ? c.status === "REMOVED" : rule.trigger_type === "link_restored" ? c.status === "ACTIVE" : true)) ??
    ({
      id: "sample", instagram_username: "creator_username", profile_url: "https://www.instagram.com/creator_username/", display_name: "Sample Creator", notes: null,
      status: rule.trigger_type === "link_removed" ? "REMOVED" : "ACTIVE", link_state: "active", lafetch_username: "samplecreator", relay_url: "https://relay.la-fetch.com/u/samplecreator",
      previous_lafetch_username: "samplecreator", previous_relay_url: "https://relay.la-fetch.com/u/samplecreator", first_detected_at: now.toISOString(), last_confirmed_at: now.toISOString(),
      last_checked_at: now.toISOString(), last_success_at: now.toISOString(), removed_at: now.toISOString(), restored_at: null, not_added_since: now.toISOString(), pending_removal_count: 0,
      consecutive_failures: 0, last_error: null, next_check_at: null, import_batch_id: null, archived_at: null, created_at: now.toISOString(), updated_at: now.toISOString(),
    } satisfies MonitoredCreator);
  const to = recipientsOverride?.length ? recipientsOverride : recipientsFor(rule, s);
  const ex = await deps.store.claimExecution({ rule_id: rule.id, rule_name: rule.name, dedup_key: `test:${rule.id}:${now.getTime()}:${Math.random().toString(36).slice(2)}`, trigger_type: rule.trigger_type, creator_id: null, event_id: null, status: "test", detail: null }, now.toISOString());
  if (to.length === 0) {
    if (ex) await deps.store.updateExecution(ex.id, { status: "skipped", detail: "Test: no recipients configured" });
    return { skipped: "No recipients configured — add recipients to the rule or default recipients in Settings." };
  }
  const extra: Record<string, string> = { count: String(Math.max(1, creators.length)) };
  if (rule.trigger_type === "schedule_daily" || rule.trigger_type === "schedule_weekly") extra.summary = await buildSummary(deps, rule, creators, now, s.timezone);
  if (rule.trigger_type === "initial_check_complete") extra.summary = newCreatorsSummary(creators.slice(0, 10).length ? creators.slice(0, 10) : [sample]);
  if (rule.trigger_type === "no_link") extra.creator_list = noLinkList(creators.filter((c) => c.status === "NOT_ADDED").slice(0, 10).length ? creators.filter((c) => c.status === "NOT_ADDED").slice(0, 10) : [sample], now);
  const vars = templateVars({ creator: sample, now }, s.timezone, extra);
  const n = await sendAndLog(deps, { executionId: ex?.id ?? null, ruleId: rule.id, creatorId: null, kind: "test", recipients: to, subject: `[TEST] ${renderTemplate(rule.template_subject, vars)}`.slice(0, 250), text: renderTemplate(rule.template_body, vars) });
  if (ex) await deps.store.updateExecution(ex.id, { status: "test", detail: n.status === "sent" ? `Test email sent to ${to.join(", ")}` : `Test email failed: ${n.last_error}` });
  return n;
}

// ── One scheduler tick ──────────────────────────────────────────────

export interface TickResult {
  ok: boolean;
  skipped?: string;
  runId?: string;
  check?: CheckSummary;
  scheduledFired: number;
  importsNotified: number;
  emailsRetried: number;
  sheet?: SheetSyncResult;
}

export async function runTick(deps: EngineDeps, opts: { trigger?: "scheduled" | "manual"; maxCreators?: number; lockOwner?: string } = {}): Promise<TickResult> {
  const owner = opts.lockOwner ?? `tick_${Math.random().toString(36).slice(2)}`;
  const start = nowOf(deps);
  const locked = await deps.store.tryAcquireLock(owner, new Date(start.getTime() + 10 * 60_000).toISOString(), start.toISOString());
  if (!locked) return { ok: false, skipped: "Another monitoring run is in progress", scheduledFired: 0, importsNotified: 0, emailsRetried: 0 };
  try {
    await ensureDefaultRules(deps);
    // Pull new creators from the linked Google Sheet first, so they are
    // checked in this same run. A sheet error never blocks monitoring.
    const sheet = await syncSheet(deps).catch((e: unknown) => ({ ok: false, added: 0, alreadyMonitored: 0, invalid: 0, error: e instanceof Error ? e.message : String(e) }) as SheetSyncResult);
    const s = await deps.store.getSettings();
    let check: CheckSummary | undefined;
    let runId: string | undefined;
    if (s.monitoring_enabled || opts.trigger === "manual") {
      const due = await deps.store.listDueCreators(start.toISOString(), opts.maxCreators ?? s.batch_size);
      if (due.length > 0) {
        const run = await deps.store.insertRun({ trigger: opts.trigger ?? "scheduled", started_at: start.toISOString(), finished_at: null, checked: 0, succeeded: 0, failed: 0, status: "running", note: null });
        runId = run.id;
        check = await checkCreators(deps, due, { runId });
        await deps.store.updateRun(run.id, {
          finished_at: nowOf(deps).toISOString(), checked: check.checked, succeeded: check.succeeded, failed: check.failed,
          status: check.rateLimited ? "aborted" : "completed", note: check.rateLimited ? "Stopped early: provider rate limit — remaining creators stay queued" : null,
        });
      }
    }
    const importsNotified = await notifyCompletedImports(deps);
    const scheduledFired = await runScheduledAutomations(deps);
    const emailsRetried = await retryDueNotifications(deps);
    await deps.store.updateSettings({ last_tick_at: nowOf(deps).toISOString() });
    return { ok: true, runId, check, scheduledFired, importsNotified, emailsRetried, sheet: sheet.skipped ? undefined : sheet };
  } finally {
    await deps.store.releaseLock(owner);
  }
}

// ── Adding creators (single or bulk) ────────────────────────────────

export async function addCreators(
  deps: EngineDeps,
  rows: { instagram_username: string; profile_url: string; display_name?: string | null; notes?: string | null }[],
): Promise<{ inserted: MonitoredCreator[]; skipped: string[]; batchId: string | null }> {
  const now = nowOf(deps).toISOString();
  const unique = [...new Map(rows.map((r) => [r.instagram_username.toLowerCase(), { ...r, instagram_username: r.instagram_username.toLowerCase() }])).values()];
  const existing = new Set(await deps.store.existingUsernames(unique.map((r) => r.instagram_username)));
  const fresh = unique.filter((r) => !existing.has(r.instagram_username));
  if (fresh.length === 0) return { inserted: [], skipped: [...existing], batchId: null };
  const batch = await deps.store.createImportBatch(fresh.length, now);
  const inserted = await deps.store.insertCreators(fresh.map((r) => ({ ...r, import_batch_id: batch.id })), now);
  for (const c of inserted) {
    await deps.store.insertEvent(c.id, { event_type: "CREATOR_ADDED", from_status: null, to_status: "PENDING", lafetch_username: null, relay_url: null, previous_lafetch_username: null, previous_relay_url: null, last_confirmed_at: null, details: { batch_id: batch.id, batch_size: fresh.length } }, now);
  }
  const insertedSet = new Set(inserted.map((c) => c.instagram_username));
  return { inserted, skipped: [...existing, ...fresh.filter((r) => !insertedSet.has(r.instagram_username)).map((r) => r.instagram_username)], batchId: batch.id };
}

// ── Google Sheet sync ───────────────────────────────────────────────

export interface SheetSyncResult {
  ok: boolean;
  skipped?: string;
  added: number;
  alreadyMonitored: number;
  invalid: number;
  addedUsernames?: string[];
  error?: string;
}

/**
 * Read the linked Google Sheet and start monitoring any username that is
 * not monitored yet. Runs at most every SHEET_SYNC_MINUTES unless forced.
 * Rows removed from the sheet are left alone: history is never deleted.
 */
export async function syncSheet(deps: EngineDeps, opts: { force?: boolean } = {}): Promise<SheetSyncResult> {
  const s = await deps.store.getSettings();
  const none = { added: 0, alreadyMonitored: 0, invalid: 0 };
  if (!s.sheet_url || !s.sheet_sync_enabled) return { ok: true, skipped: "Sheet sync is off", ...none };
  const now = nowOf(deps);
  if (!opts.force && s.sheet_last_synced_at && now.getTime() - new Date(s.sheet_last_synced_at).getTime() < SHEET_SYNC_MINUTES * 60_000) {
    return { ok: true, skipped: "Synced recently", ...none };
  }
  try {
    const rows = await fetchSheetRows(s.sheet_url, deps.fetch);
    const prelim = buildImportPreview(rows, []);
    const existing = await deps.store.existingUsernames(prelim.flatMap((p) => (p.instagramUsername ? [p.instagramUsername] : [])));
    const preview = buildImportPreview(rows, existing);
    const ready = preview.filter((p) => p.status === "ready" && p.instagramUsername && p.profileUrl);
    const result = ready.length
      ? await addCreators(deps, ready.map((p) => ({ instagram_username: p.instagramUsername!, profile_url: p.profileUrl!, display_name: p.displayName ?? null, notes: p.notes ?? null })))
      : { inserted: [] };
    const out: SheetSyncResult = {
      ok: true,
      added: result.inserted.length,
      alreadyMonitored: preview.filter((p) => p.status === "already_monitored").length,
      invalid: preview.filter((p) => p.status === "invalid").length,
      addedUsernames: result.inserted.map((c) => c.instagram_username),
    };
    const parts = [`${rows.length} row${rows.length === 1 ? "" : "s"} read`, `${out.added} new added`, `${out.alreadyMonitored} already monitored`];
    if (out.invalid) parts.push(`${out.invalid} invalid`);
    await deps.store.updateSettings({ sheet_last_synced_at: now.toISOString(), sheet_last_status: `OK · ${parts.join(" · ")}` });
    return out;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await deps.store.updateSettings({ sheet_last_synced_at: now.toISOString(), sheet_last_status: `Error · ${msg}`.slice(0, 500) });
    return { ok: false, error: msg, ...none };
  }
}

// ── Check everything that is due, within a time budget ──────────────

/**
 * Run ticks back to back until no creator is due, the provider rate-limits,
 * another run holds the lock, or the time budget is spent. Used by the
 * "Check now" / import / sheet buttons so a click checks the whole queue
 * instead of one batch; anything left over stays queued for the scheduler.
 */
export async function runUntilDrained(
  deps: EngineDeps,
  opts: { trigger?: "scheduled" | "manual"; budgetMs?: number; batch?: number } = {},
): Promise<{ ticks: number; checked: number; failed: number; stoppedBy: "done" | "budget" | "rate_limit" | "locked" }> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 45_000;
  let ticks = 0;
  let checked = 0;
  let failed = 0;
  for (;;) {
    const r = await runTick(deps, { trigger: opts.trigger ?? "manual", maxCreators: opts.batch ?? 10 });
    ticks++;
    if (!r.ok) return { ticks, checked, failed, stoppedBy: "locked" };
    checked += r.check?.checked ?? 0;
    failed += r.check?.failed ?? 0;
    if (!r.check || r.check.checked === 0) return { ticks, checked, failed, stoppedBy: "done" };
    if (r.check.rateLimited) return { ticks, checked, failed, stoppedBy: "rate_limit" };
    if (Date.now() - started > budget) return { ticks, checked, failed, stoppedBy: "budget" };
  }
}
