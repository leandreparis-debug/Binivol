import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ErasedDates } from "@/lib/erasureTexts";
import type { OverdueErasure } from "@/server/erasure";
import type { GaiaBlockView } from "@/server/services/gaia";
import { GaiaBlock } from "../GaiaBlock";

const m = vi.hoisted(() => ({ readGaiaSheetAction: vi.fn(), reenterAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../gaiaActions", () => ({
  ...m,
  completeAttestationAction: vi.fn(),
  setGaiaChecklistAction: vi.fn(),
  undoFinalizeAction: vi.fn(),
}));

const day = new Date("2027-01-02T10:00:00.000Z");
const never = { address: null, birth: null, contacts: null };
const view = (patch: Partial<GaiaBlockView>): GaiaBlockView => ({
  candidacyId: "c1",
  stage: "DONE",
  closedAt: day,
  checklist: [],
  canUndo: false,
  attestation: "done",
  attestationByHand: false,
  erasure: null,
  canReenter: false,
  ...patch,
});
const show = (patch: Partial<GaiaBlockView>, erased: ErasedDates = never, birthRequired = false) =>
  render(
    <GaiaBlock
      personId="p1"
      block={view(patch)}
      erased={erased}
      birthRequired={birthRequired}
      canCompleteAttestation
    />,
  );
const owed = (reason: OverdueErasure["reason"], unreadableDraft = false): OverdueErasure => ({
  reason,
  contacts: false,
  unreadableDraft,
  address: true,
  birth: true,
});
const reenter = () => screen.queryByRole("button", { name: "Ressaisir l'adresse et la naissance" });

beforeEach(() => vi.clearAllMocks());

describe("OFF: as before", () => {
  it.each<Partial<GaiaBlockView>>([
    { stage: "GAIA", closedAt: null, attestation: "none" },
    { attestation: "done", canUndo: true },
    { attestation: "pending" },
  ])("%o: not a word of erasure", async (patch) => {
    const { container } = show(patch);
    expect(container).not.toHaveTextContent(/effac|ressais/i);
    if (!patch.canUndo) return;
    await userEvent.click(screen.getByRole("button", { name: "Annuler la clôture" }));
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/effac|ressais/i);
  });
});

describe("the attestation", () => {
  it("kept: it has the old number, and why", () => {
    show({ attestation: "kept" });
    expect(
      screen.getByText(
        "L'attestation garde l'ancien numéro : la naissance est effacée, on ne peut plus la refaire.",
      ),
    ).toBeVisible();
  });

  it("filed by hand: Binivole has not checked its number", () => {
    show({ attestationByHand: true });
    expect(screen.getByText(/déposée à la main .* n'a pas vérifié son NIVOL\./)).toBeVisible();
  });

  it("noBirth: why, the way out once, no button that would be refused", () => {
    const { container } = show({ attestation: "noBirth", erasure: owed("ATTESTATION_BIRTH") });
    expect(container).toHaveTextContent("le dossier signé n'en a pas");
    expect(container).toHaveTextContent("Dépose dans Documents un certificat d'aptitude");
    expect(screen.queryByRole("button", { name: "Compléter l'attestation" })).toBeNull();
  });

  it("noBirth, with nothing owed: said all the same", () => {
    const { container } = show({ attestation: "noBirth" });
    expect(container).toHaveTextContent("Le dossier signé n'a pas de date de naissance");
    expect(container).toHaveTextContent("Dépose dans Documents");
  });

  it("its file cannot be read: said, and the button makes it again", () => {
    const { container } = show({ attestation: "pending", erasure: owed("ATTESTATION_FILE") });
    expect(container).toHaveTextContent("son fichier n'a pas pu être relu");
    expect(container).not.toHaveTextContent("attend encore le NIVOL");
    expect(screen.getByRole("button", { name: "Compléter l'attestation" })).toBeVisible();
  });
});

it.each([
  ["ATTESTATION", false, "Utilise « Compléter l'attestation »."],
  ["DOSSIER_IN_PROGRESS", false, "« Classer ce dossier »"],
  ["UNREADABLE", false, "préviens l'administrateur"],
  ["UNREADABLE", true, "« Remplir sur place »"],
  ["LATE", false, "Il est retenté chaque jour."],
] as const)(
  "an erasure that waits, %s (draft %s): the way out, never « Vider »",
  (reason, draft, text) => {
    const { container } = show({ attestation: "pending", erasure: owed(reason, draft) });
    expect(container).toHaveTextContent(text);
    expect(screen.queryByRole("button", { name: /vider/i })).toBeNull();
  },
);

it("the undo says what does not come back", async () => {
  show({ canUndo: true }, { address: day, birth: day, contacts: null });
  await userEvent.click(screen.getByRole("button", { name: "Annuler la clôture" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Son adresse et sa naissance sont effacées. Tu devras les ressaisir avant de recommencer.",
  );
});

describe("after an undo", () => {
  const undone = { stage: "GAIA", closedAt: null, attestation: "none" } as const;

  it("only when the server opens it", () => {
    show({ ...undone, canReenter: false });
    expect(reenter()).toBeNull();
  });

  it("erased: with the date, and before what", () => {
    const { container } = show(
      { ...undone, canReenter: true },
      { address: day, birth: day, contacts: null },
    );
    expect(reenter()).toBeVisible();
    expect(container).toHaveTextContent(
      "Adresse et naissance effacées le 2 janvier 2027. Ressaisis-les avant de finaliser l'intégration.",
    );
  });

  it.each([true, false])("the NIVOL refused until the birth is typed again: %s", (required) => {
    show({ ...undone, canReenter: true }, { address: day, birth: day, contacts: null }, required);
    const said = screen.queryByText(/Sans sa naissance, le NIVOL ne peut pas être ajouté\./);
    expect(said !== null).toBe(required);
  });

  it("nothing erased: only to correct a mistake", () => {
    const { container } = show({ ...undone, canReenter: true });
    expect(reenter()).toBeVisible();
    expect(container).toHaveTextContent("Une erreur dans l'adresse ou la naissance ?");
    expect(container).not.toHaveTextContent(/effac/i);
  });

  it("the Gaia sheet: erased with its date, different from never given", async () => {
    m.readGaiaSheetAction.mockResolvedValue({
      ok: true,
      data: [
        { key: "birthDate", label: "Date de naissance", value: "" },
        { key: "street", label: "Adresse", value: "" },
        { key: "usageName", label: "Nom d'usage", value: "" },
        { key: "emergencyPhone", label: "Téléphone du contact", value: "" },
      ],
    });
    show({ ...undone, canReenter: true }, { address: null, birth: day, contacts: day });
    await userEvent.click(screen.getByRole("button", { name: "Afficher la fiche Gaia" }));
    const rows = (await screen.findAllByRole("listitem")).map((r) => r.textContent);
    expect(rows).toEqual([
      "Date de naissanceDonnée effacée le 2 janvier 2027",
      "AdresseNon renseigné",
      "Nom d'usageNon renseigné",
      "Téléphone du contactDonnée effacée le 2 janvier 2027",
    ]);
  });
});
