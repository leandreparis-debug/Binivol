import { directoryHref, type DirectoryQuery } from "@/lib/directoryFilters";

/** The CSV of a query, or of the people chosen in it. */
export function directoryExportHref(query: DirectoryQuery, refs?: readonly string[]): string {
  const filters = directoryHref(query).split("?")[1];
  const params = [filters, refs && `personnes=${refs.join(",")}`].filter(Boolean).join("&");
  return `/api/exports/annuaire${params ? `?${params}` : ""}`;
}
