import { z } from "zod";
import { ReferenceCategory } from "@/generated/prisma/enums";
import { DEFAULT_INDICATORS, type DashboardIndicator } from "./indicators";
import { PERSON_STATUS_LABELS } from "./labels";

/**
 * The address of the directory (`/benevoles`): reading it, writing it back,
 * and saying its filters in words. Pure and client-safe. Unknown or malformed
 * values are ignored. The conditions themselves are in SQL
 * (`src/server/services/directory.ts`, `src/server/skillSql.ts`).
 */

export type RawParams = Record<string, string | string[] | undefined>;

const STATUSES = ["CANDIDATE", "ACTIVE", "PAUSED", "SUSPENDED", "INACTIVE", "LEFT"] as const;
const PERIMETERS = ["ACTION", "LASER", "FORMAT_GP"] as const;

/** « À recycler », « Secouristes », « Fiche à corriger », « Stagiaires »: one at a time. */
export const SHORTCUTS = ["recycler", "secouristes", "corriger", "stagiaires"] as const;
export type Shortcut = (typeof SHORTCUTS)[number];

const MAX_CODES = 10;

/** Skills chosen on one side (« avec » or « sans »). */
export interface SkillFilter {
  codes: string[];
  /** « avec »: one of them is enough. « sans »: without any of them. */
  any: boolean;
}

function first(raw: RawParams): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]),
  );
}

function skillCodes(raw: string | undefined): string[] {
  const codes = (raw ?? "")
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter((code) => /^[A-Z0-9_]{1,40}$/.test(code));
  return [...new Set(codes)].slice(0, MAX_CODES);
}

/** `avec`, `avecMode=une`, `sans`, `sansMode=aucune`; the former `qualification` is read as `avec`. */
export function parseSkillFilters(raw: Record<string, string | undefined>): {
  avec: SkillFilter;
  sans: SkillFilter;
} {
  const avec = skillCodes(raw.avec);
  return {
    avec: {
      codes: avec.length > 0 ? avec : skillCodes(raw.qualification),
      any: raw.avecMode === "une",
    },
    sans: { codes: skillCodes(raw.sans), any: raw.sansMode === "aucune" },
  };
}

const MAX_SELECTION = 50;

/**
 * `personnes=P-00001,P-00002`: the people chosen for an export. Null without
 * the parameter; a value without any reference is an empty selection.
 */
export function parseSelection(raw: string | null): string[] | null {
  if (raw === null) return null;
  const refs = raw
    .split(",")
    .map((ref) => ref.trim().toUpperCase())
    .filter((ref) => /^P-\d{1,10}$/.test(ref));
  return [...new Set(refs)].slice(0, MAX_SELECTION);
}

const text = z.string().optional();

const csv = <T extends string>(values: readonly [T, ...T[]]) =>
  text.transform((raw) => {
    const allowed = new Set<string>(values);
    const found = (raw ?? "").split(",").map((v) => v.trim().toUpperCase());
    return [...new Set(found)].filter((v): v is T => allowed.has(v));
  });

const flag = text.transform((v) => v === "1" || v === "oui");

/** One of these values, or null. */
const choice = <T extends string>(values: readonly [T, ...T[]]) =>
  text.transform((raw) => values.find((v) => v === raw) ?? null);

/** URL parameters of `/benevoles` (French names), validated. */
export const directoryQuerySchema = z
  .object({
    q: text.transform((v) => (v ?? "").slice(0, 100).trim()),
    statut: csv(STATUSES),
    perimetre: csv(PERIMETERS),
    avec: text,
    avecMode: text,
    qualification: text,
    sans: text,
    sansMode: text,
    echeance: choice(["proche", "expiree"]),
    /** An indicator of Chiffres (`DASHBOARD_INDICATORS` key). */
    indicateur: text.transform((v) => {
      const key = (v ?? "").trim().toUpperCase();
      return /^[A-Z0-9_]{2,30}$/.test(key) ? key : null;
    }),
    mineur: flag,
    formateur: flag,
    archives: flag,
    raccourci: choice(SHORTCUTS),
    /** `mission`: nobody seen first, then the oldest last mission. */
    tri: choice(["mission"]).transform((v) => v ?? ("nom" as const)),
    apres: text.transform((v) => (v && /^[a-z0-9_]{10,40}$/i.test(v) ? v : null)),
  })
  .transform(({ avec, avecMode, qualification, sans, sansMode, ...query }) => ({
    ...query,
    ...parseSkillFilters({ avec, avecMode, qualification, sans, sansMode }),
  }));

export type DirectoryQuery = z.infer<typeof directoryQuerySchema>;

/** Parses `searchParams` (first value of each key). */
export function parseDirectoryQuery(searchParams: RawParams): DirectoryQuery {
  return directoryQuerySchema.parse(first(searchParams));
}

/** True when the query has a filter other than the default statuses. */
export function hasFilters(query: DirectoryQuery): boolean {
  return query.q !== "" || query.raccourci !== null || activeFilters(query).length > 0;
}

/** An address with these parameters, the empty ones left out and the commas readable. */
function href(path: string, params: Record<string, string | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const query = search.toString().replaceAll("%2C", ",");
  return query ? `${path}?${query}` : path;
}

/** The address of a query, from its first page. */
export function directoryHref(query: DirectoryQuery): string {
  const { avec, sans } = query;
  return href("/benevoles", {
    q: query.q,
    statut: query.statut.join(","),
    perimetre: query.perimetre.join(","),
    avec: avec.codes.join(","),
    avecMode: avec.any && avec.codes.length > 1 ? "une" : null,
    sans: sans.codes.join(","),
    sansMode: sans.any && sans.codes.length > 1 ? "aucune" : null,
    echeance: query.echeance,
    indicateur: query.indicateur,
    mineur: query.mineur ? "1" : null,
    formateur: query.formateur ? "1" : null,
    archives: query.archives ? "1" : null,
    raccourci: query.raccourci,
    tri: query.tri === "mission" ? "mission" : null,
  });
}

/** « PSE, OPR et ECG » */
function enumerate(codes: readonly string[], word: string): string {
  if (codes.length < 2) return codes.join("");
  return `${codes.slice(0, -1).join(", ")} ${word} ${codes.at(-1) ?? ""}`;
}

export interface ActiveFilter {
  key: string;
  label: string;
  /** The same list without this filter. */
  removeHref: string;
}

/**
 * The filters in use, in words, each with the address that removes it. The
 * search and the shortcut are not in it: they have their own control.
 */
export function activeFilters(
  query: DirectoryQuery,
  indicators: readonly DashboardIndicator[] = DEFAULT_INDICATORS,
  /** How the skills read (`skillLabels`); the code otherwise. */
  names: Readonly<Record<string, string>> = {},
): ActiveFilter[] {
  const filters: ActiveFilter[] = [];
  const add = (key: string, label: string, without: Partial<DirectoryQuery>) => {
    filters.push({ key, label, removeHref: directoryHref({ ...query, ...without }) });
  };
  const none: SkillFilter = { codes: [], any: false };
  const { avec, sans } = query;
  const named = (codes: readonly string[]) => codes.map((code) => names[code] ?? code);
  for (const status of query.statut) {
    add(`statut-${status}`, PERSON_STATUS_LABELS[status], {
      statut: query.statut.filter((s) => s !== status),
    });
  }
  if (avec.codes.length > 0) {
    add("avec", `Avec ${enumerate(named(avec.codes), avec.any ? "ou" : "et")}`, { avec: none });
  }
  if (sans.codes.length > 0) {
    add("sans", `Sans ${enumerate(named(sans.codes), sans.any ? "ni" : "ou")}`, { sans: none });
  }
  for (const perimeter of query.perimetre) {
    add(`perimetre-${perimeter}`, `Périmètre ${perimeter.replace("_", " ")}`, {
      perimetre: query.perimetre.filter((p) => p !== perimeter),
    });
  }
  if (query.echeance) {
    add("echeance", query.echeance === "proche" ? "Échéance proche" : "Formation expirée", {
      echeance: null,
    });
  }
  if (query.indicateur) {
    const known = indicators.find((i) => i.key === query.indicateur);
    add("indicateur", known?.label ?? "Indicateur inconnu", { indicateur: null });
  }
  if (query.mineur) add("mineur", "Mineurs", { mineur: false });
  if (query.formateur) add("formateur", "Formateurs", { formateur: false });
  if (query.archives) {
    // Alone, it lists only them; with a status, it adds them.
    const label = query.statut.length > 0 ? "Avec les personnes archivées" : "Personnes archivées";
    add("archives", label, { archives: false });
  }
  return filters;
}

// ---------------------------------------------------------------------------
// Former addresses
// ---------------------------------------------------------------------------

/** `/formations/trouver?c1=&c2=&c3=&sans=&q=` */
export function findRedirect(raw: RawParams): string {
  const { c1, c2, c3, sans, q } = first(raw);
  const avec = [c1, c2, c3].filter(Boolean).join(",");
  return directoryHref(parseDirectoryQuery({ avec, sans, q }));
}

/** `/candidats/suivi?responsable=moi` */
export function followUpRedirect(raw: RawParams): string {
  const { responsable } = first(raw);
  return href("/benevoles/suivi", { responsable: responsable === "moi" ? "moi" : null });
}

/** `/formations/matrice?categorie=X` */
export function matrixRedirect(raw: RawParams): string {
  const { categorie } = first(raw);
  const known = Object.values(ReferenceCategory).find((c) => c === categorie);
  return href("/benevoles/competences", { vue: "tableau", categorie: known ?? null });
}
