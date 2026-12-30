import { ReferenceCategory } from "@/generated/prisma/enums";
import { directoryHref, parseDirectoryQuery } from "./directoryFilters";
import { oldTabPlace, personHref } from "./personTabs";
import {
  address,
  correctionsHref,
  correctionsQuery,
  pick,
  projectHref,
  type CorrectionFilters,
  type Query,
} from "./todayAddresses";

const CANDIDATE_FILTERS = [
  "responsable",
  "retard",
  "source",
  "abandons",
  "gaia",
  "etape",
  "relance",
];

/**
 * Every former address and where it leads now, kept for good: stored
 * notifications, e-mails and bookmarks lead there. Known parameters are kept,
 * the others dropped; never two redirects in a row. The page checks the access
 * first. Client-safe.
 */
export const OLD_ADDRESSES = {
  /** The figures of the former home; null without a period: it is « Aujourd'hui ». */
  "/": (query: Query) => {
    const period = pick(query, ["periode"]);
    return period.periode ? address("/chiffres", period) : null;
  },
  /** A list filtered by project becomes my tasks on the page of the project. */
  "/a-faire": (query: Query, actorId: string) => {
    const { projet, ...rest } = pick(query, ["projet", "tache", "personne"]);
    return projet ? projectHref(projet, { ...rest, membre: actorId }) : address("/", rest);
  },
  "/a-faire/confiees": (query: Query) => address("/confiees", pick(query, ["tache"])),
  "/a-faire/projets": (query: Query) => address("/projets", pick(query, ["tache"])),
  "/a-faire/projets/[id]": (query: Query, id: string) => projectHref(id, query),
  /** The reminders are in the bell, on every page. */
  "/rappels": () => "/",
  /** With a filter, the same alerts; without any (the digest), Ma liste. */
  "/alertes": (query: Query, parse: (raw: Record<string, string>) => CorrectionFilters) => {
    const { personne, ...filters } = pick(query, [
      "pour",
      "priorite",
      "regle",
      "responsable",
      "personne",
    ]);
    const raw = correctionsQuery({ ...filters, fiche: personne });
    return Object.keys(raw).length > 0 ? correctionsHref(parse(raw)) : "/";
  },
  /** In the order they came; the former `relance=1` is read as `retard=1`. */
  "/candidats": (query: Query) => {
    const names = Object.keys(query).filter((name) => CANDIDATE_FILTERS.includes(name));
    const { relance, ...known } = pick(query, names);
    return address("/parcours/candidats", { ...known, ...(relance === "1" && { retard: "1" }) });
  },
  "/candidats/suivi": (query: Query) => {
    const mine = pick(query, ["responsable"]).responsable === "moi";
    return address("/benevoles/suivi", mine ? { responsable: "moi" } : {});
  },
  /** « Trouver »: the directory, with the same skills. */
  "/formations/trouver": (query: Query) => {
    const { c1, c2, c3, sans, q } = pick(query, ["c1", "c2", "c3", "sans", "q"]);
    const avec = [c1, c2, c3].filter(Boolean).join(",");
    return directoryHref(parseDirectoryQuery({ avec, sans, q }));
  },
  /** The matrix: the table of « Compétences ». */
  "/formations/matrice": (query: Query) => {
    const { categorie } = pick(query, ["categorie"]);
    const known = Object.values(ReferenceCategory).find((c) => c === categorie);
    return address("/benevoles/competences", {
      vue: "tableau",
      ...(known && { categorie: known }),
    });
  },
  "/formations/sessions": (query: Query) => {
    const recent = pick(query, ["inscriptions"]).inscriptions === "recentes";
    return address("/formations", recent ? { inscriptions: "recentes" } : {});
  },
  /** « Saisie de groupe »: people are registered from a date. */
  "/formations/saisie": () => "/formations",
  "/formations/attente": () => "/formations/a-inscrire",
  /** The former tabs of a person; null for a present one. */
  "/benevoles/[ref]": (query: Query, ref: string) => {
    const place = oldTabPlace(pick(query, ["onglet"]).onglet ?? "");
    return place ? personHref(ref, place) : null;
  },
} as const;
