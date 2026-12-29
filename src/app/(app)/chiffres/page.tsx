import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { requireActor } from "@/server/auth/actor";

export const metadata: Metadata = { title: "Chiffres" };
export const dynamic = "force-dynamic";

/** Chiffres: the figures of the unit. Only the title for now. */
export default async function FiguresPage() {
  await requireActor();
  return <PageHeader title="Chiffres" />;
}
