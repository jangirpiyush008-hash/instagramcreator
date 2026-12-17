import { AutomationsManager } from "@/web/components/lafetch/AutomationsManager";
import { PageHeader } from "@/web/components/lafetch/ui";
import { ensureDefaultRules } from "@/core/lafetch/engine";
import { loadRulesAndExecutions } from "@/web/lib/lafetch-data";
import { canEdit, engineDeps, getLafetchMember, lafetchStore } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  const { member } = await getLafetchMember();
  await ensureDefaultRules(engineDeps());
  const [{ rules, executions }, settings] = await Promise.all([loadRulesAndExecutions(), lafetchStore().getSettings()]);
  return (
    <>
      <PageHeader title="Automations" description="WHEN something happens, IF conditions match, THEN send email reminders. Runs on the server — no browser needs to be open. Each event emails once; reminders never repeat every monitoring cycle." />
      <AutomationsManager rules={rules} executions={executions} canEdit={canEdit(member?.role)} defaultRecipients={settings.default_recipients} />
    </>
  );
}
