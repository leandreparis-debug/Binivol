// @vitest-environment node
import { describe, expect, it } from "vitest";
import { collectUiTexts, uiSourceFiles, uiTextsOf, type UiText } from "../uiTexts";

/*
 * Every responsible has the same rights; a « fonction » only routes alerts and
 * reminders. A text shown to the users never speaks of « profil », nor of
 * something kept for a function.
 */

const FORBIDDEN: readonly RegExp[] = [
  /(?<!\p{L})profils?(?!\p{L})/iu,
  /réservée?s? à TOPAZE/iu,
  /TOPAZE seule?(?!\p{L})/iu,
  /(?<!\p{L})(ton|tes) périmètres?(?!\p{L})/iu,
  /relève(nt)? (pas )?de (tes|ton|ta)(?!\p{L})/iu,
];

/**
 * « Profil » is also the name of a step of the candidate's online file
 * (profession, skills, languages): its title, its key, its guide. Nothing else.
 */
const DOSSIER_STEP: readonly { file: string; text: string }[] = [
  { file: "src/lib/dossierSchema.ts", text: "Profil" },
  { file: "src/lib/dossierSchema.ts", text: "profil" },
  { file: "src/components/dossier/DossierForm.tsx", text: "profil" },
  { file: "src/components/dossier/steps.tsx", text: "profil" },
  { file: "src/app/(app)/benevoles/[ref]/dossier/DossierReview.tsx", text: "Profil" },
  { file: "src/server/dossier/compare.ts", text: "Profil" },
  {
    file: "docs/guides/candidat.md",
    text: "profil, pièces jointes, puis relecture. L'enregistrement est automatique et il peut revenir plus",
  },
];

const isDossierStep = (t: UiText) =>
  DOSSIER_STEP.some((e) => e.file === t.file && e.text === t.text);
const isForbidden = (text: string) => FORBIDDEN.some((pattern) => pattern.test(text));

// The images of the guides are not shown in the app (`parseGuide`).
// Under src, only the code speaks to the users (its README is for developers).
const texts = collectUiTexts([
  ...["src", "prisma/seed"].flatMap(uiSourceFiles).filter((file) => !file.endsWith(".md")),
  ...uiSourceFiles("docs/guides"),
]).filter((t) => !(t.file.endsWith(".md") && t.text.startsWith("![")));

/*
 * A date of a training has no number of places, hence no waiting list: it is
 * never « complète » (ADR-075). « Session » is the word of the database; the
 * users read « date ».
 */
const DATES: readonly RegExp[] = [
  /(?<!\p{L})places(?!\p{L})/iu,
  /listes? d.attente/iu,
  /(date|session|formation)s? (est |sont )?complète/iu,
  // Not in an address nor in a code (« /formations/sessions/… », « DUPLICATE_SESSION »).
  /(?<![\p{L}_/])sessions?(?![\p{L}_/])/iu,
];
const DATE_FILES = [
  "src/app/(app)/formations/",
  "src/server/warnings.ts",
  "src/lib/labels.ts",
  "src/lib/status.ts",
  "src/server/alerts/rules.ts",
  "src/server/parameters.ts",
  "src/server/services/dashboard.ts",
  "src/server/mail/automatedTexts.ts",
];
const SIGNED_IN = { file: "src/lib/labels.ts", text: "Session du responsable" };

describe("texts shown to the users: dates without places", () => {
  const wrong = texts.filter(
    (t) =>
      DATE_FILES.some((start) => t.file.startsWith(start)) &&
      DATES.some((pattern) => pattern.test(t.text)),
  );
  const isSignedIn = (t: UiText) => t.file === SIGNED_IN.file && t.text === SIGNED_IN.text;

  it("no screen speaks of places, of a waiting list, nor of a session", () => {
    expect(
      wrong.filter((t) => !isSignedIn(t)).map((t) => `${t.file}:${String(t.line)} ${t.text}`),
    ).toEqual([]);
  });

  it("a new text is caught", () => {
    const caught = ["Nouvelle session", "3 places", "En liste d'attente", "La date est complète"];
    const free = ["Sur place", "/formations/sessions/…", "DUPLICATE_SESSION", "La liste complète"];
    const isWrong = (text: string) => DATES.some((pattern) => pattern.test(text));
    expect([caught.every(isWrong), free.some(isWrong)]).toEqual([true, false]);
  });

  it("the exception, about a signature made while signed in, is still in use", () => {
    expect(wrong.filter(isSignedIn)).toHaveLength(1);
  });
});

describe("texts shown to the users: functions, never profiles", () => {
  it("no screen says « profil », « réservé à TOPAZE » nor « ton périmètre »", () => {
    expect(
      texts
        .filter((t) => isForbidden(t.text) && !isDossierStep(t))
        .map((t) => `${t.file}:${String(t.line)} ${t.text}`),
    ).toEqual([]);
  });

  it("every exception is still in use", () => {
    expect(
      DOSSIER_STEP.filter((e) => !texts.some((t) => t.file === e.file && t.text === e.text)),
    ).toEqual([]);
  });

  it("a new text is caught, even in a file which has an exception", () => {
    const source = [
      'const a = "Tes profils ne le permettent pas.";',
      "const b = `Réservé à TOPAZE : ${name}`;",
      "const c = <p>Cette personne ne relève pas de\n  tes fonctions.</p>;",
      'const d = "Hors de ton périmètre.";',
      'const e = "Un profileur, updateProfilesAction, profile";',
    ].join("\n");
    const found = uiTextsOf("src/lib/dossierSchema.ts", source)
      .concat(uiTextsOf("example.tsx", source))
      .filter((t) => isForbidden(t.text) && !isDossierStep(t));
    expect(new Set(found.filter((t) => t.file === "example.tsx").map((t) => t.line))).toEqual(
      new Set([1, 2, 3, 5]),
    );
    expect(found.some((t) => t.file === "src/lib/dossierSchema.ts")).toBe(true);
  });
});
