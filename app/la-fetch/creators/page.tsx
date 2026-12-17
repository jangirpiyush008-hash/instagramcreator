import { CreatorsWorkspace } from "@/web/components/lafetch/CreatorsPage";
import { PageHeader } from "@/web/components/lafetch/ui";
import { CheckButton } from "@/web/components/lafetch/CheckButton";
import { loadCreators } from "@/web/lib/lafetch-data";
import { canEdit, getLafetchMember } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function CreatorsPage({ searchParams }: { searchParams: Promise<{ add?: string; tab?: string; status?: string }> }) {
  const sp = await searchParams;
  const { member } = await getLafetchMember();
  const creators = await loadCreators();
  const edit = canEdit(member?.role);
  const tab = sp.tab === "file" || sp.tab === "single" ? sp.tab : "paste";
  return (
    <>
      <PageHeader title="All Creators" description="Every Instagram creator being monitored for a LaFetch Relay link. Add one creator or a whole list at any time." actions={edit ? <CheckButton all label="Check all now" /> : undefined} />
      <CreatorsWorkspace creators={creators} canEdit={edit} openImport={sp.add === "1"} importTab={tab} initialStatus={sp.status ?? ""} />
    </>
  );
}
