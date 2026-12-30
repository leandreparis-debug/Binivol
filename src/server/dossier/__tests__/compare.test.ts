// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { DossierDraft } from "@/lib/dossierSchema";
import {
  buildComparison,
  EMERGENCY_KEYS,
  PERSON_KEYS,
  SENSITIVE_KEYS,
  type CurrentValues,
} from "../compare";

const empty = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, null])) as Record<K, string | null>;

function current(overrides: Partial<CurrentValues["person"]> = {}): CurrentValues {
  return {
    person: { ...empty(PERSON_KEYS), firstName: "Camille", lastName: "Exemple", ...overrides },
    sensitive: empty(SENSITIVE_KEYS),
    emergency: empty(EMERGENCY_KEYS),
    lists: { skills: [], languages: ["Anglais"], licenses: [], diplomas: [], activities: [] },
  };
}

const draft: DossierDraft = {
  identity: { civility: "MME", firstName: "Camille", lastName: "EXEMPLE", birthDate: "1995-04-12" },
  contact: { phone: "0639980001", city: "Versailles" },
  crf: { hasNivol: true, nivol: "00012345678A", hasCrfEmail: true, crfEmail: "c@croix-rouge.fr" },
  profile: { languages: [{ label: "Anglais", level: "FLUENT" }] },
};

describe("dossier review table", () => {
  const rows = buildComparison(draft, current(), { nivolHolder: "Dominique Exemple (P-00012)" });
  const row = (key: string) => rows.find((r) => r.key === key);

  it("checks by default the fields empty on the page", () => {
    expect(row("birthDate")).toMatchObject({
      current: null,
      proposed: "12/04/1995",
      differs: true,
      defaultChecked: true,
      reportable: true,
      target: "sensitive",
    });
    expect(row("phone")?.proposed).toBe("06 39 98 00 01");
  });

  it("compares without case, accents or spaces, and never checks a filled field by default", () => {
    expect(row("lastName")).toMatchObject({ differs: false, defaultChecked: false });
    const changed = buildComparison(draft, current({ lastName: "Autre" }));
    expect(changed.find((r) => r.key === "lastName")).toMatchObject({
      differs: true,
      defaultChecked: false,
    });
  });

  it("never offers the declared NIVOL nor the CRF e-mail to report, and warns on a taken NIVOL", () => {
    expect(row("nivol")).toMatchObject({
      reportable: false,
      target: "info",
      warning: "Ce NIVOL est déjà attribué à Dominique Exemple (P-00012).",
    });
    expect(row("crfEmail")).toMatchObject({ reportable: false, target: "info" });
    expect(rows.filter((r) => r.target === "info").every((r) => !r.reportable)).toBe(true);
  });

  it("the work contacts of an older dossier are not shown to report", () => {
    const contact = { ...draft.contact, proPhone: "0639980004", proEmail: "pro@exemple.test" };
    expect(buildComparison({ ...draft, contact }, current())).toEqual(
      buildComparison(draft, current()),
    );
  });

  it("shows the levels of the lists", () => {
    expect(row("languages")).toMatchObject({ current: "Anglais", proposed: "Anglais (Courant)" });
  });

  it("the old and the new label of an activity are not a difference", () => {
    const activities = (held: string[], sent: string[]) => {
      const now = current();
      now.lists.activities = held;
      return buildComparison({ crf: { activities: sent } }, now).find(
        (r) => r.key === "activities",
      );
    };
    // Each side is still shown as it was written.
    expect(activities(["Formation grand public"], ["Formation"])).toMatchObject({
      current: "Formation grand public",
      proposed: "Formation",
      differs: false,
    });
    expect(activities(["Secourisme"], ["Secours"])?.differs).toBe(false);
    expect(activities(["Urgence et réponse aux crises"], ["Urgence"])?.differs).toBe(false);
    expect(activities(["Secourisme"], ["Secourisme (postes de secours)"])?.differs).toBe(false);
    expect(
      activities(["Formation grand public"], ["Formation du public", "Logistique"])?.differs,
    ).toBe(true);
  });

  it("two activities now under « Autre » stay two activities", () => {
    const now = current();
    now.lists.activities = ["Logistique"];
    const rows = buildComparison({ crf: { activities: ["Communication"] } }, now);
    expect(rows.find((r) => r.key === "activities")?.differs).toBe(true);
  });

  it("a volunteer without a NIVOL: to complete, unless the page has it", () => {
    const sent = { crf: { alreadyVolunteer: true } };
    const nivolRow = (options: Parameters<typeof buildComparison>[2]) =>
      buildComparison(sent, current(), options).find((r) => r.key === "nivol");
    expect(nivolRow({})).toMatchObject({
      proposed: null,
      reportable: false,
      warning: "NIVOL à compléter : demande-le à la personne.",
    });
    expect(nivolRow({ pageHasNivol: true })).toBeUndefined();
    const newcomer = buildComparison({ crf: { alreadyVolunteer: false } }, current());
    expect(newcomer.find((r) => r.key === "nivol")).toBeUndefined();
  });

  it("a declared NIVOL of a wrong form is to be checked, as it was typed", () => {
    const sent = { crf: { hasNivol: true, nivol: "000 1234" } };
    const at = (options: Parameters<typeof buildComparison>[2]) =>
      buildComparison(sent, current(), options).find((r) => r.key === "nivol");
    expect(at({})).toMatchObject({
      proposed: "000 1234",
      reportable: false,
      warning: "NIVOL à vérifier : il a 11 chiffres et une lettre.",
    });
    expect(at({ pageHasNivol: true })?.warning).toBeUndefined();
    expect(row("nivol")?.warning).not.toMatch(/vérifier/);
  });

  describe("« Nom » is the name at birth since version 5", () => {
    const names = (
      sent: string,
      page: Partial<CurrentValues["person"]>,
      schemaVersion: number | undefined = 5,
    ) => {
      const table = buildComparison({ identity: { lastName: sent } }, current(page), {
        schemaVersion,
      });
      const at = (key: string) => table.find((r) => r.key === key);
      return { lastName: at("lastName"), birthName: at("birthName") };
    };

    it("another name than the page's: proposed as name at birth, the page keeps its name", () => {
      const { lastName, birthName } = names("DURAND", { lastName: "MARTIN" });
      expect(birthName).toMatchObject({
        current: null,
        proposed: "DURAND",
        defaultChecked: true,
        reportable: true,
        warning: "« Nom » reste MARTIN sur la fiche. S'il est faux, corrige-le là-bas.",
      });
      expect(lastName).toMatchObject({ current: "MARTIN", proposed: null, reportable: false });
    });

    it("the same name: nothing at birth to add", () => {
      const { lastName, birthName } = names("Dürand", { lastName: "DURAND" });
      expect(lastName).toMatchObject({ proposed: "Dürand", differs: false });
      expect(birthName).toMatchObject({ proposed: null });
    });

    it("a name at birth already on the page is what is compared", () => {
      const page = { lastName: "MARTIN", birthName: "DURAND" };
      expect(names("Durand", page).birthName).toMatchObject({ differs: false });
      expect(names("Durand", page).birthName?.warning).toBeUndefined();
      expect(names("Martin", page).birthName).toMatchObject({
        proposed: "Martin",
        differs: true,
        defaultChecked: false,
      });
    });

    it("the usage name of the page typed by mistake is not ticked", () => {
      const page = { lastName: "DURAND", usageName: "MARTIN" };
      expect(names("Martin", page).birthName).toMatchObject({
        differs: true,
        defaultChecked: false,
      });
    });

    it.each([4, undefined])("an older dossier (%s) as before", (version) => {
      const { lastName, birthName } = names("DURAND", { lastName: "MARTIN" }, version ?? 0);
      expect(lastName).toMatchObject({ proposed: "DURAND", differs: true, reportable: true });
      expect(birthName).toMatchObject({ proposed: null });
    });
  });

  it("the licence: its categories to report, « Non » for information", () => {
    const at = (profile: DossierDraft["profile"], key: string) =>
      buildComparison({ profile }, current()).find((r) => r.key === key);
    expect(at({ hasLicense: true, licenses: ["B"] }, "licenses")).toMatchObject({
      proposed: "B",
      defaultChecked: true,
    });
    expect(at({ hasLicense: true, licenses: ["B"] }, "hasLicense")).toBeUndefined();
    expect(at({ hasLicense: false }, "hasLicense")).toMatchObject({
      label: "Permis de conduire",
      proposed: "Non",
      reportable: false,
    });
  });

  it("does not offer a field the dossier leaves empty", () => {
    expect(row("street")).toMatchObject({ proposed: null, reportable: false, differs: false });
  });
});
