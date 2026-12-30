import { describe, expect, it } from "vitest";
import { toParisDay } from "@/lib/dates";
import {
  erasurePlan,
  isDoubtfulBirth,
  isMinorsBirth,
  readDossierBirth,
  type ErasureFacts,
} from "../erasure";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2027-01-02");
const ADULT = d("1990-05-04");
const MINOR = d("2010-05-04");

/** Everything is there: the setting, the NIVOL, no application, the attestation filed. */
const ready = (more: Partial<ErasureFacts> = {}): ErasureFacts => ({
  enabled: true,
  hasNivol: true,
  openCandidacy: false,
  dossierInProgress: false,
  attestation: "FILED",
  births: [ADULT],
  unreadable: false,
  parentInvolved: false,
  ...more,
});

describe("erasurePlan: what goes", () => {
  it("an adult loses address and birth", () => {
    expect(erasurePlan(ready(), day)).toEqual({
      address: true,
      birth: true,
      contacts: true,
      keepUntil: null,
      waits: null,
    });
  });

  it("a minor keeps her birth until 18, her address goes", () => {
    expect(erasurePlan(ready({ births: [MINOR] }), day)).toEqual({
      address: true,
      birth: false,
      contacts: false,
      keepUntil: d("2028-05-04"),
      waits: null,
    });
  });

  it("the day before 18, the day itself, two days late", () => {
    const birthOn = (iso: string) => erasurePlan(ready({ births: [MINOR] }), d(iso)).birth;
    expect(birthOn("2028-05-03")).toBe(false);
    expect(birthOn("2028-05-04")).toBe(true);
    expect(birthOn("2028-05-06")).toBe(true);
  });

  it("born on 29 February: 1 March when the year has no 29th", () => {
    const facts = ready({ births: [d("2012-02-29")] });
    expect(erasurePlan(facts, d("2030-02-28"))).toMatchObject({
      birth: false,
      contacts: false,
      keepUntil: d("2030-03-01"),
    });
    expect(erasurePlan(facts, d("2030-03-01"))).toMatchObject({
      birth: true,
      contacts: true,
      keepUntil: null,
    });
  });

  it("Paris midnight, not UTC", () => {
    const facts = ready({ births: [d("2009-07-14")] });
    // Summer: midnight in Paris is 22:00 UTC the day before.
    expect(erasurePlan(facts, toParisDay(new Date("2027-07-13T21:59:59Z"))).birth).toBe(false);
    expect(erasurePlan(facts, toParisDay(new Date("2027-07-13T22:00:00Z"))).birth).toBe(true);
    // Winter: 23:00 UTC.
    const winter = ready({ births: [d("2009-01-14")] });
    expect(erasurePlan(winter, toParisDay(new Date("2027-01-13T22:59:59Z"))).birth).toBe(false);
    expect(erasurePlan(winter, toParisDay(new Date("2027-01-13T23:00:00Z"))).birth).toBe(true);
  });

  it("one copy says minor: minor, whatever the order, until the latest 18th birthday", () => {
    for (const births of [
      [ADULT, MINOR],
      [MINOR, ADULT],
      [d("2009-06-01"), MINOR, ADULT],
    ]) {
      expect(erasurePlan(ready({ births }), day)).toMatchObject({
        address: true,
        birth: false,
        contacts: false,
        keepUntil: d("2028-05-04"),
      });
    }
  });

  it("no date anywhere: address and place go", () => {
    expect(erasurePlan(ready({ births: [] }), day)).toEqual({
      address: true,
      birth: true,
      contacts: true,
      keepUntil: null,
      waits: null,
    });
  });
});

describe("erasurePlan: each reason to wait", () => {
  it.each([
    ["OFF", { enabled: false }],
    ["NO_NIVOL", { hasNivol: false }],
    ["OPEN_CANDIDACY", { openCandidacy: true }],
    ["DOSSIER_IN_PROGRESS", { dossierInProgress: true }],
    ["ATTESTATION", { attestation: "PENDING" }],
    ["ATTESTATION_BIRTH", { attestation: "NO_BIRTH" }],
    ["UNREADABLE", { unreadable: true }],
    // A year typed halfway (« 0201 » for 2010) would pass for an adult.
    ["UNREADABLE", { births: [ADULT, d("1020-05-04")] }],
    // Nothing says her age, and a parent has signed: she may be a minor.
    ["BIRTH_UNKNOWN", { births: [], parentInvolved: true }],
    ["UNREADABLE", { births: [], parentInvolved: true, unreadable: true }],
  ] as const)("%s: nothing goes", (waits, more) => {
    expect(erasurePlan(ready(more), day)).toMatchObject({ address: false, birth: false, waits });
  });

  it("a parent has signed, but a date says that she is an adult: everything goes", () => {
    expect(erasurePlan(ready({ parentInvolved: true }), day)).toMatchObject({
      address: true,
      birth: true,
      contacts: true,
      waits: null,
    });
  });

  it("without a complete dossier there is nothing to file: ready", () => {
    expect(erasurePlan(ready({ attestation: "NONE" }), day)).toMatchObject({
      address: true,
      birth: true,
      contacts: true,
      waits: null,
    });
  });

  it("OFF comes first, and a waiting minor still says until when", () => {
    const all = ready({
      enabled: false,
      hasNivol: false,
      openCandidacy: true,
      attestation: "PENDING",
      births: [MINOR],
    });
    expect(erasurePlan(all, day)).toEqual({
      address: false,
      birth: false,
      contacts: false,
      keepUntil: d("2028-05-04"),
      waits: "OFF",
    });
  });
});

describe("readDossierBirth: a birth present but unreadable is never « no date »", () => {
  const none = { birth: null, unreadable: false };
  const doubt = { birth: null, unreadable: true };

  it("reads a real day", () => {
    expect(readDossierBirth({ identity: { birthDate: "2010-05-04" } })).toEqual({
      birth: MINOR,
      unreadable: false,
    });
    expect(readDossierBirth({ identity: { birthDate: " 2010-05-04 " } }).birth).toEqual(MINOR);
  });

  it.each<{ data: unknown }>(
    [
      null,
      {},
      [],
      "",
      { identity: null, contact: null },
      { identity: {}, contact: [] },
      { identity: "", contact: " ", emergency: "" },
      { emergency: { lastName: "Prochefictif" } },
      { identity: { birthDate: null } },
      { identity: { birthDate: "" } },
      { identity: { birthDate: "  " } },
      { firstName: "Lina", lastName: "Fictif", email: "l@exemple.test", phone: "06" },
    ].map((data) => ({ data })),
  )("absent or empty: no date (%#)", ({ data }) => {
    expect(readDossierBirth(data)).toEqual(none);
  });

  it.each<{ data: unknown }>(
    [
      "texte",
      ["texte"],
      12,
      { identity: "?" },
      { emergency: "Prochefictif" },
      { identity: ["2010-05-04"] },
      { identity: { birthDate: "04/05/2010" } },
      { identity: { birthDate: "2010-05" } },
      { identity: { birthDate: "2010-02-30" } },
      { identity: { birthDate: "0020-05-04" } },
      { identity: { birthDate: 2010 } },
      { identity: { birthDate: ["2010-05-04"] } },
      // An address or a birth where nothing would remove it.
      { contact: ["12 allée des Essais"] },
      { contact: "12 allée des Essais" },
      { firstName: "Lina", birthDate: "2010-05-04" },
      { firstName: "Lina", street: "12 allée des Essais" },
    ].map((data) => ({ data })),
  )("present but unreadable: in doubt (%#)", ({ data }) => {
    expect(readDossierBirth(data)).toEqual(doubt);
  });
});

describe("a birth that may still be written (ADR-084)", () => {
  const today = new Date("2027-01-02T00:00:00.000Z");
  const born = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  it.each([
    ["2010-05-04", true, false],
    ["2009-01-03", true, false],
    // 18 today.
    ["2009-01-02", false, false],
    ["1990-05-04", false, false],
    // Born today, then tomorrow.
    ["2027-01-02", true, false],
    ["2027-01-03", false, true],
    ["1899-12-31", false, true],
  ])("%s: a minor's %s, doubtful %s", (iso, minor, doubtful) => {
    expect(isMinorsBirth(born(iso), today)).toBe(minor);
    expect(isDoubtfulBirth(born(iso), today)).toBe(doubtful);
  });

  it("no birth is not a minor's", () => {
    expect(isMinorsBirth(null, today)).toBe(false);
    expect(isMinorsBirth(undefined, today)).toBe(false);
  });
});
