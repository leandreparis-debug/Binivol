import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ACTIVITY_OPTIONS } from "@/lib/dossierForms";
import { submissionIssues, type DossierDraft } from "@/lib/dossierSchema";
import { ProfileStep, summaryRows } from "./steps";

const day = new Date("2026-11-05T00:00:00.000Z");

/** The step with its real state and the real rules, errors shown. */
function Harness({ initial, spy }: { initial: DossierDraft; spy: (d: DossierDraft) => void }) {
  const [draft, setDraft] = useState(initial);
  const issues = submissionIssues(draft, { day, attachmentKinds: [] });
  const update = (next: DossierDraft) => {
    setDraft(next);
    spy(next);
  };
  return (
    <ProfileStep
      draft={draft}
      errorOf={(field) => issues.find((i) => i.step === "profil" && i.field === field)?.message}
      onCrf={(value) => {
        update({ ...draft, crf: { ...draft.crf, ...value } });
      }}
      onProfile={(value) => {
        update({ ...draft, profile: { ...draft.profile, ...value } });
      }}
    />
  );
}
const show = (initial: DossierDraft = {}) => {
  const spy = vi.fn<(d: DossierDraft) => void>();
  render(<Harness initial={initial} spy={spy} />);
  return { last: () => spy.mock.lastCall?.[0] };
};
const nivol = () => screen.queryByLabelText("Ton NIVOL");
const crfEmail = () => screen.queryByLabelText("Ton e-mail Croix-Rouge");

const answer = (question: string, name: "Oui" | "Non") =>
  within(screen.getByRole("radiogroup", { name: new RegExp(question) })).getByRole("radio", {
    name,
  });
const volunteer = (name: "Oui" | "Non") => answer("Déjà bénévole", name);

describe("ProfileStep, wished activities", () => {
  it("offers the current choices only", () => {
    show();
    expect(ACTIVITY_OPTIONS).toEqual(["Secours", "Urgence", "Formation", "Autre"]);
    expect(screen.getAllByRole("checkbox").map((box) => box.parentElement?.textContent)).toEqual([
      ...ACTIVITY_OPTIONS,
    ]);
  });

  it("a removed activity can be unticked", async () => {
    const { last } = show({ crf: { activities: ["Ancien choix", "Autre"] } });
    const old = screen.getByRole("checkbox", { name: "Ancien choix" });
    expect(old).toBeChecked();
    await userEvent.click(old);
    expect(last()?.crf?.activities).toEqual(["Autre"]);
    expect(screen.queryByRole("checkbox", { name: "Ancien choix" })).not.toBeInTheDocument();
  });

  it("the four can be chosen together", () => {
    show({ crf: { activities: [...ACTIVITY_OPTIONS] } });
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeEnabled();
  });
});

describe("ProfileStep, already a volunteer", () => {
  it("asks one question, and the NIVOL and e-mail only after « Oui »", async () => {
    show();
    expect(nivol()).not.toBeInTheDocument();
    await userEvent.click(volunteer("Oui"));
    expect(nivol()).toHaveAccessibleDescription(/11 chiffres et une lettre.*Pegass/);
    expect(crfEmail()).toBeInTheDocument();
    await userEvent.click(volunteer("Non"));
    expect(nivol()).not.toBeInTheDocument();
  });

  it.each([undefined, true])(
    "an old draft with « Non » and a wrong NIVOL shows the field and a hint (hasNivol %s)",
    (hasNivol) => {
      show({ crf: { alreadyVolunteer: false, hasNivol, nivol: "123" } });
      expect(nivol()).toHaveValue("123");
      expect(nivol()).toHaveAccessibleDescription(/À vérifier.*envoyer/);
      expect(nivol()).not.toBeInvalid();
    },
  );

  it("a complete NIVOL, with or without spaces, has the usual hint", () => {
    show({ crf: { alreadyVolunteer: true, nivol: "000 1234 5678 a" } });
    expect(nivol()).toHaveAccessibleDescription(/Pegass/);
  });

  it.each([undefined, true])(
    "a wrong Croix-Rouge e-mail shows the field and its error (hasCrfEmail %s)",
    (hasCrfEmail) => {
      show({ crf: { hasCrfEmail, crfEmail: "a@exemple.test" } });
      expect(crfEmail()).toHaveValue("a@exemple.test");
      expect(crfEmail()).toHaveAccessibleDescription(/@croix-rouge.fr/);
    },
  );

  it("does not show a number that « Non » already sets aside", async () => {
    show({ crf: { hasNivol: false, nivol: "123" } });
    expect(nivol()).not.toBeInTheDocument();
    await userEvent.click(volunteer("Oui"));
    expect(nivol()).toHaveValue("");
  });

  it("typing declares the number, clearing removes the declaration and keeps the field", async () => {
    const { last } = show({ crf: { alreadyVolunteer: false, nivol: "1" } });
    const field = nivol();
    if (!field) throw new Error("NIVOL");
    await userEvent.type(field, "2");
    expect(last()?.crf).toMatchObject({ nivol: "12", hasNivol: true });
    await userEvent.clear(field);
    expect(last()?.crf?.hasNivol).toBeUndefined();
    expect(field).toHaveFocus();
  });
});

describe("ProfileStep, driving licence", () => {
  const licence = (name: "Oui" | "Non") => answer("As-tu le permis de conduire", name);
  const categories = () => screen.queryByRole("group", { name: /Quelles catégories/ });

  it("asks the question, and the categories only after « Oui », B first", async () => {
    const { last } = show();
    expect(screen.getByRole("radiogroup", { name: /permis de conduire/ })).toBeRequired();
    expect(screen.getByText("Dis si tu as le permis de conduire.")).toBeInTheDocument();
    expect(categories()).not.toBeInTheDocument();
    await userEvent.click(licence("Oui"));
    const boxes = within(screen.getByRole("group", { name: /Quelles catégories/ })).getAllByRole(
      "checkbox",
    );
    const [first] = boxes;
    if (!first) throw new Error("catégories");
    expect(first.parentElement).toHaveTextContent(/^B$/);
    expect(categories()).toHaveAccessibleDescription(/Choisis au moins une catégorie/);
    await userEvent.click(first);
    expect(last()?.profile).toEqual({ hasLicense: true, licenses: ["B"] });
    expect(screen.queryByText(/Choisis au moins une catégorie/)).not.toBeInTheDocument();
    await userEvent.click(licence("Non"));
    expect(categories()).not.toBeInTheDocument();
  });
});

it("asks neither diploma, nor work, nor membership", () => {
  show({ profile: { diplomas: [{ label: "BAFA" }], profession: "Comptable" } });
  expect(screen.queryByText(/dipl[oô]me|profession|entreprise|adhésion/i)).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue(/BAFA|Comptable/)).not.toBeInTheDocument();
});

describe("summary of the profile", () => {
  const rows = (draft: DossierDraft) => Object.fromEntries(summaryRows("profil", draft, []));

  it("says what is left to give, and never repeats a hidden answer", () => {
    expect(rows({ crf: { alreadyVolunteer: true } })).toEqual({
      "Déjà bénévole": "Oui",
      NIVOL: "À compléter",
    });
    expect(rows({ crf: { alreadyVolunteer: true, nivol: "00012345678A" } }).NIVOL).toBe(
      "00012345678A",
    );
    expect(rows({ crf: { alreadyVolunteer: true, nivol: "0001234" } }).NIVOL).toBe(
      "0001234 (à vérifier)",
    );
    expect(rows({ profile: { hasLicense: false, licenses: ["B"] } })).toEqual({
      "Permis de conduire": "Non",
    });
    expect(rows({ profile: { hasLicense: true, licenses: ["B", "A2"] } })).toEqual({
      "Permis de conduire": "B, A2",
    });
  });
});

describe("levels, years and issuers of an older draft", () => {
  const old: DossierDraft = {
    crf: { hasNivol: false },
    profile: {
      skills: [{ label: "Informatique", level: "EXPERT" }],
      languages: [{ label: "Anglais", level: "FLUENT" }],
      diplomas: [{ label: "PSE1", year: "2019", issuer: "CRF" }],
    },
  };

  it("no level, year or issuer on screen or in the summary", () => {
    show(old);
    expect(screen.queryByRole("combobox", { name: /niveau|organisme/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/niveau|année|organisme/i)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("2019")).not.toBeInTheDocument();
    expect(summaryRows("profil", old, [])).toEqual([
      ["NIVOL", "Non"],
      ["Langues", "Anglais"],
      ["Compétences", "Informatique"],
    ]);
  });
});
