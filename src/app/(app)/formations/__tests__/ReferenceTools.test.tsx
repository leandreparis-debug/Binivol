import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { referenceFacts } from "@/lib/referenceFacts";
import type { ReferenceOption } from "@/server/services/trainings";
import { AddTrainingDialog } from "../TeamTools";

const actions = vi.hoisted(() => ({
  createReferenceAction: vi.fn(),
  updateReferenceAction: vi.fn(),
}));
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ refresh: vi.fn() }),
}));

const psc: ReferenceOption = {
  id: "r1",
  code: "PSC",
  label: "Premiers secours citoyen",
  category: "SECOURS",
  kind: "TRAINING",
  validityMonths: null,
  expiresEndOfYear: false,
  forbiddenForMinors: false,
  managedBy: [],
  active: true,
  note: null,
  prerequisites: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("what the reference list says of an item", () => {
  it("speaks of its validity in words", () => {
    expect(referenceFacts(psc)).toEqual(["Sans échéance"]);
    expect(referenceFacts({ ...psc, validityMonths: 24 })).toEqual(["Valable 24 mois"]);
    expect(referenceFacts({ ...psc, expiresEndOfYear: true })).toEqual([
      "Valable jusqu'au 31 décembre",
    ]);
    expect(referenceFacts({ ...psc, validityMonths: 24, expiresEndOfYear: true })).toEqual([
      "Valable 24 mois, jusqu'au 31 décembre",
    ]);
  });

  it("names the prerequisites and the rest", () => {
    expect(
      referenceFacts({
        ...psc,
        prerequisites: [{ id: "a", code: "PSC", label: "" }],
        forbiddenForMinors: true,
        active: false,
      }),
    ).toEqual(["Sans échéance", "Prérequis : PSC", "Interdit aux mineurs", "Inactive"]);
  });
});

describe("« Ajouter une formation »", () => {
  const open = async () => {
    render(<AddTrainingDialog all={[psc]} />);
    await userEvent.click(screen.getByRole("button", { name: "Ajouter une formation" }));
    return screen.getByRole("dialog");
  };

  it("sends the new training", async () => {
    actions.createReferenceAction.mockResolvedValue({ ok: true, data: { id: "n" } });
    const dialog = await open();
    await userEvent.type(within(dialog).getByLabelText(/^Code/), "FICTIF");
    await userEvent.type(within(dialog).getByLabelText(/^Libellé/), "Formation fictive");
    await userEvent.type(within(dialog).getByLabelText(/Validité/), "24");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /PSC/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Ajouter" }));
    expect(actions.createReferenceAction).toHaveBeenCalledWith({
      code: "FICTIF",
      label: "Formation fictive",
      category: "TRONC_COMMUN",
      validityMonths: "24",
      expiresEndOfYear: false,
      forbiddenForMinors: false,
      prerequisiteIds: ["r1"],
    });
  });

  it("reads the refusal of a code already used", async () => {
    actions.createReferenceAction.mockResolvedValue({ ok: false, error: "Ce code existe déjà." });
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole("button", { name: "Ajouter" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Ce code existe déjà.");
  });
});
