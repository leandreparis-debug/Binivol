import type { RawParams } from "@/lib/directoryFilters";
import { JOURNAL_FIELD_ID } from "@/lib/personTabs";
import type { TraineeFilter } from "@/server/services/trainees";

/** Addresses of the trainees: their list and their page. Pure and client-safe. */
const PATH = "/parcours/stagiaires";

const STEPS: Record<string, TraineeFilter> = {
  tronc: "MODULES",
  materiel: "GEAR",
  poste: "POST",
  pse: "PSE",
};

export interface TraineesQuery {
  filter: TraineeFilter | null;
  /** The suspended and inactive ones instead of the others. */
  withdrawn: boolean;
}

export function parseTraineesQuery(raw: RawParams): TraineesQuery {
  const step = [raw.etape].flat()[0] ?? "";
  return {
    filter: Object.hasOwn(STEPS, step) ? (STEPS[step] ?? null) : null,
    withdrawn: [raw.retrait].flat()[0] === "1",
  };
}

export function traineesHref({ filter, withdrawn }: TraineesQuery): string {
  const out = new URLSearchParams();
  const step = Object.entries(STEPS).find(([, f]) => f === filter)?.[0];
  if (step) out.set("etape", step);
  if (withdrawn) out.set("retrait", "1");
  return out.size > 0 ? `${PATH}?${out.toString()}` : PATH;
}

const PLACES = {
  pse: "#pse",
  journal: "?onglet=journal",
  write: `?onglet=journal#${JOURNAL_FIELD_ID}`,
  wholeJournal: "?onglet=journal&journal=tout",
} as const;

export const traineeHref = (ref: string, place?: keyof typeof PLACES) =>
  `${PATH}/${ref}${place ? PLACES[place] : ""}`;
