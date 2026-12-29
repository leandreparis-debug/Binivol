import { readdirSync } from "node:fs";
import path from "node:path";
import { canSome } from "@/server/policy/can";
import { allowedSections, SECTIONS, sectionOf, type SectionAccess } from "../sections";

/** Grants exactly the listed accesses. */
const only =
  (...granted: Exclude<SectionAccess, null>[]) =>
  (access: Exclude<SectionAccess, null>) =>
    granted.includes(access);

/** URLs served by the signed-in app: route groups, in parentheses, are not part of them. */
function appRoutes(): string[] {
  const root = path.resolve(process.cwd(), "src/app/(app)");
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "page.tsx")
    .map((file) => {
      const segments = path.dirname(file).split(path.sep);
      return `/${segments.filter((s) => s !== "." && !/^\(.*\)$/.test(s)).join("/")}`;
    });
}

it.each([
  ["/", "aujourdhui"],
  ["/a-faire/projets/42", "aujourdhui"],
  ["/alertes", "aujourdhui"],
  ["/benevoles/AB12", "benevoles"],
  ["/candidats/suivi", "benevoles"],
  ["/formations/matrice", "benevoles"],
  ["/candidats", "parcours"],
  ["/candidats/AB12", "parcours"],
  ["/formations", "formations"],
  ["/formations/sessions/7", "formations"],
  ["/chiffres", "chiffres"],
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
  const withoutCandidacy = allowedSections((access) => access !== "candidacy.manage").map(
    (s) => s.key,
  );
  const trainingReadOnly = allowedSections(only("training.read")).map((s) => s.key);

  expect(withoutCandidacy).not.toContain("parcours");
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

it("every page exists", () => {
  const routes = appRoutes();
  const hrefs = SECTIONS.flatMap((s) => s.pages.map((p) => p.href));

  expect(hrefs.filter((href) => !routes.includes(href))).toEqual([]);
});
