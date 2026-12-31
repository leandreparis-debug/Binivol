import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HandleItem } from "@/server/personGlance";
import type { Actor } from "@/server/policy/types";
import { completeFollowUpAction, setYearlyCheckAction } from "../followUpActions";
import type { TrainingLine } from "@/server/services/personProfile";
import { ToHandle } from "../ToHandle";

const m = vi.hoisted(() => ({ recordForPersonAction: vi.fn(), trainingDates: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/trainingDates", () => ({ trainingDates: m.trainingDates }));
vi.mock("../../../formations/actions", () => ({
  recordForPersonAction: m.recordForPersonAction,
  recordGroupAction: vi.fn(),
  cancelRecordAction: vi.fn(),
  setResultsAction: vi.fn(),
  removeWishAction: vi.fn(),
  validateTrainingAction: vi.fn(),
  moveRegistrationAction: vi.fn(),
}));
vi.mock("../actions", () => ({ setMinorSupervisorAction: vi.fn() }));
vi.mock("../followUpActions", () => ({
  completeFollowUpAction: vi.fn(),
  planFollowUpAction: vi.fn(),
  setYearlyCheckAction: vi.fn(),
}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-12-29");
const line = (code: string, at: string | null) =>
  ({
    id: `${code}-1`,
    code,
    referenceId: code,
    date: at && day(at),
    lastDay: at && day(at),
    pending: true,
    comesBackAfterMiss: false,
  }) as TrainingLine;
const register = (code: string, reasons: object[] = []) =>
  ({
    kind: "REGISTER",
    referenceId: code,
    code,
    label: `Formation ${code}`,
    reasons,
  }) as HandleItem;
const alert = (code: string, label: string, href = "/benevoles/P-00001?onglet=dossier") =>
  ({ kind: "ALERT", code, label, message: `Message ${code}`, href }) as HandleItem;

async function show(items: HandleItem[], props: Partial<Parameters<typeof ToHandle>[0]> = {}) {
  render(
    await ToHandle({
      actor: {} as Actor,
      person: { id: "p1", name: "Anne Exemple", entryDate: null },
      items,
      followUp: { id: "fu1", kind: "ANNUAL", date: day("2026-12-01") },
      day: TODAY,
      can: { train: true, completeFollowUp: true, recordB3: true },
      ...props,
    }),
  );
}
const row = (text: string) => screen.getByText(text).closest("li") as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  const date = { sessionId: null, endDate: null, place: null };
  m.trainingDates.mockResolvedValue({
    upcoming: [
      {
        ...date,
        sessionId: "s1",
        referenceId: "PSE",
        startDate: day("2027-01-16"),
        place: "Local",
      },
      { ...date, sessionId: "s2", referenceId: "PSC", startDate: day("2027-01-20") },
    ],
  });
  m.recordForPersonAction.mockResolvedValue({
    ok: true,
    data: { saved: true, recordIds: ["r1"], warnings: [] },
  });
});

describe("« À traiter »", () => {
  it("nothing: it says so, and reads no date", async () => {
    await show([]);
    expect(screen.getByRole("region", { name: "À traiter" })).toHaveTextContent("Rien à traiter.");
    expect(m.trainingDates).not.toHaveBeenCalled();
  });

  it("a training of several days is told by its first day, like the page of a trainee", async () => {
    const course = (code: string, from: string, to: string) => ({
      kind: "VALIDATE" as const,
      line: { ...line(code, from), lastDay: day(to) },
    });
    await show([
      course("PSE", "2026-12-26", "2026-12-29"),
      course("PSC", "2026-12-12", "2026-12-13"),
      { ...course("CRB", "2026-12-12", "2026-12-13"), toConfirm: true },
    ]);
    expect(row("PSE")).toHaveTextContent("Prévue le 26/12/2026");
    expect(row("PSE")).not.toHaveTextContent("résultat");
    expect(row("PSC")).toHaveTextContent("Prévue le 12/12/2026, résultat à saisir");
    expect(row("CRB")).toHaveTextContent("À confirmer, date du 12/12/2026");
  });

  it("each training says why it is there, and has its button", async () => {
    await show([
      { kind: "VALIDATE", line: line("CRB", "2026-12-12") },
      { kind: "VALIDATE", line: line("PSC", "2027-01-20") },
      { kind: "VALIDATE", line: line("OPR", null) },
      register("PSE", [{ kind: "EXPIRING", at: day("2027-01-31") }]),
      register("TCAS"),
    ]);
    expect(row("CRB")).toHaveTextContent("Prévue le 12/12/2026, résultat à saisir");
    expect(within(row("CRB")).getByRole("button", { name: /^Valider CRB/ })).toBeVisible();
    // Later, with a date: nothing to do before that day (ADR-103).
    expect(screen.queryByText("PSC")).toBeNull();
    expect(row("OPR")).toHaveTextContent("Date inconnue, à confirmer");
    expect(row("PSE")).toHaveTextContent("Expire le 31/01/2027");
    expect(row("TCAS")).toHaveTextContent("Module du tronc commun");
    expect(within(row("TCAS")).getByRole("button", { name: "Inscrire en TCAS" })).toBeVisible();
    expect(document.body.textContent).not.toMatch(/[·→]/);
  });

  it("a PSE registration to check says so once, on the line of the PSE", async () => {
    const pseToCheck = "Inscription au PSE à vérifier. Il manque : TCAS.";
    await show(
      [
        register("TCAS"),
        { kind: "VALIDATE", line: line("CRB", "2027-01-10") },
        { kind: "VALIDATE", line: line("PSE", "2027-01-20") },
        { kind: "VALIDATE", line: line("PSE1", "2027-02-20") },
      ],
      { pseToCheck },
    );
    expect(screen.getAllByText(pseToCheck)).toHaveLength(1);
    expect(row("PSE")).toHaveTextContent(pseToCheck);
    expect(row("PSE")).toHaveTextContent("Prévue le 20/01/2027");
  });

  it("a late point and a B3 are done here, other alerts where they are corrected", async () => {
    await show([
      alert("FOLLOW_UP_OVERDUE", "Point de suivi en retard"),
      alert("B3_DUE", "B3 à vérifier cette année"),
      alert("PROFILE_INCOMPLETE", "Fiche incomplète"),
      alert("NIVOL_INVALID", "NIVOL manquant ou invalide"),
      alert("PURGE_DUE", "Fiche à purger"),
    ]);
    expect(
      within(row("Point de suivi en retard")).getByRole("button", { name: /^Faire le point/ }),
    ).toBeVisible();
    expect(
      within(row("B3 à vérifier cette année")).getByRole("button", { name: /B3/ }),
    ).toBeVisible();
    expect(
      within(row("Fiche incomplète")).getByRole("link", { name: "Voir : Fiche incomplète" }),
    ).toHaveAttribute("href", "/benevoles/P-00001?onglet=dossier");
    expect(within(row("Fiche à purger")).getByRole("link")).toHaveAttribute("href", "/admin/purge");
    // Corrected by the menu of the page: a link would lead to this very tab.
    expect(within(row("NIVOL manquant ou invalide")).queryByRole("link")).toBeNull();
    expect(row("NIVOL manquant ou invalide")).toHaveTextContent(
      "À corriger dans « Toutes les actions », « Corriger le NIVOL ».",
    );
  });

  it("a result that no date explains is to confirm", async () => {
    await show([
      { kind: "VALIDATE", line: line("PSE", "2021-01-01"), toConfirm: true },
      { kind: "VALIDATE", line: line("OPR", null), toConfirm: true },
    ]);
    expect(row("PSE")).toHaveTextContent("À confirmer, date du 01/01/2021");
    expect(row("PSE")).not.toHaveTextContent("Prévue");
    expect(row("OPR")).toHaveTextContent("À confirmer, date inconnue");
  });

  it.each([
    ["FOLLOW_UP_OVERDUE", "Faire le point", "Enregistrer le point", completeFollowUpAction],
  ])("%s: once saved, the focus stays on « À traiter »", async (code, button, save, action) => {
    vi.mocked<(input: unknown) => Promise<unknown>>(action).mockResolvedValue({
      ok: true,
      data: null,
    });
    await show([alert(code, "Alerte")]);
    await userEvent.click(screen.getByRole("button", { name: button }));
    await userEvent.click(screen.getByRole("button", { name: save }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    // The dialog hands the focus back in a timer, once it is gone.
    await waitFor(() => {
      expect(screen.getByRole("region", { name: "À traiter" })).toHaveFocus();
    });
  });

  it("B3_DUE: one touch, no dialog, and the focus stays on « À traiter »", async () => {
    vi.mocked(setYearlyCheckAction).mockResolvedValue({ ok: true, data: null });
    await show([alert("B3_DUE", "Alerte")]);
    await userEvent.click(screen.getByRole("button", { name: "B3 vu" }));
    expect(setYearlyCheckAction).toHaveBeenCalledWith({
      personId: "p1",
      kind: "B3",
      year: 2026,
      checked: true,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(screen.getByRole("region", { name: "À traiter" })).toHaveFocus();
    });
  });

  it("closed without saving, the focus goes back to the button", async () => {
    await show([alert("FOLLOW_UP_OVERDUE", "Alerte")]);
    await userEvent.click(screen.getByRole("button", { name: "Faire le point" }));
    await userEvent.keyboard("{Escape}");
    // The dialog hands the focus back in a timer, once it is gone.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Faire le point" })).toHaveFocus();
    });
  });

  it("without the rights: the lines, without their buttons", async () => {
    await show(
      [
        { kind: "VALIDATE", line: line("CRB", "2026-12-12") },
        register("PSE"),
        alert("B3_DUE", "B3 à vérifier cette année"),
      ],
      { can: { train: false, completeFollowUp: false, recordB3: false } },
    );
    expect(screen.getByText("PSE")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("a trainee whose tracks are not in order", () => {
  it("the PSE line has a text instead of « Inscrire »", async () => {
    const reasons = [{ kind: "WISH", at: day("2026-11-12"), priority: 0, comment: null }];
    await show([
      { ...register("PSE", reasons), blocked: [{ kind: "GEAR" }] } as HandleItem,
      register("TCAS", [{ kind: "CORE_MODULE" }]),
    ]);
    expect(row("PSE")).toHaveTextContent("Demande du 12/11/2026");
    expect(row("PSE")).toHaveTextContent("Terrain à finir. Il manque : matériel.");
    expect(within(row("PSE")).queryByRole("button")).toBeNull();
    expect(row("TCAS")).toHaveTextContent("Module du tronc commun");
    expect(within(row("TCAS")).getByRole("button", { name: "Inscrire en TCAS" })).toBeVisible();
  });
});

describe("« Inscrire en … »", () => {
  const open = async () => {
    await show([register("PSE")]);
    await userEvent.click(screen.getByRole("button", { name: "Inscrire en PSE" }));
    return within(screen.getByRole("dialog", { name: "Inscrire en PSE" }));
  };

  it("proposes the dates to come of this training, and registers her", async () => {
    const form = await open();
    expect(
      within(form.getByLabelText("Date"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["16/01/2027, Local", "Une autre date"]);
    await userEvent.click(form.getByRole("button", { name: "Inscrire" }));
    expect(m.recordForPersonAction).toHaveBeenCalledWith({
      referenceId: "PSE",
      result: "REGISTERED",
      personIds: ["p1"],
      sessionId: "s1",
      seenDate: "2027-01-16",
      date: "",
      acceptedWarnings: null,
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toHaveAttribute("data-focus-after");
    });
  });

  it("another date: asked before anything is sent", async () => {
    const form = await open();
    await userEvent.selectOptions(form.getByLabelText("Date"), "Une autre date");
    await userEvent.click(form.getByRole("button", { name: "Inscrire" }));
    expect(form.getByText("Choisis le jour.")).toBeInTheDocument();
    expect(m.recordForPersonAction).not.toHaveBeenCalled();
    await userEvent.type(form.getByLabelText(/Jour/), "2027-02-03");
    await userEvent.click(form.getByRole("button", { name: "Inscrire" }));
    expect(m.recordForPersonAction).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: null, seenDate: null, date: "2027-02-03" }),
    );
  });

  it("shows the warnings, and saves once they are accepted", async () => {
    m.recordForPersonAction.mockResolvedValueOnce({
      ok: true,
      data: {
        saved: false,
        warnings: [{ code: "PREREQUISITE", message: "PSC manquant." }],
        warningsKey: "k1",
      },
    });
    const form = await open();
    await userEvent.click(form.getByRole("button", { name: "Inscrire" }));
    expect(await form.findByText("PSC manquant.")).toBeInTheDocument();
    // The warnings show before the button is free again.
    const anyway = form.getByRole("button", { name: "Enregistrer quand même" });
    await waitFor(() => {
      expect(anyway).toBeEnabled();
    });
    await userEvent.click(anyway);
    expect(m.recordForPersonAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ acceptedWarnings: "k1" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("a refusal stays in the form", async () => {
    m.recordForPersonAction.mockResolvedValueOnce({
      ok: false,
      error: "Cette fiche est archivée.",
    });
    const form = await open();
    await userEvent.click(form.getByRole("button", { name: "Inscrire" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Cette fiche est archivée.");
  });
});
