import { directoryHref, type DirectoryQuery } from "@/lib/directoryFilters";

/** « Proposer des dates » of one training: to the people of « À inscrire », or of a search of the directory. */
export function proposeHref(code: string, directory?: DirectoryQuery): string {
  const base = `/formations/proposer?formation=${encodeURIComponent(code)}`;
  if (!directory) return base;
  const filters = directoryHref(directory).split("?")[1];
  return `${base}&annuaire=1${filters ? `&${filters}` : ""}`;
}
