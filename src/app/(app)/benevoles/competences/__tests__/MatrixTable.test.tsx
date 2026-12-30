import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MatrixView } from "@/server/services/matrix";
import { MatrixTable } from "../MatrixTable";

const actions = vi.hoisted(() => ({
  matrixCellAction: vi.fn(),
  recordForPersonAction: vi.fn(),
  updateRecordForPersonAction: vi.fn(),
  cancelRecordForPersonAction: vi.fn(),
}));
vi.mock("@/app/(app)/formations/actions", () => actions);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));

const TODAY = "2026-12-29";
const cell = { symbol: "", label: "PSE : aucune", tone: "muted" };
const view = {
  category: null,
  columns: [{ id: "r1", code: "PSE", label: "Premiers secours en équipe" }],
  rows: [
    {
      id: "p1",
      ref: "P-00001",
      name: "Exemple Louise",
      status: "ACTIVE",
      canWrite: true,
      cells: [cell],
    },
  ],
} as unknown as MatrixView;

beforeEach(() => {
  actions.matrixCellAction.mockResolvedValue({
    ok: true,
    data: {
      cell,
      canWrite: true,
      records: [
        {
          id: "l1",
          result: "PASSED",
          date: "2026-12-01",
          sessionStart: null,
          expiresAt: null,
          place: null,
          comment: null,
        },
      ],
    },
  });
});

describe("the day of a line", () => {
  it("cannot be after today for « Obtenue », may be for « Inscrit »", async () => {
    render(<MatrixTable view={view} today={TODAY} />);
    await userEvent.click(screen.getByRole("button", { name: /PSE : aucune/, hidden: true }));
    await userEvent.click(await screen.findByRole("button", { name: /^Modifier la ligne/ }));
    const line = within(screen.getByTestId("matrix-line"));
    const add = within(screen.getByRole("region", { name: "Ajouter une formation suivie" }));
    for (const form of [line, add]) {
      expect(form.getByLabelText("Date")).toHaveAttribute("max", TODAY);
      await userEvent.selectOptions(form.getByLabelText(/^Résultat/), "REGISTERED");
      expect(form.getByLabelText("Date")).not.toHaveAttribute("max");
    }
  });
});

it("gives the focus back to its cell when the window closes", async () => {
  render(<MatrixTable view={view} today={TODAY} />);
  const button = screen.getByRole("button", { name: /PSE : aucune/ });
  await userEvent.click(button);
  await screen.findByTestId("matrix-cell");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => {
    expect(button).toHaveFocus();
  });
});
