import { canSome } from "@/server/policy/can";
import { ALL_PROFILES } from "@/server/policy/matrix";
import { allowedSections, badgeLabel, SECTIONS, sectionOf, type SectionAccess } from "../sections";
import { appRoutes } from "./appRoutes";

/** Grants exactly the listed accesses. */
const only =
  (...granted: Exclude<SectionAccess, null>[]) =>
  (access: Exclude<SectionAccess, null>) =>
    granted.includes(access);

it.each([
  ["/", "aujourdhui"],
  ["/confiees", "aujourdhui"],
  ["/projets/42", "aujourdhui"],
  ["/benevoles/AB12", "benevoles"],
  ["/benevoles/missions/AB12", "benevoles"],
  ["/benevoles/suivi", "benevoles"],
  ["/benevoles/competences", "benevoles"],
  ["/parcours/candidats", "parcours"],
  ["/parcours/stagiaires/AB12", "parcours"],
  ["/formations", "formations"],
  ["/formations/sessions/7", "formations"],
  ["/chiffres", "chiffres"],
  ["/chiffres/activite/liste", "chiffres"],
  ["/admin/comptes", null],
  ["/moi", null],
  ["/benevoles-x", null],
])("%s → %s", (pathname, key) => {
  expect(sectionOf(pathname)).toBe(key);
});

it("opens the first allowed page of a section", () => {
  const formations = allowedSections(only("reference.manage")).find((s) => s.key === "formations");

  expect(formations).toEqual({
    key: "formations",
    label: "Formations",
    href: "/formations/referentiel",
    pages: [{ href: "/formations/referentiel", label: "Référentiel" }],
  });
});

it("hides a section without any allowed page", () => {
  const withoutParcours = allowedSections(
    (access) => access !== "candidacy.manage" && access !== "trainee.manage",
  ).map((s) => s.key);
  const trainingReadOnly = allowedSections(only("training.read")).map((s) => s.key);

  expect(withoutParcours).not.toContain("parcours");
  expect(trainingReadOnly).not.toContain("formations");
});

it("shows five sections to TOPAZE, in order", () => {
  const topaze = { profiles: new Set(["TOPAZE"] as const) };
  const sections = allowedSections((access) => access === "alerts" || canSome(topaze, access));

  expect(sections.map((s) => s.label)).toEqual([
    "Aujourd'hui",
    "Bénévoles",
    "Parcours",
    "Formations",
    "Chiffres",
  ]);
});

it("files three pages under Formations", () => {
  const formations = allowedSections(() => true).find((s) => s.key === "formations");

  expect(formations?.pages.map((p) => p.label)).toEqual([
    "Inscriptions",
    "À inscrire",
    "Référentiel",
  ]);
  expect(formations?.href).toBe("/formations");
});

it("files three pages under Aujourd'hui, « Ma liste » on its own address only", () => {
  const today = allowedSections(() => true).find((s) => s.key === "aujourdhui");

  expect(today?.pages).toEqual([
    { href: "/", label: "Ma liste", exact: true },
    { href: "/confiees", label: "Confiées" },
    { href: "/projets", label: "Projets" },
  ]);
});

it("files the candidates and the trainees under Parcours", () => {
  const parcours = allowedSections(() => true).find((s) => s.key === "parcours");

  expect(parcours?.pages).toEqual([
    { href: "/parcours/candidats", label: "Candidats" },
    { href: "/parcours/stagiaires", label: "Stagiaires" },
  ]);
  expect(parcours?.href).toBe("/parcours/candidats");
});

it("files four pages under Bénévoles", () => {
  const benevoles = allowedSections(() => true).find((s) => s.key === "benevoles");

  expect(benevoles?.pages).toEqual([
    { href: "/benevoles", label: "Annuaire" },
    { href: "/benevoles/suivi", label: "Suivi" },
    { href: "/benevoles/competences", label: "Compétences" },
    { href: "/benevoles/missions", label: "Missions" },
  ]);
});

it("every page exists", () => {
  const routes = appRoutes();
  const hrefs = SECTIONS.flatMap((s) => s.pages.map((p) => p.href));

  expect(hrefs.filter((href) => !routes.includes(href))).toEqual([]);
});

it("asks for each page the access that the page itself checks", () => {
  const access = Object.fromEntries(
    SECTIONS.flatMap((s) => s.pages.map((p) => [p.href, p.access] as const)),
  );

  expect(access).toEqual({
    "/": "todo.read",
    "/confiees": "todo.read",
    "/projets": "todo.read",
    "/benevoles": "person.directory.read",
    "/benevoles/suivi": "followUp.manage",
    "/benevoles/competences": "training.read",
    "/benevoles/missions": "mission.manage",
    "/parcours/candidats": "candidacy.manage",
    "/parcours/stagiaires": "trainee.manage",
    "/formations": "trainingSession.manage",
    "/formations/a-inscrire": "trainingSession.manage",
    "/formations/referentiel": "reference.manage",
    "/chiffres": null,
    "/chiffres/activite": "mission.manage",
  });
});

// The layout of /formations asks for training.read before the page asks for its own action.
it.each(["trainingSession.manage", "reference.manage"] as const)(
  "every profile holding %s also holds training.read",
  (action) => {
    const holders = ALL_PROFILES.filter((p) => canSome({ profiles: new Set([p]) }, action));

    expect(holders).not.toEqual([]);
    expect(holders.filter((p) => !canSome({ profiles: new Set([p]) }, "training.read"))).toEqual(
      [],
    );
  },
);

it("says what a badge counts", () => {
  expect(badgeLabel("aujourdhui", 1)).toBe("1 chose en retard");
  expect(badgeLabel("aujourdhui", 3)).toBe("3 choses en retard");
  expect(badgeLabel("parcours", 1)).toBe("1 relance en retard");
  expect(badgeLabel("parcours", 3)).toBe("3 relances en retard");
});
