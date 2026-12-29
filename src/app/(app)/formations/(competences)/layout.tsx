import { PageHeader } from "@/components/layout/PageHeader";
import { requirePageAccess } from "@/server/auth/page";

/**
 * The two pages of /formations filed under « Bénévoles »: Compétences
 * (matrice) and Trouver. The tabs of the section say which one is open.
 */
export default async function SkillsLayout({ children }: { children: React.ReactNode }) {
  await requirePageAccess("training.read");
  return (
    <>
      <PageHeader title="Bénévoles" />
      <div className="flex flex-col gap-6">{children}</div>
    </>
  );
}
