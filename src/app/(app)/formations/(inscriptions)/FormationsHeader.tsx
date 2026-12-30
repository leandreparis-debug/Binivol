import { PageHeader } from "@/components/layout/PageHeader";

/** Title of the « Formations » section, shared by its tabs. */
export function FormationsHeader() {
  return (
    <PageHeader
      title="Formations"
      subtitle="Pegass fait foi pour les diplômes."
      className="mb-2"
    />
  );
}
