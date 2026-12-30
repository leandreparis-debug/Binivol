import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { referenceFacts } from "@/lib/referenceFacts";
import { newReferenceSchema, referenceSchema } from "@/lib/trainingForms";
import type { ReferenceOption } from "@/server/services/trainings";
import { AddTrainingDialog, ReferenceEditor } from "../TeamTools";

const actions = vi.hoisted(() => ({
  createReferenceAction: vi.fn(),
  updateReferenceAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ refresh }),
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

  it("proposes no category", async () => {
    const dialog = await open();
    expect(within(dialog).getByLabelText(/^Catégorie/)).toHaveValue("");
  });

  it("sends the new training", async () => {
    actions.createReferenceAction.mockResolvedValue({ ok: true, data: { id: "n" } });
    const dialog = await open();
    await userEvent.type(within(dialog).getByLabelText(/^Code/), "FICTIF");
    await userEvent.type(within(dialog).getByLabelText(/^Libellé/), "Formation fictive");
    await userEvent.type(within(dialog).getByLabelText(/Validité/), "24");
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Catégorie/), "Secours");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /PSC/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Ajouter" }));
    expect(actions.createReferenceAction).toHaveBeenCalledWith({
      code: "FICTIF",
      label: "Formation fictive",
      category: "SECOURS",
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

  it("goes back to the wrong field: the button stays in view, the field may not", async () => {
    actions.createReferenceAction.mockResolvedValue({
      ok: false,
      error: "Vérifie les champs.",
      fieldErrors: { code: ["Ce code est trop court."] },
    });
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole("button", { name: "Ajouter" }));
    await waitFor(() => {
      expect(within(dialog).getByLabelText(/^Code/)).toHaveFocus();
    });
  });
});

describe("what the actions ask", () => {
  it("wants a category, in French", () => {
    const parsed = newReferenceSchema.safeParse({
      code: "FICTIF",
      label: "Formation fictive",
      category: "",
      validityMonths: "",
      expiresEndOfYear: false,
      forbiddenForMinors: false,
      prerequisiteIds: [],
    });
    expect(parsed.error?.issues.map((i) => i.message)).toEqual(["Choisis une catégorie."]);
  });

  it("wants the values the edit dialog showed", () => {
    expect(Object.keys(referenceSchema.shape)).toContain("seen");
  });
});

describe("« Modifier » a training", () => {
  const item = { ...psc, validityMonths: 24 };

  it("says what a change of validity does", async () => {
    render(<ReferenceEditor item={item} all={[item]} />);
    await userEvent.click(screen.getByRole("button", { name: "Modifier PSC" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Changer la validité recalcule les formations obtenues, et qui est dans À inscrire.",
    );
  });

  it("sends the values seen when it was opened", async () => {
    actions.updateReferenceAction.mockResolvedValue({
      ok: false,
      error: "Cette formation a changé. Recharge la page.",
    });
    const view = render(<ReferenceEditor item={item} all={[item]} />);
    await userEvent.click(screen.getByRole("button", { name: "Modifier PSC" }));
    const changed = { ...item, validityMonths: 36 };
    view.rerender(<ReferenceEditor item={changed} all={[changed]} />);
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateReferenceAction).toHaveBeenCalledWith(
      expect.objectContaining({
        validityMonths: "24",
        seen: {
          label: "Premiers secours citoyen",
          category: "SECOURS",
          validityMonths: 24,
          expiresEndOfYear: false,
          forbiddenForMinors: false,
          managedBy: [],
          active: true,
          prerequisiteIds: [],
        },
      }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Cette formation a changé.");
  });

  it("« Recharger » keeps what is typed, takes the rest and says what changed", async () => {
    actions.updateReferenceAction.mockResolvedValueOnce({
      ok: false,
      error: "Cette formation a changé. Recharge la page.",
    });
    actions.updateReferenceAction.mockResolvedValueOnce({ ok: true, data: null });
    function View() {
      const [now, setNow] = useState<ReferenceOption>(item);
      refresh.mockImplementation(() => {
        setNow({ ...item, validityMonths: 36, forbiddenForMinors: true });
      });
      return <ReferenceEditor item={now} all={[now]} />;
    }
    render(<View />);
    await userEvent.click(screen.getByRole("button", { name: "Modifier PSC" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(/^Libellé/), " (fictif)");
    await userEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(await within(dialog).findByRole("button", { name: "Recharger" })).toBeInTheDocument();
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Enregistrer" })).toBeEnabled();
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Recharger" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "Changé entre-temps : validité, interdit aux mineurs. Vérifie avant d'enregistrer.",
    );
    expect(within(dialog).getByLabelText(/^Libellé/)).toHaveValue(
      "Premiers secours citoyen (fictif)",
    );
    expect(within(dialog).getByLabelText(/Validité/)).toHaveValue("36");
    await userEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(actions.updateReferenceAction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        label: "Premiers secours citoyen (fictif)",
        validityMonths: "36",
        forbiddenForMinors: true,
        seen: expect.objectContaining({ validityMonths: 36, forbiddenForMinors: true }) as unknown,
      }),
    );
  });
});
