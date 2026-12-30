import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { StatusDialog } from "../PersonActions";

const { changeStatusAction } = vi.hoisted(() => ({ changeStatusAction: vi.fn() }));
vi.mock("../actions", () => ({ changeStatusAction }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<object>()),
  toParisDay: () => new Date("2026-11-06T00:00:00.000Z"),
}));

type Props = React.ComponentProps<typeof StatusDialog>;
const paused = {
  id: "p1",
  status: "PAUSED",
  nivol: "00012345678A",
  legacyImport: false,
  pauseUntil: "2026-11-05",
} as const;
const show = (over: Partial<Props> = {}) => {
  const onOpenChange = vi.fn();
  render(
    <StatusDialog
      person={paused}
      control={{ open: true, onOpenChange, onCloseAutoFocus: vi.fn() }}
      {...over}
    />,
  );
  return onOpenChange;
};
const save = () => userEvent.click(screen.getByRole("button", { name: "Enregistrer le statut" }));
const until = () => screen.getByLabelText(/Nouvelle date de reprise/);

beforeEach(() => {
  vi.clearAllMocks();
  changeStatusAction.mockResolvedValue({ ok: true, data: null });
});

it("« Prolonger la pause »: only its new end, from tomorrow", async () => {
  const onOpenChange = show();
  expect(screen.getByLabelText(/Nouveau statut/)).toHaveDisplayValue("Prolonger la pause");
  // The pause has begun: its start does not change.
  expect(screen.queryByLabelText("Début de la pause")).toBeNull();
  await save();
  expect(until()).toHaveAccessibleDescription(/^Choisis la nouvelle date de reprise\./);
  await waitFor(() => {
    expect(until()).toHaveFocus();
  });
  await userEvent.type(until(), "2026-11-06");
  await save();
  expect(until()).toHaveAccessibleDescription(/^Choisis une date à partir de demain\./);
  expect(changeStatusAction).not.toHaveBeenCalled();
  await userEvent.clear(until());
  await userEvent.type(until(), "2026-12-01");
  await save();
  expect(changeStatusAction).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      personId: "p1",
      status: "PAUSED",
      pauseUntil: "2026-12-01",
      // What the window showed.
      seen: { status: "PAUSED", pauseUntil: "2026-11-05" },
    }),
  );
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("a new pause keeps its start, its end and why", async () => {
  show({ person: { ...paused, status: "ACTIVE", pauseUntil: null } });
  await userEvent.selectOptions(screen.getByLabelText(/Nouveau statut/), "En pause");
  expect(screen.getByLabelText("Début de la pause")).toBeInTheDocument();
  expect(screen.getByLabelText("Reprise prévue")).toBeInTheDocument();
  await save();
  expect(changeStatusAction).toHaveBeenCalledWith(
    expect.objectContaining({ status: "PAUSED", seen: { status: "ACTIVE", pauseUntil: null } }),
  );
});

it("tells the list what was saved", async () => {
  const onSaved = vi.fn();
  show({ onSaved, name: "Lina Morel" });
  // Nothing around the dialog says whose status it is.
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/^Lina Morel\. /);
  await userEvent.type(until(), "2026-12-01");
  await save();
  expect(onSaved).toHaveBeenLastCalledWith(
    "Pause prolongée jusqu'au mardi 1er décembre, Lina Morel.",
  );
  await userEvent.selectOptions(screen.getByLabelText(/Nouveau statut/), "Actif");
  await save();
  expect(onSaved).toHaveBeenLastCalledWith("Statut enregistré : Actif, Lina Morel.");
});

it("changed meanwhile: says so, offers « Recharger », then the list decides", async () => {
  changeStatusAction.mockResolvedValue({
    ok: false,
    error: "Son statut a changé entre-temps. Recharge la page.",
  });
  const onReloaded = vi.fn();
  show({ onReloaded });
  await userEvent.type(until(), "2026-12-01");
  await save();
  expect(await screen.findByRole("alert")).toHaveTextContent("Son statut a changé entre-temps");
  expect(until()).toHaveValue("2026-12-01");
  await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
  await waitFor(() => {
    expect(onReloaded).toHaveBeenCalledOnce();
  });
});
