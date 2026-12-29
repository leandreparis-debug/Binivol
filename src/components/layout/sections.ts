import type { PolicyAction } from "@/lib/actions";

/**
 * The five sections of the menu and the pages filed under each. Client-safe:
 * the server filters with `allowedSections`, the menu locates the open page
 * with `sectionOf`.
 */
export type SectionKey = "aujourdhui" | "benevoles" | "parcours" | "formations" | "chiffres";

/** "alerts": access given by canSeeAlerts(actor), which combines several actions. */
export type SectionAccess = PolicyAction | "alerts" | null;

export interface SectionPage {
  href: string;
  label: string;
  access: SectionAccess;
  /** The tab is current on this URL only, not on its sub-routes. */
  exact?: boolean;
  /** Other addresses, with their sub-routes, where this tab is current. */
  also?: readonly string[];
}

export interface Section {
  key: SectionKey;
  label: string;
  pages: readonly SectionPage[];
  /** Routes of the section which are not one of its tabs. */
  prefixes?: readonly string[];
  /** The layout of the section draws its tabs, with a number in each: `SectionNav` leaves them out. */
  ownTabs?: boolean;
}

export interface AllowedSection {
  key: SectionKey;
  label: string;
  href: string;
  pages: { href: string; label: string; exact?: boolean; also?: readonly string[] }[];
}

export const SECTIONS: readonly Section[] = [
  {
    key: "aujourdhui",
    label: "Aujourd'hui",
    pages: [
      { href: "/", label: "En bref", access: null, exact: true },
      { href: "/a-faire", label: "Ma liste", access: "todo.read", exact: true },
      { href: "/a-faire/confiees", label: "Confiées", access: "todo.read" },
      { href: "/a-faire/projets", label: "Projets", access: "todo.read" },
      { href: "/rappels", label: "Rappels", access: "notification.readOwn" },
      { href: "/alertes", label: "Alertes", access: "alerts" },
    ],
  },
  {
    key: "benevoles",
    label: "Bénévoles",
    pages: [
      { href: "/benevoles", label: "Annuaire", access: "person.directory.read" },
      { href: "/benevoles/suivi", label: "Suivi", access: "followUp.manage" },
      { href: "/benevoles/competences", label: "Compétences", access: "training.read" },
      { href: "/benevoles/missions", label: "Missions", access: "mission.manage" },
    ],
  },
  {
    key: "parcours",
    label: "Parcours",
    ownTabs: true,
    pages: [
      { href: "/parcours/candidats", label: "Candidats", access: "candidacy.manage" },
      // The rights on the trainees come with their page (`trainee.manage`).
      { href: "/parcours/stagiaires", label: "Stagiaires", access: "candidacy.manage" },
    ],
  },
  {
    key: "formations",
    label: "Formations",
    pages: [
      {
        href: "/formations",
        label: "Inscriptions",
        access: "trainingSession.manage",
        exact: true,
        // The page of a date.
        also: ["/formations/sessions"],
      },
      { href: "/formations/a-inscrire", label: "À inscrire", access: "trainingSession.manage" },
      { href: "/formations/referentiel", label: "Référentiel", access: "reference.manage" },
    ],
    prefixes: ["/formations"],
  },
  {
    key: "chiffres",
    label: "Chiffres",
    pages: [
      { href: "/chiffres", label: "Effectifs", access: null },
      { href: "/chiffres/activite", label: "Activité", access: "mission.manage" },
    ],
  },
];

/** Serializable: passed from the server to client components. A section without any allowed page is left out. */
export function allowedSections(
  allows: (access: Exclude<SectionAccess, null>) => boolean,
): AllowedSection[] {
  return SECTIONS.flatMap(({ key, label, pages }) => {
    const allowed = pages
      .filter((page) => page.access === null || allows(page.access))
      .map(({ href, label, exact, also }) => ({
        href,
        label,
        ...(exact && { exact }),
        ...(also && { also }),
      }));
    const [first] = allowed;
    return first ? [{ key, label, href: first.href, pages: allowed }] : [];
  });
}

const ROUTES = SECTIONS.flatMap(({ key, pages, prefixes = [] }) =>
  [...pages.map((page) => page.href), ...prefixes].map((prefix) => ({ key, prefix })),
);

/** Longest prefix, on whole segments; "/" matches itself only; null outside the sections. */
export function sectionOf(pathname: string): SectionKey | null {
  const [match] = ROUTES.filter(
    ({ prefix }) => pathname === prefix || (prefix !== "/" && pathname.startsWith(`${prefix}/`)),
  ).sort((a, b) => b.prefix.length - a.prefix.length);
  return match?.key ?? null;
}

/** Spoken meaning of a menu badge (Aujourd'hui: tasks; Parcours: late follow-ups). */
export function badgeLabel(key: SectionKey, count: number): string {
  const s = count > 1 ? "s" : "";
  return key === "aujourdhui"
    ? `${String(count)} tâche${s} en retard ou du jour`
    : `${String(count)} relance${s} en retard`;
}
