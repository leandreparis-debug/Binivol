import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NeedGroup } from "@/server/services/trainingNeeds";
import type { NeedReason } from "@/server/trainingNeeds";
import { needReasonText } from "../dateText";
import { RegisterBoard } from "../RegisterBoard";
import { RegisterForm, type KnownDate } from "../RegisterForm";

const actions = vi.hoisted(() => ({ recordGroupAction: vi.fn(), removeWishAction: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../actions", () => actions);
vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ refresh }),
}));

const at = new Date("2026-11-12T00:00:00.000Z");
const wish: NeedReason = { kind: "WISH", at, priority: 0, comment: null };

const group: NeedGroup = {
  referenceId: "r1",
  code: "PSE1",
  label: "Premiers secours en équipe",
  people: [
    {
      personId: "p1",
      referenceId: "r1",
      ref: "B-001",
      name: "Alice Fictive",
      wishId: "w1",
      reasons: [wish, { kind: "EXPIRED", at }],
    },
    {
      personId: "p2",
      referenceId: "r1",
      ref: "B-002",
      name: "Noa Fictive",
      wishId: "w2",
      reasons: [wish],
    },
    {
      personId: "p3",
      referenceId: "r1",
      ref: "B-003",
      name: "Sam Fictif",
      wishId: null,
      reasons: [{ kind: "ABSENT", at }],
    },
  ],
};
const date = (sessionId: string | null, day: string, started = false): KnownDate => ({
  sessionId,
  day,
  label: day,
  started,
});
const dates = [date("s1", "2027-01-12")];
const saved = { ok: true, data: { saved: true, recordIds: ["a", "b"], warnings: [] } };

const box = (name: string) => screen.getByRole("checkbox", { name: new RegExp(name) });
const row = (name: string) => box(name).closest("li") as HTMLElement;
const submit = () => userEvent.click(screen.getByRole("button", { name: /^Inscrire/ }));
/** What is read out as wrong: the field, and that nothing was saved. */
const alerts = () => screen.getAllByRole("alert").map((a) => a.textContent);

const page = (known: KnownDate[], card = true) => (
  <RegisterBoard>{card && <RegisterForm group={group} dates={known} />}</RegisterBoard>
);
const dateField = () => screen.getByLabelText<HTMLSelectElement>("Date");
const chosenDay = () => dateField().selectedOptions[0]?.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  actions.recordGroupAction.mockResolvedValue(saved);
  actions.removeWishAction.mockResolvedValue({ ok: true, data: null });
});

describe("why somebody is in « À inscrire »", () => {
  it("has a text for every reason", () => {
    const texts: Record<NeedReason["kind"], [NeedReason, string]> = {
      WISH: [wish, "Demande du 12/11/2026"],
      FAILED: [{ kind: "FAILED", at }, "Pas obtenue le 12/11/2026"],
      ABSENT: [{ kind: "ABSENT", at }, "Absence le 12/11/2026"],
      DATE_CANCELLED: [{ kind: "DATE_CANCELLED", at }, "Date du 12/11/2026 annulée"],
      EXPIRED: [{ kind: "EXPIRED", at }, "Expirée, valable jusqu'au 12/11/2026"],
      EXPIRING: [{ kind: "EXPIRING", at }, "Expire le 12/11/2026"],
      NO_DATE: [{ kind: "NO_DATE" }, "Inscription sans date"],
      CORE_MODULE: [{ kind: "CORE_MODULE" }, "Module du tronc commun"],
      COMPANION: [{ kind: "COMPANION", of: "PSE" }, "Tronc commun PSE"],
      YEARLY: [{ kind: "YEARLY", of: "F_CI" }, "À faire chaque année"],
      PSE_READY: [{ kind: "PSE_READY" }, "Parcours terminé"],
    };
    for (const [reason, text] of Object.values(texts)) expect(needReasonText(reason)).toBe(text);
  });

  it("says when the date of a failure or an absence is unknown", () => {
    expect(needReasonText({ kind: "FAILED", at: null })).toBe("Pas obtenue, date inconnue");
    expect(needReasonText({ kind: "ABSENT", at: null })).toBe("Absence, date inconnue");
  });

  it("a request for a training still valid says so", () => {
    const asked = {
      kind: "WISH",
      at,
      priority: 2,
      comment: "Le samedi",
      stillValid: true,
    } as const;
    expect(needReasonText(asked)).toBe(
      "Demande du 12/11/2026, formation encore valide, priorité 2 : Le samedi",
    );
  });

  it("keeps the priority and the comment of a request", () => {
    expect(needReasonText({ kind: "WISH", at, priority: 2, comment: "Le samedi" })).toBe(
      "Demande du 12/11/2026, priorité 2 : Le samedi",
    );
  });

  it("shows every reason of each person", () => {
    render(<RegisterForm group={group} dates={dates} />);
    expect(row("Alice")).toHaveTextContent("Demande du 12/11/2026");
    expect(row("Alice")).toHaveTextContent("Expirée, valable jusqu'au 12/11/2026");
    expect(document.body.textContent).not.toMatch(/\bplaces?\b|stagiaire|·|→/i);
  });
});

describe("somebody who cannot be registered for the PSE yet", () => {
  const [alice, noa, sam] = group.people;
  if (!alice || !noa || !sam) throw new Error("group");
  const blocked: NeedGroup = {
    ...group,
    people: [
      { ...alice, blocked: [{ kind: "GEAR" }, { kind: "POST" }] },
      { ...noa, blocked: [{ kind: "NIVOL" }] },
      sam,
    ],
  };
  const line = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

  it("not-ready PSE wish has no box, says what is missing, keeps its other actions", () => {
    render(<RegisterForm group={blocked} dates={dates} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(line("Alice Fictive")).toHaveTextContent("Demande du 12/11/2026");
    expect(line("Alice Fictive")).toHaveTextContent(
      "Terrain à finir. Il manque : matériel, poste de secours.",
    );
    expect(line("Noa Fictive")).toHaveTextContent("Il manque : NIVOL.");
    expect(line("Noa Fictive")).not.toHaveTextContent("Terrain");
    expect(
      screen.getByRole("button", { name: "Retirer la demande de Alice Fictive" }),
    ).toBeInTheDocument();
  });

  it("nobody to register: neither date nor « Inscrire »", () => {
    render(
      <RegisterForm group={{ ...blocked, people: blocked.people.slice(0, 2) }} dates={dates} />,
    );
    expect(screen.queryByLabelText("Date")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Inscrire/ })).toBeNull();
  });

  it("somebody ticked, blocked since, is not sent", async () => {
    const { rerender } = render(<RegisterForm group={group} dates={dates} />);
    await userEvent.click(box("Alice"));
    await userEvent.click(box("Sam"));
    rerender(<RegisterForm group={blocked} dates={dates} />);
    await submit();
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({ personIds: ["p3"] }),
    );
  });
});

describe("register from « À inscrire »", () => {
  it("registers the ticked people on a known date", async () => {
    render(page(dates));
    await userEvent.click(box("Alice"));
    await userEvent.click(box("Noa"));
    await submit();
    expect(actions.recordGroupAction).toHaveBeenCalledWith({
      referenceId: "r1",
      result: "REGISTERED",
      personIds: ["p1", "p2"],
      sessionId: "s1",
      seenDate: "2027-01-12",
      date: "",
      acceptedWarnings: null,
    });
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("2 personnes inscrites le 12/01/2027.");
    });
  });

  it("asks the day of « Autre date » before anything is sent", async () => {
    render(<RegisterForm group={group} dates={dates} />);
    await userEvent.click(box("Sam"));
    await userEvent.selectOptions(screen.getByLabelText("Date"), "Autre date");
    await submit();
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
    expect(alerts()).toEqual(
      expect.arrayContaining(["Choisis le jour.", "Rien n'est enregistré."]),
    );

    await userEvent.type(screen.getByLabelText(/Jour/), "2027-02-03");
    await submit();
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({ personIds: ["p3"], sessionId: null, date: "2027-02-03" }),
    );
  });

  it("starts on « Autre date » when no date is known", () => {
    render(<RegisterForm group={group} dates={[]} />);
    expect(screen.getByLabelText(/Jour/)).toBeInTheDocument();
  });

  it("asks for somebody to be ticked", async () => {
    render(<RegisterForm group={group} dates={dates} />);
    await submit();
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
    expect(alerts()).toContain("Choisis au moins une personne.");
  });

  it("never saves on Enter, and keeps the ticks when the connection is lost", async () => {
    actions.recordGroupAction.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<RegisterForm group={group} dates={[]} />);
    await userEvent.click(box("Alice"));
    await userEvent.type(screen.getByLabelText(/Jour/), "2027-02-03{Enter}");
    expect(actions.recordGroupAction).not.toHaveBeenCalled();

    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Connexion perdue.");
    expect(box("Alice")).toBeChecked();
  });

  it("shows the warnings and saves once they are accepted", async () => {
    actions.recordGroupAction.mockResolvedValueOnce({
      ok: true,
      data: {
        saved: false,
        warnings: [{ code: "NOT_PRESENT", message: "Avertissement fictif." }],
        warningsKey: "k",
      },
    });
    render(<RegisterForm group={group} dates={dates} />);
    await userEvent.click(box("Alice"));
    await submit();
    expect(await screen.findByText("Avertissement fictif.")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Enregistrer quand même" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer quand même" }));
    expect(actions.recordGroupAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ personIds: ["p1"], acceptedWarnings: "k" }),
    );
  });
});

describe("the chosen date never changes by itself", () => {
  const later = date("s2", "2027-02-20");
  const known = [date(null, "2027-01-12"), later];
  const tick = () => userEvent.click(box("Alice"));

  it("is named by the button", async () => {
    render(page(known));
    await tick();
    expect(screen.getByRole("button", { name: "Inscrire 1 personne le 12/01/2027" })).toBeEnabled();
  });

  it("stays when its session is created meanwhile", async () => {
    const view = render(page([date("s0", "2027-01-05"), ...known]));
    await userEvent.selectOptions(dateField(), "2027-01-12");
    await tick();
    view.rerender(page([date("s0", "2027-01-05"), date("s9", "2027-01-12"), later]));
    expect(chosenDay()).toBe("2027-01-12");
    await submit();
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s9", date: "" }),
    );
  });

  it("is asked again when it is cancelled, ticks kept", async () => {
    const view = render(page(known));
    await tick();
    view.rerender(page([later]));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "La date du 12/01/2027 n'est plus proposée. Choisis une autre date.",
    );
    expect(box("Alice")).toBeChecked();
    expect(screen.getByRole("button", { name: "Inscrire 1 personne" })).toBeEnabled();
    await submit();
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
    await userEvent.selectOptions(dateField(), "2027-02-20");
    await submit();
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s2" }),
    );
  });

  it("stays when an earlier date is added", () => {
    const view = render(page(known));
    view.rerender(page([date("s0", "2027-01-02"), ...known]));
    expect(chosenDay()).toBe("2027-01-12");
  });

  it("tells two dates of the same day apart", async () => {
    render(page([date("s1", "2027-01-12"), date("s3", "2027-01-12")]));
    await userEvent.selectOptions(dateField(), "2027-01-12|s3");
    await tick();
    await submit();
    expect(actions.recordGroupAction).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s3" }),
    );
  });

  it("is not a course already started unless picked", () => {
    render(page([date("s0", "2026-12-01", true), date("s2", "2027-02-20")]));
    expect(chosenDay()).toBe("2027-02-20");
  });

  it("is asked when only started courses are known", async () => {
    render(page([date("s0", "2026-12-01", true)]));
    expect(chosenDay()).toBe("Choisis une date");
    await tick();
    await submit();
    expect(actions.recordGroupAction).not.toHaveBeenCalled();
  });
});

describe("a date moved by somebody else", () => {
  it("is refused, then asked again after « Recharger », ticks kept", async () => {
    actions.recordGroupAction.mockResolvedValueOnce({
      ok: false,
      error: "Cette date a changé. Recharge la page.",
    });
    function View() {
      const [known, setKnown] = useState(dates);
      refresh.mockImplementation(() => {
        setKnown([date("s1", "2027-01-19")]);
      });
      return page(known);
    }
    render(<View />);
    await userEvent.click(box("Alice"));
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette date a changé.");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Inscrire/ })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(await screen.findByText(/n'est plus proposée/)).toHaveTextContent(
      "La date du 12/01/2027 n'est plus proposée. Choisis une autre date.",
    );
    expect(box("Alice")).toBeChecked();
    await userEvent.selectOptions(dateField(), "2027-01-19");
    await submit();
    expect(actions.recordGroupAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: "s1", seenDate: "2027-01-19", personIds: ["p1"] }),
    );
  });
});

describe("the confirmation outlives the card", () => {
  it("is read at page level after the last people are registered", async () => {
    const view = render(page(dates));
    await userEvent.click(box("Alice"));
    await submit();
    await screen.findByText("2 personnes inscrites le 12/01/2027.");
    view.rerender(page(dates, false));
    expect(screen.getByRole("status")).toHaveTextContent("2 personnes inscrites le 12/01/2027.");
    expect(screen.getByRole("status")).toHaveFocus();
  });

  it("is read at page level after a request is removed", async () => {
    const view = render(page(dates));
    await userEvent.click(
      screen.getByRole("button", { name: "Retirer la demande de Noa Fictive" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Retirer la demande" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveFocus();
    });
    view.rerender(page(dates, false));
    expect(screen.getByRole("status")).toHaveTextContent(
      "La demande de Noa Fictive pour PSE1 est retirée.",
    );
    expect(screen.getByRole("status")).toHaveFocus();
  });
});

describe("« Retirer la demande »", () => {
  const removeName = (name: string) => ({ name: `Retirer la demande de ${name}` });
  const button = (name: string) => screen.queryByRole("button", removeName(name));
  const open = (name: string) => userEvent.click(screen.getByRole("button", removeName(name)));

  it("is offered only where there is a request", () => {
    render(<RegisterForm group={group} dates={dates} />);
    expect(button("Alice Fictive")).toBeInTheDocument();
    expect(button("Sam Fictif")).not.toBeInTheDocument();
  });

  it("says what keeps the person in the list, then removes on confirmation", async () => {
    render(<RegisterForm group={group} dates={dates} />);
    await open("Alice Fictive");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Alice Fictive reste dans À inscrire : Expirée, valable jusqu'au 12/11/2026.",
    );
    expect(actions.removeWishAction).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Retirer la demande" }));
    expect(actions.removeWishAction).toHaveBeenCalledWith({ id: "w1" });
  });

  it("says the person leaves the list when nothing else remains", async () => {
    render(<RegisterForm group={group} dates={dates} />);
    await open("Noa Fictive");
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Noa Fictive ne sera plus dans À inscrire pour cette formation.",
    );
  });

  it("offers « Recharger » when the page is out of date", async () => {
    actions.removeWishAction.mockResolvedValue({
      ok: false,
      error: "Cette personne vient d'être inscrite. Recharge la page.",
    });
    function View() {
      const [there, setThere] = useState(true);
      refresh.mockImplementation(() => {
        setThere(false);
      });
      return page(dates, there);
    }
    render(<View />);
    await open("Noa Fictive");
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Retirer la demande" }));
    expect(await within(dialog).findByRole("button", { name: "Recharger" })).toBeInTheDocument();
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Retirer la demande" })).toBeEnabled();
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Recharger" }));
    // Her card left with the reload: said at page level, where the focus goes.
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveFocus();
    });
    expect(screen.getByRole("status")).toHaveTextContent("La liste est à jour.");
  });

  it("reads the error of a refused removal", async () => {
    actions.removeWishAction.mockResolvedValue({ ok: false, error: "Refus fictif." });
    render(<RegisterForm group={group} dates={dates} />);
    await open("Noa Fictive");
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Retirer la demande" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Refus fictif.");
  });
});
