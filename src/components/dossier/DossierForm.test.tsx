import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DossierDraft } from "@/lib/dossierSchema";
import type { DossierFormView } from "@/server/services/dossierForm";
import { DossierForm, type DossierFormActions } from "./DossierForm";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeEach(() => {
  router.refresh.mockClear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

const identity = {
  civility: "MME",
  lastName: "Exemple",
  firstName: "Camille",
  birthDate: "1995-04-12",
  birthCity: "Versailles",
  birthDepartment: "78",
  birthCountry: "France",
} as const;
const contact = {
  street: "1 rue des Exemples",
  postalCode: "78000",
  city: "Versailles",
  country: "France",
  phone: "06 39 98 00 01",
  email: "camille.exemple@exemple.test",
};
const emergency = {
  lastName: "Exemple",
  firstName: "Dominique",
  relationship: "Sœur",
  phone1: "0639980002",
};
/** The only question of « Ton profil » that has to be answered. */
const profile = { hasLicense: false };
const guardian = {
  quality: "Mère",
  lastName: "Exemple",
  firstName: "Dominique",
  phone: "0639980003",
  email: "dominique.exemple@exemple.test",
};
const authorisation = {
  id: "a1",
  kind: "PARENTAL_AUTH",
  fileName: "autorisation.jpg",
  sizeBytes: 2048,
};

/** After `savedAt` of the view and of the save of `formActions`. */
const LATER = "2026-11-05T11:00:00.000Z";

const formActions = () => ({
  save: vi.fn<DossierFormActions["save"]>(() =>
    Promise.resolve({ ok: true, data: { savedAt: "2026-11-05T10:00:00.000Z" } }),
  ),
  addAttachment: vi.fn<DossierFormActions["addAttachment"]>(),
  removeAttachment: vi.fn<DossierFormActions["removeAttachment"]>(() =>
    Promise.resolve({ ok: true, data: null }),
  ),
  submit: vi.fn<DossierFormActions["submit"]>(() =>
    Promise.resolve({ ok: true, data: { submitted: true } }),
  ),
});
const formView = (data: DossierDraft, view: Partial<DossierFormView> = {}): DossierFormView => ({
  submissionId: "s-1",
  mode: "REMOTE",
  data,
  warnings: [],
  attachments: [],
  today: "2026-11-05",
  savedAt: "2026-11-05T09:00:00.000Z",
  ulName: "UL",
  rgpdNotice: "Information.",
  attachmentsEnabled: true,
  ...view,
});

function show(data: DossierDraft, view: Partial<DossierFormView> = {}, personId?: string) {
  const actions = formActions();
  render(<DossierForm personId={personId} actions={actions} view={formView(data, view)} />);
  return actions;
}

const title = () => screen.getByTestId("dossier-step-title");
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
/** The person is already typing when the next frame comes: the field keeps the focus. */
async function typesBeforeTheNextFrame(field: HTMLElement) {
  field.focus();
  await act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );
  await userEvent.keyboard("Zoé");
  expect(field).toHaveFocus();
  expect(field).toHaveValue("Zoé");
}
const stepButton = (name: string) =>
  within(screen.getByRole("list", { name: "Étapes du dossier" })).getByRole("button", { name });

describe("home", () => {
  it("lists the steps with a word each, and starts at the first one", async () => {
    show({ identity: { firstName: "Camille", lastName: "Exemple" } });
    expect(title()).toHaveTextContent("Bonjour Camille");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(stepButton("Ton identité : 5 à compléter")).toBeInTheDocument();
    expect(stepButton("Te joindre : À remplir")).toBeInTheDocument();
    expect(stepButton("Personne à prévenir : À remplir")).toBeInTheDocument();
    expect(stepButton("Ton profil : À remplir")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    await click("Commencer");
    expect(title()).toHaveTextContent("Ton identité");
    expect(title()).toHaveFocus();
    expect(title()).toHaveAccessibleDescription("Étape 1 sur 4");
  });

  it("opens the step that is chosen", async () => {
    show({ identity });
    await click(/^Personne à prévenir/);
    expect(title()).toHaveTextContent("Personne à prévenir");
    await waitFor(() => {
      expect(title()).toHaveFocus();
    });
  });

  it("the title of a step never takes the focus from a field being typed", async () => {
    show({ identity, contact });
    fireEvent.click(screen.getByRole("button", { name: "Reprendre" }));
    await typesBeforeTheNextFrame(screen.getByLabelText(/^Prénom/));
  });

  it("resume opens the first incomplete step", async () => {
    show({ identity, contact, emergency: { firstName: "Dominique" } });
    expect(stepButton("Ton identité : Complet")).toBeInTheDocument();
    await click("Reprendre");
    expect(title()).toHaveTextContent("Personne à prévenir");
    // Nothing is flagged before the candidate tries to go on.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a complete dossier leads to the review", async () => {
    show({ identity, contact, emergency, profile });
    await click("Relire et envoyer");
    expect(title()).toHaveTextContent("Relis ton dossier");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("does not speak of the link on the responsible's device", () => {
    show({}, { mode: "ON_SITE" }, "p-1");
    expect(screen.getByText("Tout s'enregistre au fur et à mesure.")).toBeInTheDocument();
  });
});

describe("a missing answer never blocks", () => {
  it("continue flags, then moves on", async () => {
    const actions = show({ identity, contact });
    await click("Reprendre");
    await userEvent.type(screen.getByLabelText(/^Prénom/), "Dominique");
    await userEvent.type(screen.getByLabelText(/^Nom/), "Exemple");
    await click("Continuer");
    expect(title()).toHaveTextContent("Personne à prévenir");
    expect(screen.getByText("Il manque 2 réponses. Tu pourras y revenir.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Téléphone/)).toBeInvalid();
    expect(screen.getByLabelText(/^Téléphone/)).toHaveAccessibleDescription(/obligatoire/);
    // One announcement: the summary. The errors are read with their field.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    await userEvent.type(screen.getByLabelText(/^Téléphone/), "0639980002");
    expect(screen.getByText("Il manque 1 réponse. Tu pourras y revenir.")).toBeInTheDocument();
    await click("Continuer quand même");
    expect(title()).toHaveTextContent("Ton profil");
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(actions.save.mock.lastCall?.[0].data).toEqual({
      identity,
      contact,
      emergency: { firstName: "Dominique", lastName: "Exemple", phone1: "0639980002" },
    });
  });

  it("a wrong answer is not called missing", async () => {
    show({ identity, contact, emergency: { ...emergency, phone1: "12" } });
    await click("Reprendre");
    await click("Continuer");
    expect(screen.getByText("1 réponse à corriger. Tu pourras y revenir.")).toBeInTheDocument();
  });

  it("the review lists every missing answer with its step and refuses to send", async () => {
    const actions = show({ identity, contact: { ...contact, phone: "" }, emergency: {}, profile });
    await click(/^Ton profil/);
    await click("Relire");
    const todo = screen.getByRole("region", { name: "À compléter avant l'envoi (5)" });
    const groups = within(todo)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(groups).toEqual([
      expect.stringContaining("Te joindre"),
      expect.stringContaining("Personne à prévenir"),
    ]);
    expect(groups[0]).toContain("Le téléphone est obligatoire.");
    expect(groups[1]).toContain("Le lien de parenté est obligatoire.");
    await click("Envoyer mon dossier");
    expect(actions.submit).not.toHaveBeenCalled();
    expect(screen.getByText(/Le dossier est incomplet/)).toBeInTheDocument();

    await click("Compléter l'étape Te joindre");
    expect(title()).toHaveTextContent("Te joindre");
    expect(screen.getByLabelText(/^Téléphone/)).toBeInvalid();
  });

  it("sends a complete dossier once the information is ticked", async () => {
    const actions = show({ identity, contact, emergency, profile });
    await click("Relire et envoyer");
    await userEvent.click(screen.getByRole("checkbox"));
    await click("Envoyer mon dossier");
    expect(actions.submit).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(title()).toHaveTextContent("Ton dossier a bien été envoyé");
    });
  });
});

describe("what is no longer asked", () => {
  it.each([
    ["Ton identité", /Nom de naissance|Nom d'usage|Second prénom/],
    ["Te joindre", /Complément|professionnel/],
    ["Personne à prévenir", /Civilité|Autre téléphone|E-mail|Adresse|Code postal/],
  ])("%s: no other field, and nothing to unfold", async (step, absent) => {
    show({ identity, contact, emergency });
    await click(new RegExp(`^${step}`));
    expect(title()).toHaveTextContent(step);
    expect(screen.queryByRole("button", { name: /^Ajouter/ })).not.toBeInTheDocument();
    expect(screen.queryByText(absent, { selector: "label, legend" })).not.toBeInTheDocument();
  });

  it("« Nom » says which name to write", async () => {
    show({ identity });
    await click(/^Ton identité/);
    expect(screen.getByLabelText(/^Nom/)).toHaveAccessibleDescription(/nom de naissance/);
  });

  it("the country is asked", async () => {
    show({ identity });
    await click(/^Te joindre/);
    expect(screen.getByLabelText(/Pays de résidence/)).toBeInTheDocument();
  });

  it("a membership form already deposited can only be removed", async () => {
    const actions = show(
      { identity },
      { attachments: [{ id: "b1", kind: "ADHESION", fileName: "adhesion.pdf", sizeBytes: 10 }] },
    );
    await click(/^Ton profil/);
    expect(screen.getByText("adhesion.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /photo ou un PDF|autre fichier/ })).toBeNull();
    await click("Retirer adhesion.pdf");
    await waitFor(() => {
      expect(screen.queryByText("Demande d'adhésion")).not.toBeInTheDocument();
    });
    expect(actions.removeAttachment).toHaveBeenCalledTimes(1);
  });

  it("nothing is asked about a membership otherwise", async () => {
    show({ identity });
    await click(/^Ton profil/);
    expect(screen.queryByText(/adhésion/i)).not.toBeInTheDocument();
  });
});

describe("under 18", () => {
  const at = (birthDate: string): DossierDraft => ({
    identity: { ...identity, birthDate },
    contact,
    emergency,
    guardian,
    profile,
  });

  it("15 years old: five steps, the authorisation is asked in the parent step", async () => {
    show(at("2011-01-01"));
    await click("Reprendre");
    expect(title()).toHaveAccessibleDescription("Étape 4 sur 5");
    expect(title()).toHaveTextContent("Ton parent ou tuteur");
    // The parent signs the charter only.
    expect(screen.getByText("Ton parent ou tuteur signera aussi la charte.")).toBeInTheDocument();
    await click("Continuer");
    expect(
      screen.getByText("L'autorisation parentale est obligatoire avant 16 ans."),
    ).toBeInTheDocument();
    expect(screen.getByText("Il manque 1 réponse. Tu pourras y revenir.")).toBeInTheDocument();
  });

  it("17 years old: the authorisation is offered, not asked", async () => {
    show(at("2009-01-01"));
    expect(screen.getByRole("button", { name: "Relire et envoyer" })).toBeInTheDocument();
    await click(/^Ton parent ou tuteur/);
    expect(screen.getByRole("heading", { name: "Autorisation parentale" })).toBeInTheDocument();
    await click("Continuer");
    expect(title()).toHaveTextContent("Ton profil");
  });

  it("birth date corrected to an adult: answers kept, the authorisation can be removed", async () => {
    const actions = show(at("2011-01-01"), { attachments: [authorisation] });
    await click(/^Ton identité/);
    const birth = screen.getByLabelText(/Date de naissance/);
    await userEvent.clear(birth);
    await userEvent.type(birth, "1995-04-12");
    await click("Continuer");
    await click("Continuer");
    await click("Continuer");
    expect(title()).toHaveTextContent("Ton profil");
    expect(actions.save.mock.lastCall?.[0].data.guardian).toEqual(guardian);
    await click("Retirer autorisation.jpg");
    expect(actions.removeAttachment).toHaveBeenCalledWith({
      submissionId: "s-1",
      attachmentId: "a1",
    });
    await waitFor(() => {
      expect(screen.queryByText("Autorisation parentale")).not.toBeInTheDocument();
    });
  });

  it("an authorisation without a birth date: neither useful nor useless", async () => {
    show({ identity: { ...identity, birthDate: "" } }, { attachments: [authorisation] });
    await click(/^Ton profil/);
    expect(screen.queryByText(/ne sert qu'avant 18 ans/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Indique ta date de naissance pour savoir si elle est demandée."),
    ).toBeInTheDocument();
  });

  it("birth date corrected to a minor: the fifth step appears and the sending is refused", async () => {
    const actions = show({ identity, contact, emergency, profile, consent: { rgpd: true } });
    await click(/^Ton identité/);
    expect(title()).toHaveAccessibleDescription("Étape 1 sur 4");
    const birth = screen.getByLabelText(/Date de naissance/);
    await userEvent.clear(birth);
    await userEvent.type(birth, "2011-01-01");
    expect(title()).toHaveAccessibleDescription("Étape 1 sur 5");
    await click("Continuer");
    await click("Continuer");
    await click("Continuer");
    expect(title()).toHaveTextContent("Ton parent ou tuteur");
    await click("Continuer");
    await click("Continuer quand même");
    await click("Relire");
    expect(screen.getByRole("region", { name: "À compléter avant l'envoi (6)" })).toHaveTextContent(
      "Ton parent ou tuteur",
    );
    await click("Envoyer mon dossier");
    expect(actions.submit).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("files off: the message is in the attachment field only", async () => {
    show(at("2011-01-01"), { attachmentsEnabled: false });
    const off = /n'est pas disponible/;
    expect(screen.queryByText(off)).not.toBeInTheDocument();
    await click(/^Ton parent ou tuteur/);
    expect(screen.getAllByText(off)).toHaveLength(1);
    await click("Continuer");
    await click("Continuer quand même");
    expect(title()).toHaveTextContent("Ton profil");
    expect(screen.queryByText(off)).not.toBeInTheDocument();
  });
});

describe("a file being sent", () => {
  /** 17 years old: the authorisation is offered, not asked. */
  const ready: DossierDraft = {
    identity: { ...identity, birthDate: "2009-01-01" },
    contact,
    emergency,
    guardian,
    profile,
    consent: { rgpd: true },
  };
  const file = new File(["x"], "autorisation.pdf", { type: "application/pdf" });
  type Added = Awaited<ReturnType<DossierFormActions["addAttachment"]>>;

  /** Chooses a file in « Ton parent ou tuteur », then goes to the review before the answer. */
  async function leaveWhileSending() {
    const actions = show(ready);
    let answer: (result: Added) => void = () => undefined;
    actions.addAttachment.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await click(/^Ton parent ou tuteur/);
    await userEvent.upload(screen.getByLabelText("Fichier : Autorisation parentale"), file);
    await click("Continuer");
    await click("Relire");
    return {
      actions,
      answer: (result: Added) =>
        act(async () => {
          answer(result);
          await Promise.resolve();
        }),
    };
  }

  it("the dossier waits for it, then can be sent", async () => {
    const { actions, answer } = await leaveWhileSending();
    expect(screen.getByText("« autorisation.pdf » est en cours d'envoi.")).toBeInTheDocument();
    expect(actions.addAttachment.mock.lastCall?.[0].get("submissionId")).toBe("s-1");
    await click("Envoyer mon dossier");
    expect(actions.submit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Un fichier est encore en cours d'envoi. Attends quelques secondes, puis réessaie.",
    );
    await answer({
      ok: true,
      data: { id: "b1", kind: "PARENTAL_AUTH", fileName: "autorisation.pdf", sizeBytes: 10 },
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("autorisation.pdf")).toBeInTheDocument();
    await click("Envoyer mon dossier");
    expect(actions.submit).toHaveBeenCalledTimes(1);
  });

  it("a failure is told on the review and in the step, until another file succeeds", async () => {
    const { actions, answer } = await leaveWhileSending();
    await answer({ ok: false, code: "INVALID_DATA", error: "Fichier trop lourd." });
    const text = "« autorisation.pdf » n'a pas été envoyé. Fichier trop lourd.";
    expect(screen.getByText(text)).toBeInTheDocument();
    await click("Revoir le fichier : Ton parent ou tuteur");
    expect(screen.getByText(text)).toBeInTheDocument();
    actions.addAttachment.mockResolvedValue({
      ok: true,
      data: { id: "b1", kind: "PARENTAL_AUTH", fileName: "autorisation.pdf", sizeBytes: 10 },
    });
    await userEvent.upload(screen.getByLabelText("Fichier : Autorisation parentale"), file);
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it("a lost connection is a failure too", async () => {
    const actions = show(ready);
    actions.addAttachment.mockRejectedValue(new Error("network"));
    await click(/^Ton parent ou tuteur/);
    await userEvent.upload(screen.getByLabelText("Fichier : Autorisation parentale"), file);
    expect(
      await screen.findByText(/n'a pas été envoyé\. Vérifie ta connexion/),
    ).toBeInTheDocument();
  });
});

/*
 * A save sent while the page goes away lands after the reloaded page was made:
 * the form asks the server again, and never touches what was typed meanwhile.
 */
describe("reload just after typing", () => {
  const navigation = (type: string) => {
    vi.stubGlobal("performance", {
      now: () => Date.now(),
      getEntriesByType: () => [{ type }],
    });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const latest = { identity: { ...identity, birthCity: "Rennes" }, contact, emergency, profile };

  it("asks the server again after a reload only", () => {
    navigation("navigate");
    show({ identity });
    expect(router.refresh).not.toHaveBeenCalled();
    navigation("reload");
    show({ identity });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the answers that landed meanwhile", async () => {
    const actions = formActions();
    const { rerender } = render(<DossierForm actions={actions} view={formView({ identity })} />);
    rerender(<DossierForm actions={actions} view={formView(latest, { savedAt: LATER })} />);
    await click(/^Ton identité/);
    expect(screen.getByLabelText(/^Ville de naissance/)).toHaveValue("Rennes");
    expect(actions.save).not.toHaveBeenCalled();
  });

  it("keeps what is typed in this page", async () => {
    const actions = formActions();
    const { rerender } = render(<DossierForm actions={actions} view={formView({ identity })} />);
    await click(/^Ton identité/);
    await userEvent.type(screen.getByLabelText(/^Ville de naissance/), " Sud");
    rerender(<DossierForm actions={actions} view={formView(latest, { savedAt: LATER })} />);
    expect(screen.getByLabelText(/^Ville de naissance/)).toHaveValue("Versailles Sud");
  });

  it("a page rendered again by a save does not cancel the next save", async () => {
    const actions = formActions();
    const { rerender } = render(<DossierForm actions={actions} view={formView({ identity })} />);
    await click(/^Ton identité/);
    await userEvent.type(screen.getByLabelText(/^Ville de naissance/), " Sud");
    // The server answers an earlier save: same actions, new object.
    rerender(<DossierForm actions={{ ...actions }} view={formView({ identity })} />);
    await waitFor(
      () => {
        expect(actions.save).toHaveBeenCalled();
      },
      { timeout: 3000 },
    );
  });

  it("does not say « Enregistré » while something typed is still waiting", async () => {
    const actions = formActions();
    let answer: () => void = () => undefined;
    actions.save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => {
            resolve({ ok: true, data: { savedAt: "2026-11-05T10:00:00.000Z" } });
          };
        }),
    );
    render(<DossierForm actions={actions} view={formView({ identity })} />);
    await click(/^Ton identité/);
    const city = screen.getByLabelText(/^Ville de naissance/);
    await userEvent.type(city, " Sud");
    await waitFor(
      () => {
        expect(actions.save).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 },
    );
    await userEvent.type(city, "-Est");
    await act(async () => {
      answer();
      await Promise.resolve();
    });
    expect(screen.getByTestId("dossier-save-status")).toHaveTextContent("Enregistrement…");
    await waitFor(
      () => {
        expect(screen.getByTestId("dossier-save-status")).toHaveTextContent(/Enregistré à/);
      },
      { timeout: 3000 },
    );
    expect(actions.save.mock.lastCall?.[0].data.identity?.birthCity).toBe("Versailles Sud-Est");
  });
});

const status = () => screen.getByTestId("dossier-save-status");
const city = () => screen.getByLabelText(/^Ville de naissance/);
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const setVisibility = (value: "visible" | "hidden") => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(value);
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("saving, with fake time", () => {
  const typing = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTimeAsync(ms) });
  const online = (value: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
  const reached = vi.fn(() => Promise.resolve(new Response("{}")));
  const failure = () => Promise.reject(new Error("network"));

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    reached.mockClear();
    vi.stubGlobal("fetch", reached);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** The form on « Ton identité ». */
  async function openIdentity(view: Partial<DossierFormView> = {}) {
    const actions = formActions();
    const page = (data: DossierDraft, v: Partial<DossierFormView> = {}) => (
      <DossierForm actions={actions} view={formView(data, v)} />
    );
    const shown = render(page({ identity }, view));
    await typing.click(screen.getByRole("button", { name: /^Ton identité/ }));
    const show = (data: DossierDraft, v: Partial<DossierFormView> = {}) => {
      shown.rerender(page(data, v));
    };
    return { actions, show, unmount: shown.unmount };
  }

  describe("an old tab coming back", () => {
    const newer = { identity: { ...identity, birthCity: "Rennes" } };

    it("asks for the latest answers when nothing is unsaved", async () => {
      await openIdentity();
      setVisibility("visible");
      await settle();
      expect(router.refresh).toHaveBeenCalledTimes(1);
    });

    it("asks nothing with an unsaved answer, nor without a network", async () => {
      const { actions } = await openIdentity();
      reached.mockImplementationOnce(failure);
      setVisibility("visible");
      await settle();
      actions.save.mockImplementation(failure);
      await typing.type(city(), " Sud");
      setVisibility("visible");
      await settle(1500);
      setVisibility("visible");
      await settle();
      expect(router.refresh).not.toHaveBeenCalled();
    });

    it("takes newer answers even after typing, once all is saved", async () => {
      const { actions, show } = await openIdentity();
      await typing.type(city(), " Sud");
      await settle(1000);
      expect(actions.save).toHaveBeenCalledTimes(1);
      show(newer, { savedAt: LATER });
      expect(city()).toHaveValue("Rennes");
      // The next letter is added to the newer answers.
      await typing.type(city(), " Est");
      await settle(1000);
      expect(actions.save.mock.lastCall?.[0].data.identity?.birthCity).toBe("Rennes Est");
    });

    it("never goes back to answers older than the last save, nor loses a space being typed", async () => {
      const { show } = await openIdentity();
      await typing.type(city(), " Sud ");
      await settle(1000);
      show({ identity }, { savedAt: "2026-11-05T09:30:00.000Z" });
      expect(city()).toHaveValue("Versailles Sud ");
      // The echo of this very save.
      show(
        { identity: { ...identity, birthCity: "Versailles Sud" } },
        { savedAt: "2026-11-05T10:00:00.000Z" },
      );
      expect(city()).toHaveValue("Versailles Sud ");
    });
  });

  it("leaving through a link sends the last answer", async () => {
    const { actions, unmount } = await openIdentity();
    await typing.type(city(), " Sud");
    unmount();
    await settle();
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(actions.save.mock.lastCall?.[0].data.identity?.birthCity).toBe("Versailles Sud");
    await settle(30_000);
    expect(actions.save).toHaveBeenCalledTimes(1);
  });

  it("leaving with everything saved sends nothing", async () => {
    const { actions, unmount } = await openIdentity();
    unmount();
    await settle(30_000);
    expect(actions.save).not.toHaveBeenCalled();
  });

  it("tries again every 10 seconds, without the browser's online event", async () => {
    const { actions } = await openIdentity();
    actions.save.mockImplementation(failure);
    online(true);
    await typing.type(city(), " Sud");
    await settle(1000);
    expect(status()).toHaveTextContent("Enregistrement impossible pour le moment.");
    online(false);
    await settle(10_000);
    expect(actions.save).toHaveBeenCalledTimes(2);
    expect(status()).toHaveTextContent(/^Connexion perdue/);
    await settle(10_000);
    expect(actions.save).toHaveBeenCalledTimes(3);
    actions.save.mockResolvedValue({ ok: true, data: { savedAt: LATER } });
    await settle(10_000);
    expect(status()).toHaveTextContent(/Enregistré à/);
    await settle(30_000);
    expect(actions.save).toHaveBeenCalledTimes(4);
  });

  it("still impossible online (page older than the server): says to copy and reload", async () => {
    const advice =
      "Enregistrement toujours impossible. Copie tes dernières réponses, puis recharge la page.";
    const { actions } = await openIdentity();
    actions.save.mockImplementation(failure);
    online(false);
    await typing.type(city(), " Sud");
    await settle(1000);
    for (let i = 0; i < 3; i += 1) await settle(10_000);
    expect(status()).toHaveTextContent(/^Connexion perdue/);
    online(true);
    await settle(10_000);
    expect(status()).toHaveTextContent("Enregistrement impossible pour le moment.");
    for (let i = 0; i < 2; i += 1) await settle(10_000);
    expect(status()).toHaveTextContent(advice);
    expect(city()).toHaveValue("Versailles Sud");
    // Saved in the end: the count starts again.
    actions.save.mockResolvedValueOnce({ ok: true, data: { savedAt: LATER } });
    await settle(10_000);
    expect(status()).toHaveTextContent(/Enregistré à/);
    await typing.type(city(), "-Est");
    await settle(1000);
    expect(status()).toHaveTextContent("Enregistrement impossible pour le moment.");
  });

  it("changes typed in an old tab stay when the dossier was sent from another one", async () => {
    const { actions } = await openIdentity();
    const error = "Ton dossier a déjà été envoyé : il ne se modifie plus.";
    actions.save.mockResolvedValue({ ok: false, code: "DOSSIER_SENT", error });
    await typing.type(city(), " Sud");
    await settle(31_000);
    expect(status()).toHaveTextContent(error);
    expect(city()).toHaveValue("Versailles Sud");
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("a refusal that will not change is not repeated", async () => {
    const { actions } = await openIdentity();
    const error = "Ton dossier a déjà été envoyé : il ne se modifie plus.";
    actions.save.mockResolvedValue({ ok: false, code: "INVALID_DATA", error });
    await typing.type(city(), " Sud");
    await settle(31_000);
    expect(status()).toHaveTextContent(error);
    expect(actions.save).toHaveBeenCalledTimes(1);
  });

  it("another dossier open on the phone: refused, what is typed stays", async () => {
    const { actions } = await openIdentity();
    const error = "Un autre dossier est ouvert sur ce téléphone. Rouvre ton lien.";
    actions.save.mockResolvedValue({ ok: false, code: "DOSSIER_SESSION_EXPIRED", error });
    await typing.type(city(), " Sud");
    await settle(1000);
    expect(screen.getByRole("alert")).toHaveTextContent(error);
    expect(city()).toHaveValue("Versailles Sud");
  });

  describe("« Envoyer » just after a change", () => {
    async function sendAtOnce(answer: Awaited<ReturnType<DossierFormActions["submit"]>> | Error) {
      const actions = formActions();
      if (answer instanceof Error) actions.submit.mockRejectedValue(answer);
      else actions.submit.mockResolvedValue(answer);
      render(
        <DossierForm
          actions={actions}
          view={formView({ identity, contact, emergency, profile })}
        />,
      );
      await typing.click(screen.getByRole("button", { name: "Relire et envoyer" }));
      await typing.click(screen.getByRole("checkbox"));
      expect(status()).toHaveTextContent("Enregistrement…");
      await typing.click(screen.getByRole("button", { name: "Envoyer mon dossier" }));
      await settle();
      return actions;
    }

    it("incomplete for the server: the answers are saved, and the status says so", async () => {
      await sendAtOnce({ ok: true, data: { submitted: false, issues: [], savedAt: LATER } });
      expect(status()).toHaveTextContent(/Enregistré à/);
      expect(screen.getByRole("alert")).toHaveTextContent(/incomplet/);
    });

    it("after an expired session, a link reopened elsewhere: the next changes are saved again", async () => {
      const actions = formActions();
      const error = "Ta session a expiré.";
      actions.save.mockResolvedValueOnce({ ok: false, code: "DOSSIER_SESSION_EXPIRED", error });
      actions.submit.mockResolvedValue({
        ok: true,
        data: { submitted: false, issues: [], savedAt: LATER },
      });
      render(
        <DossierForm
          actions={actions}
          view={formView({ identity, contact, emergency, profile })}
        />,
      );
      await typing.click(screen.getByRole("button", { name: "Relire et envoyer" }));
      await typing.click(screen.getByRole("checkbox"));
      await settle(1000);
      expect(screen.getByRole("alert")).toHaveTextContent(error);
      await typing.click(screen.getByRole("button", { name: "Envoyer mon dossier" }));
      await settle();
      expect(status()).toHaveTextContent(/Enregistré à/);
      await typing.click(screen.getByRole("checkbox"));
      await settle(1000);
      expect(actions.save).toHaveBeenCalledTimes(2);
    });

    const SENT = {
      ok: false,
      code: "DOSSIER_SENT",
      error: "Ton dossier a déjà été envoyé : il ne se modifie plus.",
    } as const;

    it("already sent: the page is asked again, to show what follows", async () => {
      await sendAtOnce(SENT);
      expect(router.refresh).toHaveBeenCalledTimes(1);
    });

    it("sent, but the answer was lost: the next try of the page shows what follows", async () => {
      const actions = formActions();
      actions.save.mockResolvedValue(SENT);
      actions.submit.mockRejectedValue(new Error("network"));
      render(
        <DossierForm
          actions={actions}
          view={formView({ identity, contact, emergency, profile })}
        />,
      );
      await typing.click(screen.getByRole("button", { name: "Relire et envoyer" }));
      await typing.click(screen.getByRole("checkbox"));
      await typing.click(screen.getByRole("button", { name: "Envoyer mon dossier" }));
      await settle();
      expect(router.refresh).not.toHaveBeenCalled();
      await settle(10_000);
      expect(router.refresh).toHaveBeenCalledTimes(1);
    });

    it("refused: the status is no longer « Enregistrement… »", async () => {
      await sendAtOnce({ ok: false, code: "INVALID_DATA", error: "Refus fictif." });
      expect(status()).toHaveTextContent("Refus fictif.");
    });

    it("no network: not sent, and the answers are saved later", async () => {
      online(true);
      const actions = await sendAtOnce(new Error("network"));
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ton dossier n'est pas envoyé. Vérifie ta connexion et réessaie.",
      );
      expect(status()).toHaveTextContent("Enregistrement impossible pour le moment.");
      await settle(10_000);
      expect(actions.save).toHaveBeenCalledTimes(1);
      expect(status()).toHaveTextContent(/Enregistré à/);
    });
  });
});

describe("files known by the server", () => {
  const minor: DossierDraft = { identity: { ...identity, birthDate: "2011-01-01" }, guardian };

  it("a file that arrived during a reload is shown, once", async () => {
    const actions = formActions();
    const page = (view: Partial<DossierFormView>) => (
      <DossierForm actions={actions} view={formView(minor, view)} />
    );
    const { rerender } = render(page({}));
    await click(/^Ton parent ou tuteur/);
    rerender(page({ attachments: [authorisation] }));
    expect(screen.getAllByText("autorisation.jpg")).toHaveLength(1);

    // The page rendered again by the upload can come before its answer.
    const second = { ...authorisation, id: "a2", fileName: "verso.jpg" };
    actions.addAttachment.mockImplementation(() => {
      rerender(page({ attachments: [authorisation, second] }));
      return Promise.resolve({ ok: true, data: second });
    });
    await userEvent.upload(
      screen.getByLabelText("Fichier : Autorisation parentale"),
      new File(["x"], "verso.jpg", { type: "image/jpeg" }),
    );
    expect(screen.getAllByText("verso.jpg")).toHaveLength(1);
  });

  it("a failed authorisation is forgotten once the candidate is an adult", async () => {
    const actions = show({ ...minor, contact, emergency, profile });
    actions.addAttachment.mockResolvedValue({ ok: false, error: "Fichier trop lourd." });
    await click(/^Ton parent ou tuteur/);
    await userEvent.upload(
      screen.getByLabelText("Fichier : Autorisation parentale"),
      new File(["x"], "photo.jpg", { type: "image/jpeg" }),
    );
    expect(await screen.findByText(/« photo.jpg » n'a pas été envoyé/)).toBeInTheDocument();
    for (let i = 0; i < 3; i += 1) await click("Précédent");
    await userEvent.clear(screen.getByLabelText(/Date de naissance/));
    await userEvent.type(screen.getByLabelText(/Date de naissance/), "1995-04-12");
    for (const name of ["Continuer", "Continuer", "Continuer"]) await click(name);
    expect(title()).toHaveTextContent("Ton profil");
    expect(screen.queryByText(/photo.jpg/)).not.toBeInTheDocument();
    await click("Relire");
    expect(screen.queryByText(/photo.jpg/)).not.toBeInTheDocument();
  });
});
