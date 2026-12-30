import { describe, expect, it } from "vitest";
import { finalizeSchema, reenterSchema } from "../candidacyForms";

const ADULT = "1990-05-04";
const values = {
  street: "12 allée des Essais",
  addressComplement: "Bâtiment Fictif",
  postalCode: "78000",
  city: "Villefictive",
  country: "France",
  birthCity: "Naissanceville",
  birthDepartment: "78",
  birthCountry: "France",
};
const valid = { personId: "p1", ...values, birthDate: ADULT };
const inTwoDays = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

describe("address and birth typed again", () => {
  it("gives the values trimmed; an empty optional field is null", () => {
    expect(
      reenterSchema.parse({ ...valid, city: " Villefictive ", addressComplement: " " }),
    ).toEqual({
      personId: "p1",
      confirmed: false,
      ...values,
      addressComplement: null,
      birthDate: new Date(`${ADULT}T00:00:00.000Z`),
    });
  });

  it("abroad: no department asked, any postal code", () => {
    const abroad = { ...valid, birthCountry: "Belgique", country: "Belgique", postalCode: "1000" };
    expect(reenterSchema.parse({ ...abroad, birthDepartment: "" }).birthDepartment).toBeNull();
  });

  it.each([
    ["birthDate", { birthDate: "" }, "La date de naissance est obligatoire (JJ/MM/AAAA)."],
    ["birthDate", { birthDate: inTwoDays }, "La date de naissance est dans le futur."],
    ["birthDate", { birthDate: "0201-05-04" }, "vérifie-la"],
    ["birthCity", { birthCity: "" }, "La ville de naissance est obligatoire."],
    ["birthDepartment", { birthDepartment: "" }, "Le département de naissance est obligatoire."],
    ["birthCountry", { birthCountry: "" }, "Le pays de naissance est obligatoire."],
    ["street", { street: "" }, "L'adresse est obligatoire."],
    ["postalCode", { postalCode: "7800" }, "Code postal français : 5 chiffres."],
    ["city", { city: "x".repeat(61) }, "60 caractères au maximum."],
    ["country", { country: "" }, "Le pays de résidence est obligatoire."],
  ])("%s: the same check as the candidate's own form (%#)", (field, change, message) => {
    const result = reenterSchema.safeParse({ ...valid, ...change });
    expect(result.error?.issues.map((i) => i.path)).toEqual([[field]]);
    expect(result.error?.issues[0]?.message).toContain(message);
  });
});

describe("what the form of the NIVOL announced", () => {
  const form = { candidacyId: "c1", nivol: "00012345678A", crfEmail: "", entryDate: "2026-11-06" };
  it("a form that says nothing announced no erasure", () => {
    expect(finalizeSchema.parse(form).announced).toBe("NONE");
    expect(finalizeSchema.parse({ ...form, announced: "ADDRESS" }).announced).toBe("ADDRESS");
    expect(finalizeSchema.safeParse({ ...form, announced: "TOUT" }).success).toBe(false);
  });
});
