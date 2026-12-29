import { describe, expect, it } from "vitest";
import {
  activeFilters,
  directoryHref,
  findRedirect,
  followUpRedirect,
  hasFilters,
  matrixRedirect,
  parseDirectoryQuery,
  parseSelection,
  parseSkillFilters,
} from "@/lib/directoryFilters";

const labels = (raw: Record<string, string>) =>
  activeFilters(parseDirectoryQuery(raw)).map((f) => f.label);

describe("skill filters in the address", () => {
  it("reads several codes, once each, in capitals; the default modes are « all » and « one of them »", () => {
    expect(parseSkillFilters({ avec: "pse, OPR,PSE", sans: "ecg" })).toEqual({
      avec: { codes: ["PSE", "OPR"], any: false },
      sans: { codes: ["ECG"], any: false },
    });
  });

  it("reads the modes, and ignores unknown ones", () => {
    const codes = { avec: "PSE,OPR", sans: "ECG,CI" };
    const both = parseSkillFilters({ ...codes, avecMode: "une", sansMode: "aucune" });
    expect([both.avec.any, both.sans.any]).toEqual([true, true]);
    const unknown = parseSkillFilters({ ...codes, avecMode: "aucune", sansMode: "x" });
    expect([unknown.avec.any, unknown.sans.any]).toEqual([false, false]);
  });

  it("reads the former « qualification » as « avec », which wins when both are there", () => {
    expect(parseSkillFilters({ qualification: "pse" }).avec.codes).toEqual(["PSE"]);
    expect(parseSkillFilters({ qualification: "PSE", avec: "OPR" }).avec.codes).toEqual(["OPR"]);
    expect(parseSkillFilters({ qualification: "PSE", avec: "" }).avec.codes).toEqual(["PSE"]);
  });

  it("drops what is not a code and keeps 10 codes at most", () => {
    expect(parseSkillFilters({ avec: "x y,PSE;--,,OPR" }).avec.codes).toEqual(["OPR"]);
    const many = Array.from({ length: 14 }, (_, i) => `C${String(i)}`).join(",");
    expect(parseSkillFilters({ sans: many }).sans.codes).toHaveLength(10);
  });
});

describe("the query of the directory", () => {
  it("ignores unknown values and takes the first of a repeated parameter", () => {
    expect(
      parseDirectoryQuery({
        statut: "ACTIVE,NOPE,active",
        echeance: "demain",
        apres: "../x",
        raccourci: "candidats",
        tri: "age",
        avec: ["PSE", "OPR"],
      }),
    ).toMatchObject({
      statut: ["ACTIVE"],
      echeance: null,
      apres: null,
      raccourci: null,
      tri: "nom",
      avec: { codes: ["PSE"], any: false },
    });
    expect(parseDirectoryQuery({ raccourci: "stagiaires" }).raccourci).toBe("stagiaires");
    expect(parseDirectoryQuery({ raccourci: "recycler", tri: "mission" })).toMatchObject({
      raccourci: "recycler",
      tri: "mission",
    });
  });

  it("counts as filtered with any filter or shortcut, not with a sort or a page", () => {
    expect(hasFilters(parseDirectoryQuery({ tri: "mission", apres: "abcdefghijkl" }))).toBe(false);
    for (const raw of [
      { avec: "PSE" },
      { qualification: "PSE" },
      { sans: "PSE" },
      { raccourci: "corriger" },
      { q: "a" },
      { archives: "1" },
    ]) {
      expect(hasFilters(parseDirectoryQuery(raw)), JSON.stringify(raw)).toBe(true);
    }
  });

  it("writes the address back: reading it again gives the same query", () => {
    const raw = {
      q: "le goff & fils",
      statut: "PAUSED,LEFT",
      perimetre: "LASER",
      avec: "PSE,OPR",
      avecMode: "une",
      sans: "ECG,CI",
      sansMode: "aucune",
      echeance: "proche",
      indicateur: "BENURS",
      mineur: "1",
      formateur: "1",
      archives: "1",
      raccourci: "recycler",
      tri: "mission",
    };
    const query = parseDirectoryQuery(raw);
    const href = directoryHref(query);
    expect(href).toContain("avec=PSE,OPR&avecMode=une");
    const params = Object.fromEntries(new URL(href, "http://localhost").searchParams);
    expect(parseDirectoryQuery(params)).toEqual(query);
    expect(directoryHref(parseDirectoryQuery({}))).toBe("/benevoles");
  });
});

describe("removable filters", () => {
  it("says the skills in words, by mode", () => {
    expect(labels({ avec: "PSE" })).toEqual(["Avec PSE"]);
    expect(labels({ avec: "PSE,OPR" })).toEqual(["Avec PSE et OPR"]);
    expect(labels({ avec: "PSE,OPR,CI", avecMode: "une" })).toEqual(["Avec PSE, OPR ou CI"]);
    expect(labels({ sans: "ECG,OPR" })).toEqual(["Sans ECG ou OPR"]);
    expect(labels({ sans: "ECG,OPR", sansMode: "aucune" })).toEqual(["Sans ECG ni OPR"]);
  });

  it("« Archivé » alone lists only archived people, and says so", () => {
    expect(labels({ archives: "1" })).toEqual(["Personnes archivées"]);
  });

  it("has one entry per filter, the ones without a control included", () => {
    expect(
      labels({
        statut: "SUSPENDED,LEFT",
        perimetre: "FORMAT_GP",
        echeance: "expiree",
        indicateur: "BENURS",
        mineur: "1",
        formateur: "1",
        archives: "1",
      }),
    ).toEqual([
      "Suspendu",
      "Parti(e)",
      "Périmètre FORMAT GP",
      "Formation expirée",
      "Bénurs",
      "Mineurs",
      "Formateurs",
      "Avec les personnes archivées",
    ]);
    expect(labels({ indicateur: "INCONNU" })).toEqual(["Indicateur inconnu"]);
    expect(labels({ q: "a", raccourci: "recycler", tri: "mission" })).toEqual([]);
  });

  it("names an indicator of the settings", () => {
    const own = { key: "MOI", label: "Le mien", kind: "valid" as const };
    const query = parseDirectoryQuery({ indicateur: "MOI" });
    expect(activeFilters(query, [{ ...own, required: ["PSE"], excluded: [] }])[0]?.label).toBe(
      "Le mien",
    );
  });

  it("removes one filter, keeps the others, and goes back to the first page", () => {
    const query = parseDirectoryQuery({
      q: "du",
      statut: "SUSPENDED,LEFT",
      qualification: "PSE",
      sans: "ECG,OPR",
      sansMode: "aucune",
      apres: "abcdefghijkl",
    });
    const hrefs = Object.fromEntries(activeFilters(query).map((f) => [f.key, f.removeHref]));
    expect(hrefs).toEqual({
      "statut-SUSPENDED": "/benevoles?q=du&statut=LEFT&avec=PSE&sans=ECG,OPR&sansMode=aucune",
      "statut-LEFT": "/benevoles?q=du&statut=SUSPENDED&avec=PSE&sans=ECG,OPR&sansMode=aucune",
      avec: "/benevoles?q=du&statut=SUSPENDED,LEFT&sans=ECG,OPR&sansMode=aucune",
      sans: "/benevoles?q=du&statut=SUSPENDED,LEFT&avec=PSE",
    });
  });
});

describe("the selection of an export", () => {
  it("is absent, or a list of 50 references at most", () => {
    expect(parseSelection(null)).toBeNull();
    expect(parseSelection("P-00001, p-00002,P-00001")).toEqual(["P-00001", "P-00002"]);
    const many = Array.from({ length: 60 }, (_, i) => `P-${String(i).padStart(5, "0")}`);
    expect(parseSelection(many.join(","))).toEqual(many.slice(0, 50));
  });

  it("given but unreadable is an empty selection, never « everybody »", () => {
    expect(parseSelection("")).toEqual([]);
    expect(parseSelection("x,';--")).toEqual([]);
  });
});

describe("former addresses", () => {
  it("sends « Trouver » to the directory", () => {
    expect(findRedirect({ c1: "PSE", c2: "", c3: "CI", sans: "ECG", q: "le goff" })).toBe(
      "/benevoles?q=le+goff&avec=PSE,CI&sans=ECG",
    );
    expect(findRedirect({})).toBe("/benevoles");
    expect(findRedirect({ c1: "PSE", c2: "PSE" })).toBe("/benevoles?avec=PSE");
    expect(findRedirect({ c1: ["PSE", "OPR"], c2: "x y", other: "1", statut: "LEFT" })).toBe(
      "/benevoles?avec=PSE",
    );
  });

  it("sends the follow-ups to their tab", () => {
    expect(followUpRedirect({})).toBe("/benevoles/suivi");
    expect(followUpRedirect({ responsable: "moi" })).toBe("/benevoles/suivi?responsable=moi");
    expect(followUpRedirect({ responsable: ["moi", "all"], x: "1" })).toBe(
      "/benevoles/suivi?responsable=moi",
    );
    expect(followUpRedirect({ responsable: "" })).toBe("/benevoles/suivi");
    expect(followUpRedirect({ responsable: "../x" })).toBe("/benevoles/suivi");
  });

  it("sends the matrix to the table of the skills", () => {
    const table = "/benevoles/competences?vue=tableau";
    expect(matrixRedirect({})).toBe(table);
    expect(matrixRedirect({ categorie: "SECOURS" })).toBe(`${table}&categorie=SECOURS`);
    expect(matrixRedirect({ categorie: ["SECOURS", "AUTRE"], x: "1" })).toBe(
      `${table}&categorie=SECOURS`,
    );
    expect(matrixRedirect({ categorie: "" })).toBe(table);
    expect(matrixRedirect({ categorie: "NOPE" })).toBe(table);
  });
});
