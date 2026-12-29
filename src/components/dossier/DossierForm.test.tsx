import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DossierDraft } from "@/lib/dossierSchema";
import type { DossierFormView } from "@/server/services/dossierForm";
import { DossierForm, type DossierFormActions } from "./DossierForm";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

beforeEach(() => {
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

function show(data: DossierDraft, view: Partial<DossierFormView> = {}, personId?: string) {
  const actions = {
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
  };
  render(
    <DossierForm
      personId={personId}
      actions={actions}
      view={{
        mode: "REMOTE",
        data,
        warnings: [],
        attachments: [],
        today: "2026-11-05",
        savedAt: "2026-11-05T09:00:00.000Z",
        ulName: "UL",
        rgpdNotice: "Information.",
        diplomaCatalog: [],
        attachmentsEnabled: true,
        ...view,
      }}
    />,
  );
  return actions;
}

const title = () => screen.getByTestId("dossier-step-title");
/** A click, then the next frame: the focus moves there, before anybody types. */
const click = async (name: string | RegExp) => {
  await userEvent.click(screen.getByRole("button", { name }));
  await act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );
};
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
    expect(stepButton("Ton profil : Facultatif")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    await click("Commencer");
    expect(title()).toHaveTextContent("Ton identité");
    expect(screen.getByText("Étape 1 sur 4")).toBeInTheDocument();
  });

  it("opens the step that is chosen", async () => {
    show({ identity });
    await click(/^Personne à prévenir/);
    expect(title()).toHaveTextContent("Personne à prévenir");
    expect(title()).not.toHaveTextContent("Étape");
    await waitFor(() => {
      expect(title()).toHaveFocus();
    });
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
    show({ identity, contact, emergency });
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
    const actions = show({ identity, contact: { ...contact, phone: "" }, emergency: {} });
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
    const actions = show({ identity, contact, emergency });
    await click("Relire et envoyer");
    await userEvent.click(screen.getByRole("checkbox"));
    await click("Envoyer mon dossier");
    expect(actions.submit).toHaveBeenCalledTimes(1);
    expect(title()).toHaveTextContent("Ton dossier a bien été envoyé");
  });
});

describe("secondary fields", () => {
  it("are folded, and the button gives the focus to the first one", async () => {
    show({ identity });
    await click(/^Ton identité/);
    expect(screen.queryByLabelText("Nom de naissance")).not.toBeInTheDocument();
    await click("Ajouter un autre nom ou prénom");
    await waitFor(() => {
      expect(screen.getByLabelText("Nom de naissance")).toHaveFocus();
    });
  });

  it("are shown when one holds a value, and stay while it is cleared", async () => {
    show({ identity, contact: { ...contact, proEmail: "faux" } });
    await click(/^Te joindre/);
    const field = screen.getByLabelText("E-mail professionnel");
    await userEvent.clear(field);
    expect(field).toBeInTheDocument();
    expect(field).toHaveFocus();
  });

  it("the country is required, so never folded", async () => {
    show({ identity });
    await click(/^Te joindre/);
    expect(screen.getByLabelText(/Pays de résidence/)).toBeInTheDocument();
  });
});

describe("under 18", () => {
  const at = (birthDate: string): DossierDraft => ({
    identity: { ...identity, birthDate },
    contact,
    emergency,
    guardian,
  });

  it("15 years old: five steps, the authorisation is asked in the parent step", async () => {
    show(at("2011-01-01"));
    await click("Reprendre");
    expect(screen.getByText("Étape 4 sur 5")).toBeInTheDocument();
    expect(title()).toHaveTextContent("Ton parent ou tuteur");
    // The parent signs the charter only.
    expect(screen.getByText("Ton parent ou tuteur signera aussi la charte.")).toBeInTheDocument();
    await click("Continuer");
    expect(screen.getByText(/obligatoire avant 16 ans\. Ajoute-la/)).toBeInTheDocument();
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
    expect(actions.removeAttachment).toHaveBeenCalledWith({ attachmentId: "a1" });
    await waitFor(() => {
      expect(screen.queryByText("Autorisation parentale")).not.toBeInTheDocument();
    });
  });

  it("files off: the message is in the two attachment fields only", async () => {
    show(at("2011-01-01"), { attachmentsEnabled: false });
    const off = /n'est pas disponible/;
    expect(screen.queryByText(off)).not.toBeInTheDocument();
    await click(/^Ton parent ou tuteur/);
    expect(screen.getAllByText(off)).toHaveLength(1);
    await click("Continuer");
    await click("Continuer quand même");
    expect(title()).toHaveTextContent("Ton profil");
    expect(screen.getAllByText(off)).toHaveLength(1);
  });
});
