import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CorrectionAction, CorrectionGroup, CorrectionRow } from "@/server/today";
import { Corrections } from "../Corrections";

const { correctNivolAction, recordB3Action } = vi.hoisted(() => ({
  correctNivolAction: vi.fn(),
  recordB3Action: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../../benevoles/[ref]/actions", () => ({ correctNivolAction }));
vi.mock("../../benevoles/[ref]/followUpActions", () => ({ recordB3Action }));

const row = (
  id: string,
  subject: string,
  action: CorrectionAction,
  over: Partial<CorrectionRow> = {},
): CorrectionRow => ({
  key: id,
  code: "TRAINING_EXPIRED",
  priority: "HIGH",
  personId: id,
  referenceId: null,
  ownerId: null,
  subject,
  message: `Message ${id}`,
  href: `/benevoles/${id}`,
  action,
  ...over,
});
const link = (label: string, href: string) => ({ type: "link" as const, label, href });
const expired: CorrectionGroup = {
  code: "TRAINING_EXPIRED",
  label: "Formation expirée",
  priority: "HIGH",
  rows: [
    row("p1", "Alix Exemple", link("Inscrire", "/benevoles/P-1?onglet=formations")),
    row("p2", "Noé Fictif", link("Inscrire", "/benevoles/P-2?onglet=formations")),
  ],
};
const nivol: CorrectionGroup = {
  code: "NIVOL_INVALID",
  label: "NIVOL manquant ou invalide",
  priority: "HIGH",
  rows: [row("p3", "Lina Inventée", { type: "nivol", label: "Corriger", nivol: "123" })],
};
const b3: CorrectionGroup = {
  code: "B3_DUE",
  label: "B3 à vérifier cette année",
  priority: "MEDIUM",
  rows: [
    row(
      "p4",
      "Karim Fictif",
      { type: "b3", label: "Vérifier" },
      { message: "Dernière vérification le 02/03/2025." },
    ),
  ],
};
const ui = (groups: CorrectionGroup[], open = false) => (
  <Corrections groups={groups} today="2026-12-30" open={open} empty={<p>Rien à corriger.</p>} />
);
const group = (label: string) => {
  const found = screen.getByText(label).closest("details");
  if (!found) throw new Error(`No group « ${label} »`);
  return found;
};

beforeEach(() => {
  vi.clearAllMocks();
  correctNivolAction.mockResolvedValue({ ok: true, data: null });
  recordB3Action.mockResolvedValue({ ok: true, data: null });
});

describe("the groups of « À corriger »", () => {
  it("are folded, each with its count and its priority in words", () => {
    render(ui([expired, b3]));
    const first = group("Formation expirée");
    expect(first).not.toHaveAttribute("open");
    expect(first.querySelector("summary")).toHaveTextContent("Formation expiréePriorité haute2");
    expect(group("B3 à vérifier cette année").querySelector("summary")).toHaveTextContent(
      /Priorité moyenne.*1$/,
    );
  });

  it("opens on a click, and its rows lead to the place", async () => {
    render(ui([expired, nivol]));
    await userEvent.click(screen.getByText("Formation expirée"));
    expect(group("Formation expirée")).toHaveAttribute("open");
    expect(group("NIVOL manquant ou invalide")).not.toHaveAttribute("open");
    const list = within(group("Formation expirée"));
    expect(list.getAllByRole("listitem")).toHaveLength(2);
    expect(list.getByRole("link", { name: "Alix Exemple" })).toHaveAttribute(
      "href",
      "/benevoles/p1",
    );
    expect(list.getByText("Message p1")).toBeInTheDocument();
    expect(list.getByRole("link", { name: "Inscrire, Noé Fictif, Message p2" })).toHaveAttribute(
      "href",
      "/benevoles/P-2?onglet=formations",
    );
  });

  it("two rows about the same person have buttons with different names", () => {
    const go = link("Inscrire", "/x");
    const rows = [
      row("p1", "Alix Exemple", go, { message: "PSE expiré le 02/03/2026." }),
      row("p1b", "Alix Exemple", go, { message: "PSC expiré le 04/05/2026." }),
    ];
    render(ui([{ ...expired, rows }], true));
    const names = screen
      .getAllByRole("link", { name: /^Inscrire/ })
      .map((l) => l.getAttribute("aria-label"));
    expect(names).toEqual([
      "Inscrire, Alix Exemple, PSE expiré le 02/03/2026",
      "Inscrire, Alix Exemple, PSC expiré le 04/05/2026",
    ]);
  });

  it("opens at once when a rule or a person was asked for", () => {
    render(ui([expired, b3], true));
    expect(group("Formation expirée")).toHaveAttribute("open");
    expect(group("B3 à vérifier cette année")).toHaveAttribute("open");
  });

  it("shows 50 rows, then the others, with the focus on the first of them", async () => {
    const rows = Array.from({ length: 62 }, (_, i) =>
      row(`n${String(i)}`, `Personne ${String(i)}`, link("Inscrire", "/x")),
    );
    render(ui([{ ...expired, rows }], true));
    expect(screen.getAllByRole("listitem")).toHaveLength(50);
    expect(group("Formation expirée").querySelector("summary")).toHaveTextContent(/62$/);
    await userEvent.click(screen.getByRole("button", { name: "Voir les 12 autres" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(62);
    expect(screen.queryByRole("button", { name: /^Voir les/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Personne 50" })).toHaveFocus();
  });

  it("one more row is said in the singular", () => {
    const rows = Array.from({ length: 51 }, (_, i) =>
      row(`n${String(i)}`, `Personne ${String(i)}`, link("Inscrire", "/x")),
    );
    render(ui([{ ...expired, rows }], true));
    expect(screen.getByRole("button", { name: "Voir l'autre" })).toBeInTheDocument();
  });

  it("nothing: what the page says", () => {
    render(ui([]));
    expect(screen.getByText("Rien à corriger.")).toBeInTheDocument();
  });
});

describe("the forms opened from a row", () => {
  it("NIVOL: starts from the wrong one, says it is saved, and keeps the focus in the list", async () => {
    const { rerender } = render(ui([nivol], true));
    await userEvent.click(
      screen.getByRole("button", { name: "Corriger, Lina Inventée, Message p3" }),
    );
    const dialog = within(screen.getByRole("dialog", { name: "Corriger le NIVOL" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/^Lina Inventée\. /);
    const field = dialog.getByLabelText(/NIVOL corrigé/);
    expect(field).toHaveValue("123");
    await userEvent.clear(field);
    await userEvent.type(field, "00000000001A");
    await userEvent.type(dialog.getByLabelText(/Motif/), "Faute de frappe");
    await userEvent.click(dialog.getByRole("button", { name: "Corriger" }));
    expect(correctNivolAction).toHaveBeenCalledWith({
      personId: "p3",
      nivol: "00000000001A",
      reason: "Faute de frappe",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("NIVOL de Lina Inventée corrigé");
    // The last row goes away: the message and the focus stay.
    rerender(ui([], true));
    expect(screen.getByText("Rien à corriger.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("NIVOL de Lina Inventée corrigé");
    await waitFor(() => {
      expect(screen.getByRole("group", { name: "Fiches à corriger" })).toHaveFocus();
    });
  });

  it("B3: a date in the row, never an outcome, and « Vérifier » records it", async () => {
    render(ui([b3], true));
    expect(screen.getByText("Dernière vérification le 02/03/2025.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/mention/i);
    await userEvent.click(
      screen.getByRole("button", {
        name: "Vérifier, Karim Fictif, Dernière vérification le 02/03/2025",
      }),
    );
    const dialog = within(screen.getByRole("dialog", { name: "Vérification du B3" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/^Karim Fictif\. /);
    expect(dialog.getByLabelText(/Date de vérification/)).toHaveValue("2026-12-30");
    await userEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
    expect(recordB3Action).toHaveBeenCalledWith({
      personId: "p4",
      checkedAt: "2026-12-30",
      status: "CLEAR",
    });
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("B3 de Karim Fictif vérifié");
    expect(status).not.toHaveTextContent(/mention/i);
  });

  it("closed without saving: the focus goes back to the button, nothing is said", async () => {
    render(ui([b3], true));
    await userEvent.click(
      screen.getByRole("button", {
        name: "Vérifier, Karim Fictif, Dernière vérification le 02/03/2025",
      }),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Vérifier, Karim Fictif, Dernière vérification le 02/03/2025",
        }),
      ).toHaveFocus();
    });
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
  });

  it("a refusal stays in the form", async () => {
    recordB3Action.mockResolvedValue({ ok: false, error: "Déjà vérifié cette année." });
    render(ui([b3], true));
    await userEvent.click(
      screen.getByRole("button", {
        name: "Vérifier, Karim Fictif, Dernière vérification le 02/03/2025",
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Déjà vérifié cette année.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
