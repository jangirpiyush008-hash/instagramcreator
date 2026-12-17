import { CreatorsTable } from "@/web/components/lafetch/CreatorsTable";
import { PageHeader } from "@/web/components/lafetch/ui";
import { loadCreators } from "@/web/lib/lafetch-data";
import { canEdit, getLafetchMember } from "@/web/lib/lafetch-server";

export const dynamic = "force-dynamic";

export default async function NotAddedPage() {
  const { member } = await getLafetchMember();
  const creators = await loadCreators("NOT_ADDED");
  return (
    <>
      <PageHeader title="Not Added" description="Creators where no Relay link has ever been detected." />
      <CreatorsTable creators={creators} canEdit={canEdit(member?.role)} showStatusFilter={false} mode="not-added" />
    </>
  );
}
