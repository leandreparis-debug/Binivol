import { expect, it } from "vitest";
import { looksLikeB3 } from "../dossierForms";

it.each([
  "B3.pdf",
  "b3_2026.pdf",
  "Attestation B 3.jpg",
  "mon-b3-signé.PDF",
  "Bulletin n°3.pdf",
  "bulletin numéro 3.pdf",
  "casier judiciaire.png",
  "CasierJudiciaire.pdf",
])("%s names a B3", (name) => {
  expect(looksLikeB3(name)).toBe(true);
});

it.each([
  "adhesion.pdf",
  "Bulletin d'adhésion 3.pdf",
  "ab3.pdf",
  "b30.pdf",
  "autorisation-parentale.pdf",
  "attestation.pdf",
])("%s does not", (name) => {
  expect(looksLikeB3(name)).toBe(false);
});
