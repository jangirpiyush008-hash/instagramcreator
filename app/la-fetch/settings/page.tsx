import { EmailLog, EmailSettings, GoogleSheetSync, MembersPanel, MonitoringSettingsForm, ProviderTest } from "@/web/components/lafetch/SettingsPanels";
import { PageHeader, Panel } from "@/web/components/lafetch/ui";
import { fmtAgo } from "@/web/components/lafetch/format";
import type { NotificationLog } from "@/core/lafetch/types";
import { canEdit, getLafetchMember, lafetchDb, lafetchStore } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { member } = await getLafetchMember();
  const edit = canEdit(member?.role);
  const isOwner = member?.role === "owner";
  const db = lafetchDb();
  const [settings, notif, members, invites] = await Promise.all([
    lafetchStore().getSettings(),
    db.from("lafetch_notification_logs").select("id,kind,subject,status,recipients,attempts,last_error,next_retry_at,sent_at,created_at,creator_id,rule_id,execution_id").order("created_at", { ascending: false }).limit(200),
    isOwner ? db.from("lafetch_members").select("email,role").order("created_at") : Promise.resolve({ data: [] }),
    isOwner ? db.from("lafetch_member_invites").select("email,role").order("created_at") : Promise.resolve({ data: [] }),
  ]);
  const graphReady = !!(process.env.IG_GRAPH_ACCESS_TOKEN && process.env.IG_GRAPH_USER_ID);
  const providers = [graphReady ? "Instagram API (free)" : null, process.env.HIKER_API_KEY ? "HikerAPI" : null, process.env.ENSEMBLEDATA_TOKEN ? "EnsembleData" : null].filter(Boolean);
  const emailReady = !!process.env.RESEND_API_KEY;
  const cronReady = (process.env.LAFETCH_CRON_SECRET ?? "").length >= 16;
  const heartbeatOk = settings.last_tick_at && Date.now() - new Date(settings.last_tick_at).getTime() < 60 * 60 * 1000;

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Email recipients, monitoring schedule, delivery logs and team access." />

      <Panel title="Email reminders">
        <EmailSettings initial={settings.default_recipients} canEdit={edit} />
      </Panel>

      <Panel title="Google Sheet sync">
        <GoogleSheetSync
          initial={{ sheet_url: settings.sheet_url ?? null, sheet_sync_enabled: !!settings.sheet_sync_enabled, sheet_last_synced_at: settings.sheet_last_synced_at ?? null, sheet_last_status: settings.sheet_last_status ?? null }}
          canEdit={edit}
        />
      </Panel>

      <Panel title="System status">
        <ul className="text-sm space-y-1.5">
          <li>{graphReady ? "✅" : "⚠️"} Free Instagram API (Business Discovery): {graphReady ? "configured" : "not set — add IG_GRAPH_ACCESS_TOKEN and IG_GRAPH_USER_ID"}</li>
          <li>{providers.length ? "✅" : "⚠️"} Data sources, in order: {providers.length ? providers.join(" → ") : "none configured"}</li>
          <li>{emailReady ? "✅" : "⚠️"} Email delivery (Resend): {emailReady ? `configured${process.env.LAFETCH_EMAIL_FROM ? ` · from ${process.env.LAFETCH_EMAIL_FROM}` : ""}` : "RESEND_API_KEY not set"}</li>
          <li>{cronReady ? "✅" : "⚠️"} Scheduler secret: {cronReady ? "set" : "LAFETCH_CRON_SECRET not set (16+ chars)"}</li>
          <li>{heartbeatOk ? "✅" : "⚠️"} Scheduler heartbeat: {settings.last_tick_at ? `last run ${fmtAgo(settings.last_tick_at)}` : "never ran"}{!heartbeatOk && " — a cron job must call POST /api/la-fetch/cron every 5–15 minutes"}</li>
        </ul>
        {edit && <div className="mt-4 pt-4 border-t border-border"><ProviderTest /></div>}
      </Panel>

      <Panel title="Monitoring schedule">
        <MonitoringSettingsForm initial={settings} canEdit={edit} />
      </Panel>

      <section id="emails">
        <Panel title="Email delivery log">
          <EmailLog rows={(notif.data ?? []) as NotificationLog[]} canEdit={edit} />
        </Panel>
      </section>

      {isOwner && (
        <Panel title="Team access">
          <MembersPanel members={(members.data ?? []) as { email: string; role: string }[]} invites={(invites.data ?? []) as { email: string; role: string }[]} selfEmail={member!.email} />
        </Panel>
      )}
    </div>
  );
}
