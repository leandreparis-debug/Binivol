// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DIRECTORY_FIELDS,
  FULL_FIELDS,
  toFullView,
  toReducedView,
  type PersonRow,
} from "@/server/projections/person";

const row = {
  ...Object.fromEntries(FULL_FIELDS.map((f) => [f, null])),
  id: "p1",
  ref: "P-00001",
  firstName: "Camille",
  lastName: "Démo",
  status: "ACTIVE",
  notes: "Donnée fictive",
  isMember: true,
  otherAasc: false,
  regularMinorSupervisor: false,
} as unknown as PersonRow;

const SENSITIVE = [
  "birthDate",
  "street",
  "postalCode",
  "city",
  "b3Status",
  "emergencyContacts",
  "sensitive",
];

describe("person projections", () => {
  it("the reduced view has the directory fields and « Formateur », nothing else", () => {
    expect(Object.keys(toReducedView(row)).sort()).toEqual(
      [...DIRECTORY_FIELDS, "isTrainer", "view"].sort(),
    );
  });

  it("the full view has the full fields and no sensitive one", () => {
    const keys = Object.keys(toFullView(row));
    expect(keys.sort()).toEqual([...FULL_FIELDS, "view"].sort());
    for (const field of SENSITIVE) expect(keys).not.toContain(field);
  });

  it("drops extra fields present on the row", () => {
    const leaky = { ...row, birthDate: new Date(), street: "1 rue Fictive" } as PersonRow;
    expect(Object.keys(toFullView(leaky))).not.toContain("birthDate");
    expect(Object.keys(toReducedView(leaky))).not.toContain("street");
  });

  it("a reduced view never carries notes or entry date", () => {
    const view = toReducedView(row);
    expect("notes" in view).toBe(false);
    expect("entryDate" in view).toBe(false);
  });
});
