import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { PointList, type PointRow } from "../PointList";

const { completeFollowUpAction, planFollowUpAction, refresh } = vi.hoisted(() => ({
  completeFollowUpAction: vi.fn(),
  planFollowUpAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("../../[ref]/followUpActions", () => ({ completeFollowUpAction, planFollowUpAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), unstable_rethrow: vi.fn() }));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const today = day("2026-11-06");
const basile: PointRow = {
  id: "f1",
  personId: "p1",
  ref: "P-00001",
  name: "Basile Moreau",
  kind: "ANNUAL",
  scheduledAt: day("2026-10-28"),
  owner: "Sofia Lambert",
  phone: "0639980064",
  email: "basile@exemple.test",
  otherOpenAt: null,
};

const show = (points: PointRow[] = [basile]) => {
  const props = {
    title: "Points à faire",
    today,
    empty: "Aucun point à faire dans le mois qui vient.",
  };
  const view = render(<PointList points={points} {...props} />);
  return {
    update: (next: PointRow[]) => {
      view.rerender(<PointList points={next} {...props} />);
    },
  };
};
const open = async (name = "Basile Moreau") => {
  await userEvent.click(screen.getByRole("button", { name: `Faire le point avec ${name}` }));
  return within(screen.getByRole("dialog", { name }));
};
const report = "Entretien fictif.";

beforeEach(() => {
  vi.clearAllMocks();
  completeFollowUpAction.mockResolvedValue({ ok: true, data: { nextFollowUpId: "f2" } });
  planFollowUpAction.mockResolvedValue({ ok: true, data: { id: "f1", moved: true } });
});

it("says who, what, with whom and when; a late point says it in words", () => {
  show([
    basile,
    { ...basile, id: "f2", name: "Anne Dufour", scheduledAt: day("2026-11-10"), owner: "toi" },
    { ...basile, id: "f3", name: "Lina Morel", scheduledAt: today, owner: null },
  ]);
  const [late, soon, now] = screen.getAllByRole("listitem");
  expect(late).toHaveTextContent("Point annuel, avec Sofia Lambert");
  expect(late).toHaveTextContent("En retard, prévu le 28 octobre");
  expect(
    within(late ?? document.body).getByRole("link", { name: "Basile Moreau" }),
  ).toHaveAttribute("href", "/benevoles/P-00001?onglet=activite#suivi");
  expect(soon).toHaveTextContent("Point annuel, avec toi");
  expect(soon).toHaveTextContent("Mardi 10 novembre");
  expect(soon).not.toHaveTextContent("En retard");
  expect(now).toHaveTextContent("Aujourd'hui");
  expect(now).not.toHaveTextContent("avec");
});

it("« Enregistrer le point »: what was said, and the next one in a year", async () => {
  const { update } = show();
  const dialog = await open();
  expect(dialog.getByText("Point annuel, prévu le 28 octobre")).toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "Téléphone, Basile Moreau" })).toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "Dans un an" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(dialog.getByText("Prochain point le samedi 6 novembre 2027.")).toBeInTheDocument();
  const text = dialog.getByLabelText("Ce qui s'est dit");
  expect(text).toHaveAttribute("maxlength", "2000");
  expect(text).toHaveAccessibleDescription(/Il n'apparaît dans aucune liste/);
  await userEvent.type(text, report);
  await userEvent.click(dialog.getByRole("button", { name: "Enregistrer le point" }));
  expect(completeFollowUpAction).toHaveBeenCalledExactlyOnceWith({
    followUpId: "f1",
    doneAt: "2026-11-06",
    summary: report,
    nextDate: "2027-11-06",
    nextKind: "ANNUAL",
    seenDate: "2026-10-28",
  });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(refresh).toHaveBeenCalled();
  expect(screen.getByRole("status")).toHaveTextContent("Point fait avec Basile Moreau");
  // Her row goes away: the focus stays on the block.
  expect(screen.getByRole("region", { name: "Points à faire" })).toHaveFocus();
  update([]);
  expect(screen.getByText("Aucun point à faire dans le mois qui vient.")).toBeInTheDocument();
  expect(screen.getByRole("status")).toBeInTheDocument();
});

it("a next point in 3 or 6 months is not an annual one", async () => {
  show();
  const dialog = await open();
  await userEvent.click(dialog.getByRole("button", { name: "Dans 6 mois" }));
  expect(dialog.getByText("Prochain point le jeudi 6 mai 2027.")).toBeInTheDocument();
  await userEvent.click(dialog.getByRole("button", { name: "Dans 3 mois" }));
  expect(dialog.getByText("Prochain point le samedi 6 février 2027.")).toBeInTheDocument();
  await userEvent.click(dialog.getByRole("button", { name: "Enregistrer le point" }));
  expect(completeFollowUpAction).toHaveBeenCalledWith(
    expect.objectContaining({ nextDate: "2027-02-06", nextKind: "OTHER" }),
  );
});

it("« Reporter d'une semaine » moves the point to today + 7", async () => {
  show();
  const dialog = await open();
  await userEvent.click(dialog.getByRole("button", { name: "Reporter d'une semaine" }));
  expect(planFollowUpAction).toHaveBeenCalledExactlyOnceWith({
    personId: "p1",
    date: "2026-11-13",
    seenDate: "2026-10-28",
  });
  expect(completeFollowUpAction).not.toHaveBeenCalled();
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Point reporté au vendredi 13 novembre",
  );
});

it("« Reporter » is not offered when it would bring the point forward", async () => {
  show([{ ...basile, scheduledAt: day("2026-11-13") }]);
  const dialog = await open();
  expect(dialog.queryByRole("button", { name: /Reporter/ })).toBeNull();
});

it("two open points: « Reporter » on the earliest only, and no next one to choose", async () => {
  const later = { ...basile, id: "f2", name: "Anne Dufour", scheduledAt: day("2026-11-10") };
  show([
    { ...basile, otherOpenAt: day("2026-11-20") },
    { ...later, otherOpenAt: day("2026-11-02") },
  ]);
  const first = await open();
  expect(first.getByRole("button", { name: "Reporter d'une semaine" })).toBeInTheDocument();
  expect(first.queryByRole("button", { name: "Dans un an" })).toBeNull();
  expect(
    first.getByText("Un autre point est déjà prévu le vendredi 20 novembre."),
  ).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  const second = await open("Anne Dufour");
  expect(second.queryByRole("button", { name: /Reporter/ })).toBeNull();
  await userEvent.click(second.getByRole("button", { name: "Enregistrer le point" }));
  // The other one is late: its date cannot be a next date.
  expect(completeFollowUpAction).toHaveBeenCalledWith(
    expect.objectContaining({ followUpId: "f2", nextDate: "", nextKind: undefined }),
  );
});

it("somebody else changed the point: the message, and what was typed stays", async () => {
  const error = "Le point a changé. Recharge la page.";
  completeFollowUpAction.mockResolvedValue({ ok: false, error });
  show();
  const dialog = await open();
  await userEvent.type(dialog.getByLabelText("Ce qui s'est dit"), report);
  await userEvent.click(dialog.getByRole("button", { name: "Enregistrer le point" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(error);
  expect(dialog.getByLabelText("Ce qui s'est dit")).toHaveValue(report);
  expect(dialog.getByRole("button", { name: "Recharger" })).toBeInTheDocument();
  // Closed by mistake: still there.
  await userEvent.keyboard("{Escape}");
  expect((await open()).getByLabelText("Ce qui s'est dit")).toHaveValue(report);
});

it("« Recharger » and the point is gone: the text stays, nothing can be saved", async () => {
  const error = "Le point a changé. Recharge la page.";
  completeFollowUpAction.mockResolvedValue({ ok: false, error });
  const anne = { ...basile, id: "f2", name: "Anne Dufour" };
  const { update } = show([basile, anne]);
  const dialog = await open();
  await userEvent.type(dialog.getByLabelText("Ce qui s'est dit"), report);
  await userEvent.click(dialog.getByRole("button", { name: "Enregistrer le point" }));
  expect(await dialog.findByRole("button", { name: "Recharger" })).toBeInTheDocument();
  await waitFor(() => {
    expect(dialog.getByRole("button", { name: "Enregistrer le point" })).toBeEnabled();
  });
  await userEvent.click(dialog.getByRole("button", { name: "Recharger" }));
  expect(refresh).toHaveBeenCalled();
  update([anne]);
  expect(dialog.getByLabelText("Ce qui s'est dit")).toHaveValue(report);
  expect(dialog.getByRole("alert")).toHaveTextContent(
    "Ce point n'est plus dans la liste, copie ton texte avant de fermer.",
  );
  expect(dialog.getByRole("alert")).toHaveFocus();
  expect(dialog.queryByRole("status")).toBeNull();
  expect(dialog.getByRole("button", { name: "Enregistrer le point" })).toBeDisabled();
  expect(dialog.queryByRole("button", { name: /Reporter/ })).toBeNull();
  expect(dialog.getByRole("link", { name: /^Ouvrir sa fiche/ })).toHaveAttribute(
    "href",
    "/benevoles/P-00001?onglet=activite#suivi",
  );
  // The last row too: the list is empty, the dialog is still there.
  update([]);
  expect(dialog.getByLabelText("Ce qui s'est dit")).toHaveValue(report);
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => {
    expect(screen.getByRole("region", { name: "Points à faire" })).toHaveFocus();
  });
});

it("« Recharger » and the point was moved: the text stays, the new date is sent", async () => {
  const error = "Le point a changé. Recharge la page.";
  completeFollowUpAction.mockResolvedValueOnce({ ok: false, error });
  const { update } = show();
  const dialog = await open();
  await userEvent.type(dialog.getByLabelText("Ce qui s'est dit"), report);
  await userEvent.click(dialog.getByRole("button", { name: "Enregistrer le point" }));
  expect(await dialog.findByRole("button", { name: "Recharger" })).toBeInTheDocument();
  await waitFor(() => {
    expect(dialog.getByRole("button", { name: "Enregistrer le point" })).toBeEnabled();
  });
  // The new page arrives with the refresh.
  refresh.mockImplementationOnce(() => {
    update([{ ...basile, scheduledAt: day("2026-11-10") }]);
  });
  await userEvent.click(dialog.getByRole("button", { name: "Recharger" }));
  expect(await dialog.findByRole("status")).toHaveTextContent("La page est à jour.");
  await userEvent.click(dialog.getByRole("button", { name: "Enregistrer le point" }));
  expect(completeFollowUpAction).toHaveBeenLastCalledWith(
    expect.objectContaining({ summary: report, seenDate: "2026-11-10" }),
  );
});

it("each point keeps its own text; closing gives the focus back to its button", async () => {
  show([basile, { ...basile, id: "f2", name: "Anne Dufour" }]);
  await userEvent.type((await open()).getByLabelText("Ce qui s'est dit"), report);
  await userEvent.keyboard("{Escape}");
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Faire le point avec Basile Moreau" })).toHaveFocus();
  });
  expect((await open("Anne Dufour")).getByLabelText("Ce qui s'est dit")).toHaveValue("");
});

it("closed while saving: the late answer leaves the dialog opened since", async () => {
  let answer: (result: unknown) => void = () => undefined;
  completeFollowUpAction.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  show([basile, { ...basile, id: "f2", name: "Anne Dufour" }]);
  await userEvent.click((await open()).getByRole("button", { name: "Enregistrer le point" }));
  await userEvent.keyboard("{Escape}");
  const second = await open("Anne Dufour");
  await userEvent.click(second.getByRole("button", { name: "Dans 3 mois" }));
  await userEvent.type(second.getByLabelText("Ce qui s'est dit"), report);
  answer({ ok: true, data: { nextFollowUpId: null } });
  expect(await screen.findByText("Point fait avec Basile Moreau")).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Anne Dufour" })).toBeInTheDocument();
  expect(second.getByRole("button", { name: "Dans 3 mois" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(second.getByLabelText("Ce qui s'est dit")).toHaveValue(report);
});

it("two clicks send one point", async () => {
  completeFollowUpAction.mockReturnValue(new Promise(() => undefined));
  show();
  const dialog = await open();
  await userEvent.dblClick(dialog.getByRole("button", { name: "Enregistrer le point" }));
  expect(dialog.getByRole("button", { name: "Reporter d'une semaine" })).toBeDisabled();
  expect(completeFollowUpAction).toHaveBeenCalledTimes(1);
});
