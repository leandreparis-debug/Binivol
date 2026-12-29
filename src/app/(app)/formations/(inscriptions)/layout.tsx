import { requirePageAccess } from "@/server/auth/page";

/**
 * The pages of /formations filed under « Formations » (step 10): sessions,
 * group entry, waiting lists and the reference list. Each page checks its own
 * action and gives its title: the section's (`FormationsHeader`), or its own
 * for a session.
 */
export default async function FormationsLayout({ children }: { children: React.ReactNode }) {
  await requirePageAccess("training.read");
  return <div className="flex flex-col gap-6">{children}</div>;
}
