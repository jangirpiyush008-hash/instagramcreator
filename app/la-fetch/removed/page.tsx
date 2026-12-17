import { CreatorsTable } from "@/web/components/lafetch/CreatorsTable";
import { PageHeader } from "@/web/components/lafetch/ui";
import { loadCreators } from "@/web/lib/lafetch-data";
import { canEdit, getLafetchMember } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function RemovedPage() {
  const { member } = await getLafetchMember();
  const creators = await loadCreators("REMOVED");
  return (
    <>
      <PageHeader title="Removed Links" description="Creators who had a verified Relay link that is no longer in their bio." />
      <CreatorsTable creators={creators} canEdit={canEdit(member?.role)} showStatusFilter={false} mode="removed" />
    </>
  );
}
