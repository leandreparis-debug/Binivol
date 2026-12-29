import type { Metadata } from "next";
import { GraduationCap } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { requirePageAccess } from "@/server/auth/page";

export const metadata: Metadata = { title: "Stagiaires" };

/** The trainees followed up to the PSE. */
export default async function TraineesPage() {
  await requirePageAccess("candidacy.manage");
  return (
    <>
      <PageHeader title="Parcours" subtitle="Les stagiaires, jusqu'au PSE." />
      <EmptyState icon={<GraduationCap />} title="Aucun stagiaire suivi pour l'instant." />
    </>
  );
}
