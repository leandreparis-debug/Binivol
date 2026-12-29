import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { directoryHref, parseDirectoryQuery, type DirectoryQuery } from "@/lib/directoryFilters";
import { FilterPanel } from "../FilterPanel";

const SKILLS = ["PSE", "PSC", "OPR", "ECG", "CI", "TCAU", "FCPSE", "TCEO", "I_GQS", "UNIQUE"].map(
  (code) => ({ code, label: `Formation ${code}` }),
);

function Harness({
  start,
  total,
  skills = SKILLS,
}: {
  start: DirectoryQuery;
  total: number;
  skills?: typeof SKILLS;
}) {
  const [query, setQuery] = useState(start);
  return (
    <>
      <output data-testid="address">{directoryHref(query)}</output>
      <FilterPanel
        query={query}
        total={total}
        skills={skills}
        names={{ I_GQS: "Initiateur GQS" }}
        canSeeArchived
        onChange={setQuery}
      />
    </>
  );
}

async function open(params: Record<string, string> = {}, total = 12, skills = SKILLS) {
  const user = userEvent.setup();
  render(<Harness start={parseDirectoryQuery(params)} total={total} skills={skills} />);
  await user.click(screen.getByRole("button", { name: /^Filtres/ }));
  const panel = screen.getByRole("dialog", { name: "Filtres" });
  const group = (name: string) => within(within(panel).getByRole("group", { name }));
  return {
    user,
    panel: within(panel),
    group,
    chip: (side: string, name: string) => group(side).getByRole("button", { name }),
    address: () => screen.getByTestId("address").textContent,
  };
}

describe("FilterPanel", () => {
  it("choosing PSE in « Avec » takes it off « Sans », and back", async () => {
    const { user, chip, address } = await open({ sans: "PSE,ECG" });
    await user.click(chip("Avec", "PSE"));
    expect(address()).toBe("/benevoles?avec=PSE&sans=ECG");
    expect(chip("Avec", "PSE")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Sans", "PSE")).toHaveAttribute("aria-pressed", "false");
    await user.click(chip("Sans", "PSE"));
    expect(address()).toBe("/benevoles?sans=ECG,PSE");
  });

  it("the mode choice shows from two skills, and hides below", async () => {
    const { user, panel, chip, address } = await open({ avec: "PSE", sans: "ECG" });
    expect(panel.queryByRole("button", { name: "L'une ou l'autre" })).toBeNull();
    expect(panel.queryByRole("button", { name: "Sans aucune" })).toBeNull();
    await user.click(chip("Avec", "PSC"));
    await user.click(panel.getByRole("button", { name: "L'une ou l'autre" }));
    expect(address()).toBe("/benevoles?avec=PSE,PSC&avecMode=une&sans=ECG");
    await user.click(chip("Sans", "OPR"));
    await user.click(panel.getByRole("button", { name: "Sans aucune" }));
    expect(address()).toBe("/benevoles?avec=PSE,PSC&avecMode=une&sans=ECG,OPR&sansMode=aucune");
    await user.click(chip("Avec", "PSC"));
    expect(panel.queryByRole("button", { name: "L'une ou l'autre" })).toBeNull();
  });

  it("focus stays in the panel, on the choice", async () => {
    const { user, panel, chip } = await open();
    await user.click(chip("Avec", "PSE"));
    expect(chip("Avec", "PSE")).toHaveFocus();
    await user.click(panel.getByRole("button", { name: "Effacer" }));
    expect(panel.getByRole("button", { name: "Effacer" })).toHaveFocus();
  });

  it("shows the 8 most held skills and the chosen ones, then all of them", async () => {
    const { user, group, chip } = await open({ avec: "UNIQUE" });
    const shown = (side: string) =>
      group(side)
        .getAllByRole("button")
        .map((b) => b.textContent);
    const first = SKILLS.slice(0, 8).map((s) => s.code);
    expect(shown("Avec")).toEqual([...first, "UNIQUE", "Toutes les compétences"]);
    expect(shown("Sans")).toEqual([...first, "Toutes les compétences"]);
    // Taken off, it stays in place: the focus is not lost.
    await user.click(chip("Avec", "UNIQUE"));
    expect(chip("Avec", "UNIQUE")).toHaveFocus();
    const all = chip("Avec", "Toutes les compétences");
    expect(all).toHaveAttribute("aria-expanded", "false");
    await user.click(all);
    expect(all).toHaveAttribute("aria-expanded", "true");
    expect(all).toHaveFocus();
    expect(shown("Avec")).toEqual([...first, "Initiateur GQS", "UNIQUE", "Toutes les compétences"]);
    // A skill chosen in the whole list stays once it is folded again.
    await user.click(chip("Avec", "Initiateur GQS"));
    await user.click(all);
    expect(chip("Avec", "Initiateur GQS")).toHaveAttribute("aria-pressed", "true");
    expect(shown("Sans")).toEqual([...first, "Toutes les compétences"]);
  });

  it("shows no « Toutes les compétences » when nothing is left out", async () => {
    const { panel } = await open({}, 12, SKILLS.slice(0, 8));
    expect(panel.queryByRole("button", { name: "Toutes les compétences" })).toBeNull();
  });

  it("filters by situation, trainers and minors", async () => {
    const { user, chip, address } = await open();
    await user.click(chip("Situation", "En pause"));
    await user.click(chip("Seulement les", "Formateurs"));
    await user.click(chip("Seulement les", "Mineurs"));
    expect(address()).toBe("/benevoles?statut=PAUSED&mineur=1&formateur=1");
  });

  it("« Situation » also offers suspended, inactive, left and archived people", async () => {
    const { user, group, chip, address } = await open();
    expect(
      group("Situation")
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Actif", "En pause", "Suspendu", "Inactif", "Parti", "Stagiaire", "Archivé"]);
    await user.click(chip("Situation", "Suspendu"));
    await user.click(chip("Situation", "Archivé"));
    expect(address()).toBe("/benevoles?statut=SUSPENDED&archives=1");
  });

  it("« Stagiaire » in « Situation » is the shortcut; « Effacer » takes it off", async () => {
    const { user, panel, chip, address } = await open({ raccourci: "recycler" });
    const trainee = () => chip("Situation", "Stagiaire");
    expect(trainee()).toHaveAttribute("aria-pressed", "false");
    await user.click(trainee());
    expect(address()).toBe("/benevoles?raccourci=stagiaires");
    expect(trainee()).toHaveAttribute("aria-pressed", "true");
    await user.click(trainee());
    expect(address()).toBe("/benevoles");
    await user.click(trainee());
    await user.click(panel.getByRole("button", { name: "Effacer" }));
    expect(address()).toBe("/benevoles");
  });

  it("« Effacer » keeps the search, the shortcut and the sort", async () => {
    const { user, panel, address } = await open({
      q: "anne",
      raccourci: "recycler",
      tri: "mission",
      avec: "PSE",
      statut: "LEFT",
      archives: "1",
      indicateur: "BENURS",
      perimetre: "LASER",
      echeance: "proche",
    });
    await user.click(panel.getByRole("button", { name: "Effacer" }));
    expect(address()).toBe("/benevoles?q=anne&raccourci=recycler&tri=mission");
  });

  it.each([
    [12, "Voir 12 bénévoles"],
    [1, "Voir 1 bénévole"],
    [0, "Personne ne correspond"],
  ])("with %i people, the button says « %s » and closes", async (total, label) => {
    const { user, panel } = await open({}, total);
    await user.click(panel.getByRole("button", { name: label }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Filtres" })).toHaveFocus();
  });

  it("the button counts the filters in use", () => {
    render(<Harness start={parseDirectoryQuery({ avec: "PSE", sans: "ECG" })} total={3} />);
    expect(screen.getByRole("button", { name: "Filtres 2" })).toBeVisible();
  });
});
