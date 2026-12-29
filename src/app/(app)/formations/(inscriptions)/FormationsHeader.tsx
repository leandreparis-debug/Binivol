import { PageHeader } from "@/components/layout/PageHeader";
import { UrgenceSummary } from "./UrgenceSummary";

/** Title of the « Formations » section, shared by its tabs. */
export function FormationsHeader() {
  return (
    <PageHeader
      title="Formations"
      subtitle="Pegass fait foi pour les diplômes."
      className="mb-2"
      actions={<UrgenceSummary />}
    />
  );
}
