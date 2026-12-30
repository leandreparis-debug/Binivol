import { describe, expect, it } from "vitest";
import type { ErasureAnnouncement } from "../candidacyForms";
import { beforeErasure, erasedOn, finalizeNotice, undoNotice, waitNotice } from "../erasureTexts";

const day = new Date("2027-01-02T10:00:00.000Z");
const later = new Date("2027-03-01T10:00:00.000Z");
const both = { address: true, birth: true, unreadableDraft: false };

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
        "Rien d'autre n'est effacé : les PDF signés restent tels quels, les personnes à prévenir, le B3 et l'autorisation parentale aussi.",
      ],
    });
  });

  it("a minor: the birth stays until 18, never a date", () => {
    const lines = notice("ADDRESS", true)?.lines ?? [];
    expect(lines[1]).toBe("Sa naissance est gardée jusqu'à ses 18 ans, puis effacée.");
    expect(lines.join(" ")).not.toMatch(/20\d\d/);
  });

  it("only a minor's birth is held: nothing goes now", () => {
    expect(notice("NONE", true)).toEqual({
      erases: false,
      lines: ["Sa naissance est gardée jusqu'à ses 18 ans, puis effacée."],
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
      "L'adresse et la naissance servent à créer le compte Gaia. L'adresse sera effacée à l'ajout du NIVOL, la naissance à ses 18 ans.",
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
    ["NONE", true, "La naissance sert à créer le compte Gaia. Elle sera effacée à ses 18 ans."],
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
    expect(erasedOn({ address, birth })).toBe(text);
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
    expect(undoNotice({ address, birth })).toBe(text);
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
