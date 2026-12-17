import { CreatorsTable } from "@/web/components/lafetch/CreatorsTable";
import { PageHeader } from "@/web/components/lafetch/ui";
import { loadCreators } from "@/web/lib/lafetch-data";
import { canEdit, getLafetchMember } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function ActivePage() {
  const { member } = await getLafetchMember();
  const creators = await loadCreators("ACTIVE");
  return (
    <>
      <PageHeader title="Active Links" description="Creators whose LaFetch Relay link is currently verified in their bio." />
      <CreatorsTable creators={creators} canEdit={canEdit(member?.role)} showStatusFilter={false} mode="active" />
    </>
  );
}
