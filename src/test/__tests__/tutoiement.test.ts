// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ACTIVITY_OPTIONS } from "@/lib/dossierForms";
import { dossierDraftSchema } from "@/lib/dossierSchema";
import { collectUiTexts, uiSourceFiles, uiTextsOf, type UiText } from "../uiTexts";

/** « vous », its possessives, and the verb forms that go with it (-ez, -îtes, -âtes, irregular). */
const VOUS =
  /(?<!\p{L})(vous|votre|vos|vôtres?|êtes|faites|dites|\p{L}+[îâ]tes|\p{L}{2,}ez)(?!\p{L})/iu;
const NOT_VERBS = /^(chez|assez|nez|rendez-vous|boîtes)$/i;
/** « faites » as a participle, not the verb: this exact phrase, nothing wider. */
const PARTICIPLES = /(?<!\p{L})tâches faites(?!\p{L})/giu;
/** The imperative; « rendez-vous » alone, or « sur place », is the noun. */
const GO_TO = /(?<!\p{L})rendez-vous sur(?!\p{L}| place)/iu;
const WORDS = /\p{L}+(?:-\p{L}+)*/gu;

const REMOVED_ACTIVITY = /action sociale|solidarit|maraude/i;

/**
 * Sentences copied word for word from an official Red Cross document, each
 * with its reason. Nothing else goes here: our own sentences say « tu ».
 * Empty today: the official wording only lives in the PDF forms of
 * `assets/modeles/`, never in the code.
 */
const OFFICIAL_TEXTS: readonly { text: string; reason: string }[] = [];

/**
 * TEMPORARY, to remove once the branches of the redesign are merged: these two
 * folders are being rewritten elsewhere, their texts are fixed there.
 */
const FOLDERS_REWRITTEN_ELSEWHERE = ["src/components/ui/", "src/components/layout/"];

/** Writes a fictitious copy of the legacy workbook, with its old labels on purpose. */
const FIXTURE_GENERATOR = "scripts/make-fixture-classeur.ts";

const texts = collectUiTexts(
  ["src", "prisma/seed", "scripts", "docs/guides"]
    .flatMap(uiSourceFiles)
    .filter((file) => file !== FIXTURE_GENERATOR),
).filter((t) => !FOLDERS_REWRITTEN_ELSEWHERE.some((folder) => t.file.startsWith(folder)));

/** The words left once those that only look like a « vous » form are taken out. */
const withoutLookalikes = (text: string) =>
  text.replace(PARTICIPLES, "").replace(WORDS, (word) => (NOT_VERBS.test(word) ? "" : word));

const saysVous = (text: string) => GO_TO.test(text) || VOUS.test(withoutLookalikes(text));
const where = (t: UiText) => `${t.file}:${String(t.line)} ${t.text}`;

describe("texts shown to the users", () => {
  it("collects strings, templates and JSX text, not comments", () => {
    const source = [
      'import { a } from "./vous";',
      "// Vous, en commentaire",
      'const one = "Une chaîne";',
      "const two = `Bonjour ${name}, bienvenue`;",
      "const three = (",
      "  <p>",
      "    Un texte sur",
      "    deux lignes",
      "  </p>",
      ");",
    ].join("\n");
    expect(uiTextsOf("example.tsx", source)).toEqual([
      { file: "example.tsx", line: 3, text: "Une chaîne" },
      { file: "example.tsx", line: 4, text: "Bonjour …, bienvenue" },
      { file: "example.tsx", line: 7, text: "Un texte sur deux lignes" },
    ]);
  });

  it("reads the application, the seed and the guides", () => {
    for (const folder of ["src/app/", "src/server/", "prisma/seed/", "scripts/", "docs/guides/"]) {
      expect(texts.some((t) => t.file.startsWith(folder))).toBe(true);
    }
  });

  it("tells a « vous » form from a word that looks like one", () => {
    for (const text of [
      "Réessayez.",
      "Êtes-vous là ?",
      "votre liste",
      "Connectez-vous",
      "Faites une copie",
      "Dites-le au DLUS",
      "Partîtes",
      "Allâtes",
      "Rendez-vous sur la fiche",
    ]) {
      expect(saysVous(text)).toBe(true);
    }
    for (const text of [
      "Rendez-vous chez toi",
      "Rendez-vous sur place",
      "3 / 5 tâches faites",
      "Des boîtes",
      "C'est assez",
      "Réessaie.",
      "ta liste",
      "12 requêtes",
    ]) {
      expect(saysVous(text)).toBe(false);
    }
  });

  it("never says « vous » to a user", () => {
    const official = new Set(OFFICIAL_TEXTS.map((o) => o.text));
    expect(texts.filter((t) => saysVous(t.text) && !official.has(t.text)).map(where)).toEqual([]);
  });

  it("keeps official wording only where it is official", () => {
    const present = new Set(texts.map((t) => t.text));
    expect(OFFICIAL_TEXTS.filter((o) => !present.has(o.text) || o.reason === "")).toEqual([]);
  });

  it("does not offer or name the removed activity", () => {
    expect(texts.filter((t) => REMOVED_ACTIVITY.test(t.text)).map(where)).toEqual([]);
  });

  it("still parses a draft holding a removed activity", () => {
    const old = "Action sociale (maraudes, aide alimentaire)";
    expect(ACTIVITY_OPTIONS).not.toContain(old);
    const draft = { crf: { activities: [old, "Logistique"] } };
    expect(dossierDraftSchema.parse(draft)).toEqual(draft);
  });
});
