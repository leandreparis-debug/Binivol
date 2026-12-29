import { SectionTabs } from "@/components/ui/SectionTabs";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { openCandidacyCount, openTraineeCount } from "@/server/services/parcours";

/**
 * The tabs of « Parcours » say how many people each page follows: they are drawn
 * here, not by `SectionNav` (`ownTabs` in `sections.ts`).
 */
export default async function ParcoursLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePageAccess("candidacy.manage");
  const db = getDb();
  const [candidates, trainees] = await Promise.all([
    openCandidacyCount(db, actor),
    openTraineeCount(db, actor),
  ]);
  return (
    <>
      <SectionTabs
        label="Dans cette rubrique"
        className="mb-5"
        items={[
          { href: "/parcours/candidats", label: `Candidats ${String(candidates)}` },
          { href: "/parcours/stagiaires", label: `Stagiaires ${String(trainees)}` },
        ]}
      />
      {children}
    </>
  );
}
