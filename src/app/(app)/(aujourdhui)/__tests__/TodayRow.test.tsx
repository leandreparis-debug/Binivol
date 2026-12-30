import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodayLine } from "@/server/today";
import { TodayList } from "../TodayList";
import { arrival, gear, link, pause, point, result, TODAY, todo } from "./lines";

const m = vi.hoisted(() => ({
  setTodoCompletedAction: vi.fn(),
  planCandidacyReminderAction: vi.fn(),
  completeFollowUpAction: vi.fn(),
  planFollowUpAction: vi.fn(),
  validateTrainingAction: vi.fn(),
  moveRegistrationAction: vi.fn(),
  setGearAction: vi.fn(),
  changeStatusAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => {
  const router = { refresh: m.refresh };
  return {
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams(),
    unstable_rethrow: vi.fn(),
  };
});
vi.mock("../actions", () => m);
vi.mock("../arrivalActions", () => m);
vi.mock("../../benevoles/[ref]/followUpActions", () => m);
vi.mock("../../benevoles/[ref]/actions", () => m);
vi.mock("../../formations/actions", () => m);
vi.mock("../../parcours/stagiaires/actions", () => m);
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<object>()),
  toParisDay: () => new Date("2026-11-06T00:00:00.000Z"),
}));

const show = (lines: TodayLine[]) => {
  const list = (now: TodayLine[]) => (
    <TodayList lines={now} view={null} all={false} today={TODAY} withoutFunction={false} />
  );
  const view = render(list(lines));
  return (now: TodayLine[]) => {
    view.rerender(list(now));
  };
};
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => userEvent.click(button(name));
const dialog = async () => within(await screen.findByRole("dialog"));
const said = () => screen.getAllByRole("status").map((s) => s.textContent);
const closed = () =>
  waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });

beforeEach(() => {
  for (const mock of Object.values(m)) mock.mockReset().mockResolvedValue({ ok: true, data: null });
  m.setTodoCompletedAction.mockResolvedValue({ ok: true, data: { id: "t", already: false } });
});

describe("the button of each kind", () => {
  it("a link leads to its page", () => {
    show([link("m1", "Réseau, garde de jour")]);
    expect(
      screen.getByRole("link", {
        name: "Confirmer : Réseau, garde de jour, 3 présences à confirmer",
      }),
    ).toHaveAttribute("href", "/benevoles/missions/m1");
  });

  it("« Noter » records the point", async () => {
    show([point(), todo("t1", "Ranger")]);
    await click("Noter : Louise Martel, Point annuel, avec toi");
    const d = await dialog();
    await userEvent.type(d.getByLabelText("Ce qui s'est dit"), "Entretien fictif.");
    await userEvent.click(d.getByRole("button", { name: "Enregistrer le point" }));
    expect(m.completeFollowUpAction).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ followUpId: "f1", seenDate: "2026-11-03" }),
    );
    await closed();
    expect(said()).toContain("Point fait avec Louise Martel");
    await waitFor(() => {
      expect(button("Terminer : Ranger")).toHaveFocus();
    });
  });

  it("« Appeler » plans the next reminder", async () => {
    show([arrival(), todo("t1", "Ranger")]);
    await click("Appeler : Ascelin Roche, Rappeler pour la rencontre");
    const d = await dialog();
    await userEvent.click(d.getByRole("button", { name: "Enregistrer" }));
    expect(m.planCandidacyReminderAction).toHaveBeenCalledExactlyOnceWith({
      candidacyId: "c1",
      nextAction: "Rappeler pour la rencontre",
      followUpAt: "2026-11-13",
      seenFollowUpAt: "2026-11-03",
      seenNextAction: "Rappeler pour la rencontre",
      seenStage: "MEETING",
    });
    await closed();
    expect(said()).toContain("Prochaine relance le vendredi 13 novembre, Ascelin Roche.");
    await waitFor(() => {
      expect(button("Terminer : Ranger")).toHaveFocus();
    });
  });

  it("« Valider » enters the result of one person", async () => {
    show([result(), todo("t1", "Ranger")]);
    await click("Valider : Hugo Lambert, PSE, résultat à saisir");
    const d = await dialog();
    await userEvent.click(d.getByRole("radio", { name: "Absence" }));
    await userEvent.click(d.getByRole("button", { name: "Enregistrer" }));
    expect(m.validateTrainingAction).toHaveBeenCalledExactlyOnceWith({
      id: "r1",
      outcome: "ABSENT",
      seenDate: "2026-11-02",
    });
    await closed();
    expect(said()).toContain("Résultat enregistré pour Hugo Lambert.");
  });

  it("« Changer le statut » extends a pause with what the line showed", async () => {
    show([pause()]);
    await click("Changer le statut : Lina Morel, Retour de pause prévu mardi 3 novembre");
    const d = await dialog();
    await userEvent.type(d.getByLabelText(/Nouvelle date de reprise/), "2026-12-01");
    await userEvent.click(d.getByRole("button", { name: "Enregistrer le statut" }));
    expect(m.changeStatusAction).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        personId: "p4",
        pauseUntil: "2026-12-01",
        seen: { status: "PAUSED", pauseUntil: "2026-11-03" },
      }),
    );
    await closed();
    expect(said()).toContain("Pause prolongée jusqu'au mardi 1er décembre, Lina Morel.");
    // The only line: the focus stays on the list.
    await waitFor(() => {
      expect(screen.getByRole("region", { name: "À faire" })).toHaveFocus();
    });
  });

  it("« Valider » the discovery of the gear", async () => {
    show([gear()]);
    await click("Valider : Noé Garnier, Découverte du matériel");
    await userEvent.click((await dialog()).getByRole("button", { name: "Enregistrer" }));
    expect(m.setGearAction).toHaveBeenCalledExactlyOnceWith({
      personId: "p5",
      step: "DONE",
      on: "2026-11-03",
      seen: { state: "PLANNED", on: "2026-11-03" },
    });
    await closed();
    expect(said()).toContain("Découverte du matériel faite, Noé Garnier.");
  });
});

describe("two lines about the same person", () => {
  it("their buttons do not have the same name", () => {
    const pse = result();
    const psc = { ...pse, key: "result:s2", reason: "PSC, résultat à saisir" };
    show([pse, psc]);
    const names = screen
      .getAllByRole("button", { name: /^Valider/ })
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([
      "Valider : Hugo Lambert, PSE, résultat à saisir",
      "Valider : Hugo Lambert, PSC, résultat à saisir",
    ]);
  });
});

describe("« Terminer »", () => {
  const a = todo("a", "Commander les gants");
  const b = todo("b", "Ranger le local");
  const c = todo("c", "Appeler la mairie");

  it("says it is done, goes to the next line, then « Annuler » brings it back", async () => {
    const update = show([a, b, c]);
    await click("Terminer : Ranger le local");
    expect(m.setTodoCompletedAction).toHaveBeenCalledExactlyOnceWith({
      todoId: "b",
      completed: true,
    });
    expect(said()).toContain("Tâche terminée.Annuler");
    expect(button("Terminer : Appeler la mairie")).toHaveFocus();
    expect(m.refresh).toHaveBeenCalled();
    update([a, c]);
    expect(button("Terminer : Appeler la mairie")).toHaveFocus();
    await click("Annuler");
    expect(m.setTodoCompletedAction).toHaveBeenLastCalledWith({ todoId: "b", completed: false });
    expect(said()).toContain("Tâche rouverte.");
    update([a, b, c]);
    expect(button("Terminer : Ranger le local")).toHaveFocus();
    // It can be finished again.
    await click("Terminer : Ranger le local");
    expect(m.setTodoCompletedAction).toHaveBeenCalledTimes(3);
  });

  it("the last line goes back to the one before", async () => {
    show([a, b]);
    await click("Terminer : Ranger le local");
    expect(button("Terminer : Commander les gants")).toHaveFocus();
  });

  it("finished meanwhile by somebody else: says so, nothing to undo", async () => {
    m.setTodoCompletedAction.mockResolvedValue({ ok: true, data: { id: "b", already: true } });
    show([a, b, c]);
    await click("Terminer : Ranger le local");
    expect(said()).toContain("Tâche déjà terminée.");
    expect(screen.queryByRole("button", { name: "Annuler" })).toBeNull();
    expect(m.refresh).toHaveBeenCalled();
  });

  it("two clicks send once, even before the page is up to date", async () => {
    let answer: (v: unknown) => void = () => undefined;
    m.setTodoCompletedAction.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    show([a, b]);
    const it = button("Terminer : Commander les gants");
    await userEvent.dblClick(it);
    expect(it).toHaveAttribute("aria-busy", "true");
    expect(it).toHaveFocus();
    await act(async () => {
      answer({ ok: true, data: { id: "a" } });
      await Promise.resolve();
    });
    await userEvent.click(it);
    expect(m.setTodoCompletedAction).toHaveBeenCalledOnce();
  });

  it("a refusal is said in its line, with « Recharger »; then the focus finds a line", async () => {
    m.setTodoCompletedAction.mockResolvedValue({ ok: false, error: "Tâche introuvable." });
    const update = show([a, b]);
    await click("Terminer : Commander les gants");
    const row = within(screen.getAllByTestId("today-line")[0] ?? document.body);
    expect(row.getByRole("alert")).toHaveTextContent("Tâche introuvable.");
    expect(button("Terminer : Commander les gants")).toHaveFocus();
    await userEvent.click(row.getByRole("button", { name: "Recharger" }));
    expect(m.refresh).toHaveBeenCalled();
    update([b]);
    expect(button("Terminer : Ranger le local")).toHaveFocus();
  });

  it("a lost connection is said too", async () => {
    m.setTodoCompletedAction.mockRejectedValue(new TypeError("Failed to fetch"));
    show([a]);
    await click("Terminer : Commander les gants");
    expect(await screen.findByRole("alert")).toHaveTextContent("Connexion perdue");
  });
});

describe("a line that changed meanwhile", () => {
  it("closed without saving, the dialog gives the focus back to its button", async () => {
    show([gear(), result()]);
    await click("Valider : Noé Garnier, Découverte du matériel");
    await dialog();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(button("Valider : Noé Garnier, Découverte du matériel")).toHaveFocus();
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("gone after « Recharger »: the dialog closes, says why, and the next line has the focus", async () => {
    m.setGearAction.mockResolvedValue({ ok: false, error: "Changé. Recharge la page." });
    const update = show([gear(), todo("t1", "Ranger")]);
    m.refresh.mockImplementation(() => {
      update([todo("t1", "Ranger")]);
    });
    await click("Valider : Noé Garnier, Découverte du matériel");
    const d = await dialog();
    await userEvent.click(d.getByRole("button", { name: "Enregistrer" }));
    await userEvent.click(await d.findByRole("button", { name: "Recharger" }));
    await closed();
    expect(said()).toContain("Cette ligne a changé entre-temps, elle n'est plus à faire ici.");
    await waitFor(() => {
      expect(button("Terminer : Ranger")).toHaveFocus();
    });
  });

  it("another point of the same person is not the one that was opened: the text stays, nothing is saved", async () => {
    const update = show([point()]);
    await click("Noter : Louise Martel, Point annuel, avec toi");
    const d = await dialog();
    await userEvent.type(d.getByLabelText("Ce qui s'est dit"), "Entretien fictif.");
    update([point({ id: "f2" })]);
    expect(d.getByRole("alert")).toHaveTextContent("Ce point n'est plus dans la liste");
    expect(d.getByLabelText("Ce qui s'est dit")).toHaveValue("Entretien fictif.");
    expect(d.getByRole("button", { name: "Enregistrer le point" })).toBeDisabled();
  });

  it("closed by mistake, what was typed is kept", async () => {
    show([point(), arrival()]);
    await click("Noter : Louise Martel, Point annuel, avec toi");
    await userEvent.type((await dialog()).getByLabelText("Ce qui s'est dit"), "Bien.");
    await userEvent.keyboard("{Escape}");
    await closed();
    await click("Appeler : Ascelin Roche, Rappeler pour la rencontre");
    const step = (await dialog()).getByLabelText("Prochaine étape");
    await userEvent.clear(step);
    await userEvent.type(step, "Écrire jeudi");
    await userEvent.keyboard("{Escape}");
    await closed();
    await click("Noter : Louise Martel, Point annuel, avec toi");
    expect((await dialog()).getByLabelText("Ce qui s'est dit")).toHaveValue("Bien.");
    await userEvent.keyboard("{Escape}");
    await closed();
    await click("Appeler : Ascelin Roche, Rappeler pour la rencontre");
    expect((await dialog()).getByLabelText("Prochaine étape")).toHaveValue("Écrire jeudi");
  });

  it("a late answer does not close the dialog of another line", async () => {
    let answer: (v: unknown) => void = () => undefined;
    m.setGearAction.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    show([gear(), result()]);
    await click("Valider : Noé Garnier, Découverte du matériel");
    await userEvent.click((await dialog()).getByRole("button", { name: "Enregistrer" }));
    await userEvent.keyboard("{Escape}");
    await closed();
    await click("Valider : Hugo Lambert, PSE, résultat à saisir");
    await dialog();
    await act(async () => {
      answer({ ok: true, data: null });
      await Promise.resolve();
    });
    expect(screen.getByRole("dialog", { name: "Valider la formation" })).toBeInTheDocument();
    expect(document.body).toHaveTextContent("Découverte du matériel faite, Noé Garnier.");
  });
});

describe("typed, closed, then changed by a colleague", () => {
  it("a candidate: what was seen when typing started is sent, then « Recharger »", async () => {
    const update = show([arrival()]);
    const name = "Appeler : Ascelin Roche, Rappeler pour la rencontre";
    await click(name);
    const first = await dialog();
    await userEvent.type(first.getByLabelText("Prochaine étape"), " demain");
    await userEvent.keyboard("{Escape}");
    await closed();
    const hers = arrival({ nextAction: "Envoyer le dossier", followUpAt: "2026-11-05" });
    update([hers]);
    m.planCandidacyReminderAction.mockResolvedValue({
      ok: false,
      error: "La candidature a changé entre-temps : recharge la page.",
    });
    await click(name);
    const again = await dialog();
    expect(again.getByLabelText("Prochaine étape")).toHaveValue(
      "Rappeler pour la rencontre demain",
    );
    await userEvent.click(again.getByRole("button", { name: "Enregistrer" }));
    expect(m.planCandidacyReminderAction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        seenNextAction: "Rappeler pour la rencontre",
        seenFollowUpAt: "2026-11-03",
      }),
    );
    await userEvent.click(await again.findByRole("button", { name: "Recharger" }));
    expect(await again.findByText(/La page est à jour/)).toHaveTextContent("Envoyer le dossier");
    await userEvent.click(again.getByRole("button", { name: "Enregistrer" }));
    expect(m.planCandidacyReminderAction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        nextAction: "Rappeler pour la rencontre demain",
        seenNextAction: "Envoyer le dossier",
        seenFollowUpAt: "2026-11-05",
      }),
    );
  });

  it("a point: the same", async () => {
    const update = show([point()]);
    const name = "Noter : Louise Martel, Point annuel, avec toi";
    await click(name);
    await userEvent.type((await dialog()).getByLabelText("Ce qui s'est dit"), "Texte fictif");
    await userEvent.keyboard("{Escape}");
    await closed();
    const moved = point();
    if (moved.action.type === "point")
      moved.action.point.scheduledAt = new Date("2026-11-05T00:00:00.000Z");
    update([moved]);
    m.completeFollowUpAction.mockResolvedValue({
      ok: false,
      error: "Le point a changé. Recharge la page.",
    });
    await click(name);
    const again = await dialog();
    await userEvent.click(again.getByRole("button", { name: "Enregistrer le point" }));
    expect(m.completeFollowUpAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ summary: "Texte fictif", seenDate: "2026-11-03" }),
    );
    await userEvent.click(await again.findByRole("button", { name: "Recharger" }));
    await again.findByText(/La page est à jour/);
    await userEvent.click(again.getByRole("button", { name: "Enregistrer le point" }));
    expect(m.completeFollowUpAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ summary: "Texte fictif", seenDate: "2026-11-05" }),
    );
  });
});
