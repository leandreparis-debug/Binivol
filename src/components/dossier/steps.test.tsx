import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ACTIVITY_OPTIONS, LICENSE_OPTIONS } from "@/lib/dossierForms";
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
      catalog={[]}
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

describe("ProfileStep, wished activities", () => {
  it("offers the current choices only", () => {
    show();
    expect(screen.getAllByRole("checkbox")).toHaveLength(
      ACTIVITY_OPTIONS.length + LICENSE_OPTIONS.length,
    );
  });

  it("a removed activity can be unticked", async () => {
    const { last } = show({ crf: { activities: ["Ancien choix", "Logistique"] } });
    const old = screen.getByRole("checkbox", { name: "Ancien choix" });
    expect(old).toBeChecked();
    await userEvent.click(old);
    expect(last()?.crf?.activities).toEqual(["Logistique"]);
    expect(screen.queryByRole("checkbox", { name: "Ancien choix" })).not.toBeInTheDocument();
  });

  it("stops at four choices", () => {
    show({ crf: { activities: ACTIVITY_OPTIONS.slice(0, 4) } });
    expect(screen.getByRole("checkbox", { name: "Communication" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Logistique" })).toBeEnabled();
  });
});

describe("ProfileStep, already a volunteer", () => {
  it("asks one question, and the NIVOL and e-mail only after « Oui »", async () => {
    show();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(nivol()).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Oui" }));
    expect(nivol()).toBeInTheDocument();
    expect(crfEmail()).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Non" }));
    expect(nivol()).not.toBeInTheDocument();
  });

  it.each([undefined, true])(
    "an old draft with « Non » and a wrong NIVOL shows the field and its error (hasNivol %s)",
    (hasNivol) => {
      show({ crf: { alreadyVolunteer: false, hasNivol, nivol: "123" } });
      expect(nivol()).toHaveValue("123");
      expect(nivol()).toHaveAccessibleDescription(/NIVOL invalide/);
    },
  );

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
    await userEvent.click(screen.getByRole("radio", { name: "Oui" }));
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
      ["Diplômes", "PSE1"],
      ["Langues", "Anglais"],
      ["Compétences", "Informatique"],
    ]);
  });
});
