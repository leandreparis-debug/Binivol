import { describe, expect, it } from "vitest";
import {
  announcedParts,
  announcementOf,
  ERASURE_ANNOUNCEMENTS,
  type ErasureAnnouncement,
} from "../candidacyForms";
import { beforeErasure, erasedOn, finalizeNotice, undoNotice, waitNotice } from "../erasureTexts";

const day = new Date("2027-01-02T10:00:00.000Z");
const later = new Date("2027-03-01T10:00:00.000Z");
const both = { address: true, birth: true, contacts: false, unreadableDraft: false };

it("an announcement and what it takes say the same thing, both ways", () => {
  for (const name of ERASURE_ANNOUNCEMENTS) {
    const parts = announcedParts(name);
    if (parts) expect(announcementOf(parts)).toBe(name);
    else expect(["UNREADABLE", "BIRTH_UNKNOWN"]).toContain(name);
  }
});

describe("before the NIVOL is added", () => {
  const notice = (announced: ErasureAnnouncement, keepsBirth = false) =>
    finalizeNotice({ announced, keepsBirth }, "Josselin");

  it("nothing held, or the setting OFF: not a word", () => {
    expect(notice("NONE")).toBeNull();
  });

  it.each([
    ["ADDRESS_AND_BIRTH", "Pour Josselin, l'adresse et la naissance seront effacées pour de bon."],
    ["ADDRESS", "Pour Josselin, l'adresse sera effacée pour de bon."],
    ["BIRTH", "Pour Josselin, la naissance sera effacée pour de bon."],
  ] as const)("%s: what goes, that it is final, and what stays", (announced, first) => {
    expect(notice(announced)).toEqual({
      erases: true,
      lines: [
        first,
        "On ne peut pas revenir en arrière. Même si tu annules la clôture, il faudra tout ressaisir.",
        "Rien d'autre n'est effacé : les PDF signés restent tels quels, le jour du B3 et l'autorisation parentale aussi.",
      ],
    });
  });

  it.each([
    ["CONTACTS", "les personnes à prévenir seront effacées"],
    ["ADDRESS_AND_CONTACTS", "l'adresse et les personnes à prévenir seront effacées"],
    ["BIRTH_AND_CONTACTS", "la naissance et les personnes à prévenir seront effacées"],
    [
      "ADDRESS_BIRTH_AND_CONTACTS",
      "l'adresse, la naissance et les personnes à prévenir seront effacées",
    ],
  ] as const)("%s: check Gaia first, nobody else will have them", (announced, what) => {
    const lines = notice(announced)?.lines ?? [];
    expect(lines[0]).toBe(`Pour Josselin, ${what} pour de bon.`);
    expect(lines[1]).toBe(
      "Vérifie d'abord que les personnes à prévenir sont dans Gaia : Binivole ne les aura plus.",
    );
  });

  it("a minor: the birth and the contacts stay until 18, never a date", () => {
    const lines = notice("ADDRESS", true)?.lines ?? [];
    expect(lines[1]).toBe(
      "Sa naissance et ses personnes à prévenir sont gardées jusqu'à ses 18 ans, puis effacées.",
    );
    expect(lines.join(" ")).not.toMatch(/20\d\d/);
  });

  it("only a minor's birth is held: nothing goes now", () => {
    expect(notice("NONE", true)).toEqual({
      erases: false,
      lines: [
        "Sa naissance et ses personnes à prévenir sont gardées jusqu'à ses 18 ans, puis effacées.",
      ],
    });
  });

  it("unknown, and a parent was needed: nothing goes, and why", () => {
    const text =
      "Sa date de naissance est inconnue, et un parent a signé ou donné son autorisation. Rien ne sera effacé tant qu'elle n'est pas saisie.";
    expect(notice("BIRTH_UNKNOWN")).toEqual({ erases: false, lines: [text] });
    expect(beforeErasure({ announced: "BIRTH_UNKNOWN", keepsBirth: false })).toBe(text);
  });

  it("unreadable: nothing goes, and why", () => {
    expect(notice("UNREADABLE")).toEqual({
      erases: false,
      lines: [
        "Une date de naissance est illisible, sur la fiche ou dans un dossier. Rien ne sera effacé tant qu'elle n'est pas corrigée.",
      ],
    });
  });

  it.each([
    [
      "ADDRESS_AND_BIRTH",
      false,
      "L'adresse et la naissance servent à créer le compte Gaia. Elles seront effacées à l'ajout du NIVOL.",
    ],
    [
      "ADDRESS",
      true,
      "L'adresse et la naissance servent à créer le compte Gaia. L'adresse sera effacée à l'ajout du NIVOL, la naissance et les personnes à prévenir à ses 18 ans.",
    ],
    [
      "ADDRESS",
      false,
      "L'adresse sert à créer le compte Gaia. Elle sera effacée à l'ajout du NIVOL.",
    ],
    [
      "BIRTH",
      false,
      "La naissance sert à créer le compte Gaia. Elle sera effacée à l'ajout du NIVOL.",
    ],
    [
      "ADDRESS_BIRTH_AND_CONTACTS",
      false,
      "L'adresse, la naissance et les personnes à prévenir servent à créer le compte Gaia. Elles seront effacées à l'ajout du NIVOL.",
    ],
    [
      "CONTACTS",
      false,
      "Les personnes à prévenir servent à créer le compte Gaia. Elles seront effacées à l'ajout du NIVOL.",
    ],
    [
      "NONE",
      true,
      "La naissance sert à créer le compte Gaia. Elle sera effacée à ses 18 ans, avec les personnes à prévenir.",
    ],
    ["NONE", false, null],
  ] as const)("the card, %s %s", (announced, keepsBirth, text) => {
    expect(beforeErasure({ announced, keepsBirth })).toBe(text);
  });
});

describe("after", () => {
  it.each([
    [day, day, "Adresse et naissance effacées le 2 janvier 2027."],
    [day, later, "Adresse effacée le 2 janvier 2027. Naissance effacée le 1er mars 2027."],
    [day, null, "Adresse effacée le 2 janvier 2027."],
    [null, day, "Naissance effacée le 2 janvier 2027."],
    [null, null, null],
  ])("erased: %s %s", (address, birth, text) => {
    expect(erasedOn({ address, birth, contacts: null })).toBe(text);
  });

  it.each([
    [day, day, day, "Adresse, naissance et personnes à prévenir effacées le 2 janvier 2027."],
    [
      day,
      later,
      later,
      "Adresse effacée le 2 janvier 2027. Naissance et personnes à prévenir effacées le 1er mars 2027.",
    ],
    [null, null, day, "Personnes à prévenir effacées le 2 janvier 2027."],
  ])("with the contacts: %s %s %s", (address, birth, contacts, text) => {
    expect(erasedOn({ address, birth, contacts })).toBe(text);
  });

  it.each([
    [
      day,
      day,
      "Son adresse et sa naissance sont effacées. Tu devras les ressaisir avant de recommencer.",
    ],
    [null, day, "Sa naissance est effacée. Tu devras la ressaisir avant de recommencer."],
    [day, null, "Son adresse est effacée. Tu pourras la ressaisir."],
    [null, null, null],
  ])("the undo: %s %s", (address, birth, text) => {
    expect(undoNotice({ address, birth, contacts: null })).toBe(text);
  });

  it("the undo: the contacts do not come back, and nothing needs them", () => {
    const said =
      "Ses personnes à prévenir sont effacées aussi. Elles ne sont pas nécessaires pour recommencer.";
    expect(undoNotice({ address: day, birth: day, contacts: day })).toBe(
      `Son adresse et sa naissance sont effacées. Tu devras les ressaisir avant de recommencer. ${said}`,
    );
    expect(undoNotice({ address: null, birth: null, contacts: day })).toBe(
      said.replace(" aussi", ""),
    );
  });
});

describe("waiting: why, and the way out", () => {
  const wait = (
    reason: Parameters<typeof waitNotice>[0]["reason"],
    more: Partial<Parameters<typeof waitNotice>[0]> = {},
    options: Partial<Parameters<typeof waitNotice>[1]> = {},
  ) =>
    waitNotice(
      { reason, ...both, ...more },
      { attestation: "pending", canUndo: false, ...options },
    );

  it("names only what is left", () => {
    expect(wait("ATTESTATION")?.text).toBe(
      "L'effacement de l'adresse et de la naissance attend l'attestation.",
    );
    expect(wait("ATTESTATION", { birth: false })?.text).toBe(
      "L'effacement de l'adresse attend l'attestation.",
    );
    expect(wait("ATTESTATION", { address: false })?.text).toBe(
      "L'effacement de la naissance attend l'attestation.",
    );
    expect(wait("ATTESTATION", { contacts: true })?.text).toBe(
      "L'effacement de l'adresse, de la naissance et des personnes à prévenir attend l'attestation.",
    );
    expect(wait("ATTESTATION", { address: false, birth: false, contacts: true })?.text).toBe(
      "L'effacement des personnes à prévenir attend l'attestation.",
    );
  });

  it.each([
    ["ATTESTATION", {}, {}, /« Compléter l'attestation »/],
    ["ATTESTATION_FILE", {}, {}, /« Compléter l'attestation »/],
    ["ATTESTATION_FILE", {}, { attestation: "kept" }, /Dépose .* dans Documents/],
    ["ATTESTATION_BIRTH", {}, { attestation: "noBirth" }, /^Dépose dans Documents/],
    ["ATTESTATION_BIRTH", {}, { attestation: "noBirth", canUndo: true }, /annule la clôture/],
    ["ATTESTATION_BIRTH", {}, { attestation: "done" }, /^Archive .* dépose/],
    ["DOSSIER_IN_PROGRESS", {}, {}, /« Classer ce dossier »/],
    ["OPEN_CANDIDACY", {}, {}, /candidature/],
    ["BIRTH_UNKNOWN", {}, {}, /classeur/],
    ["BIRTH_UNKNOWN", {}, { canUndo: true }, /annule la clôture/],
    ["UNREADABLE", { unreadableDraft: true }, {}, /« Remplir sur place »/],
    ["UNREADABLE", {}, {}, /classeur/],
    ["UNREADABLE", {}, { canUndo: true }, /annule la clôture/],
    ["LATE", {}, {}, /administrateur/],
  ] as const)("%s %o %o: a way out", (reason, more, options, expected) => {
    expect(wait(reason, more, options)?.wayOut).toMatch(expected);
  });

  it("no way out through an undo that is not offered", () => {
    for (const reason of ["ATTESTATION_BIRTH", "UNREADABLE", "BIRTH_UNKNOWN"] as const)
      expect(wait(reason)?.wayOut).not.toMatch(/annule/);
  });

  it("ready: the next daily task does it; OFF or without a NIVOL: nothing to say", () => {
    expect(wait("READY")).toEqual({
      text: "L'effacement de l'adresse et de la naissance se fera au prochain passage quotidien.",
      wayOut: null,
    });
    expect(wait("OFF")).toBeNull();
    expect(wait("NO_NIVOL")).toBeNull();
  });
});
