import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { MissionCandidate } from "@/server/services/missions";
import { PeoplePicker } from "../PeoplePicker";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const person = (
  n: number,
  firstName: string,
  lastName: string,
  more: Partial<MissionCandidate> = {},
): MissionCandidate => ({
  id: `p${n}`,
  ref: `P-0000${n}`,
  firstName,
  lastName,
  status: "ACTIVE",
  leftAt: null,
  ...more,
});
const people = [
  person(1, "Anne", "Adam"),
  person(2, "Clémence", "Petit", { status: "PAUSED" }),
  person(3, "Jean-Pierre", "Roux"),
  person(4, "Zoé", "Test", { status: "LEFT", leftAt: day("2026-11-15") }),
];

/** The parent holds the choice, as the two forms do. */
function Picker({ date, list = people }: { date: Date | null; list?: MissionCandidate[] }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return <PeoplePicker people={list} date={date} selected={selected} onChange={setSelected} />;
}
const names = () =>
  within(screen.getByRole("list"))
    .getAllByRole("checkbox")
    .map((box) => box.closest("label")?.textContent);
const search = () => screen.getByRole("searchbox", { name: "Chercher par nom" });
const box = (name: RegExp) => screen.getByRole("checkbox", { name });

describe("PeoplePicker", () => {
  it("says the status in words when the person is not active", () => {
    render(<Picker date={day("2026-11-01")} />);
    expect(names()).toEqual([
      "Anne Adam",
      "Clémence PetitEn pause",
      "Jean-Pierre Roux",
      "Zoé TestParti(e)",
    ]);
  });

  it("offers only the people who can join on the date", () => {
    render(<Picker date={day("2026-12-01")} />);
    expect(names()).toEqual(["Anne Adam", "Clémence PetitEn pause", "Jean-Pierre Roux"]);
  });

  it.each([
    ["clemence", "Clémence PetitEn pause"],
    ["PETIT clé", "Clémence PetitEn pause"],
    ["jean pierre", "Jean-Pierre Roux"],
  ])("finds « %s » without accents, in any order", async (query, found) => {
    render(<Picker date={day("2026-12-01")} />);
    await userEvent.type(search(), query);
    expect(names()).toEqual([found]);
  });

  it("says when no name matches", async () => {
    render(<Picker date={day("2026-12-01")} />);
    await userEvent.type(search(), "xyz");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Personne à ce nom.")).toBeInTheDocument();
  });

  it("keeps the choice when another name is searched, and counts it", async () => {
    render(<Picker date={day("2026-12-01")} />);
    expect(screen.getByText("0 personne choisie")).toBeInTheDocument();
    await userEvent.type(search(), "adam");
    await userEvent.click(box(/Anne Adam/));
    expect(screen.getByText("1 personne choisie")).toBeInTheDocument();
    await userEvent.clear(search());
    await userEvent.type(search(), "roux");
    await userEvent.click(box(/Roux/));
    expect(screen.getByText("2 personnes choisies")).toBeInTheDocument();
    await userEvent.clear(search());
    expect(box(/Anne Adam/)).toBeChecked();
    await userEvent.click(box(/Anne Adam/));
    expect(screen.getByText("1 personne choisie")).toBeInTheDocument();
  });

  it("does not send the form when Enter is pressed in the search", async () => {
    const submit = vi.fn((e: React.SyntheticEvent) => {
      e.preventDefault();
    });
    render(
      <form onSubmit={submit}>
        <Picker date={day("2026-12-01")} />
        <button type="submit">Envoyer</button>
      </form>,
    );
    await userEvent.type(search(), "adam{Enter}");
    expect(submit).not.toHaveBeenCalled();
  });

  it("takes out who can no longer join when the date changes, and says so", async () => {
    const view = render(<Picker date={day("2026-11-01")} />);
    await userEvent.click(box(/Zoé Test/));
    await userEvent.click(box(/Anne Adam/));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    view.rerender(<Picker date={day("2026-12-01")} />);

    expect(screen.getByText("1 personne choisie")).toBeInTheDocument();
    expect(box(/Anne Adam/)).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 personne enlevée de ton choix, car partie avant cette date : Zoé Test.",
    );

    // Back to the first date: offered again, but not chosen behind the user's back.
    view.rerender(<Picker date={day("2026-11-01")} />);
    expect(box(/Zoé Test/)).not.toBeChecked();
  });

  it("keeps the choice while the date is empty", async () => {
    const view = render(<Picker date={day("2026-11-01")} />);
    await userEvent.click(box(/Zoé Test/));
    view.rerender(<Picker date={null} />);
    expect(box(/Zoé Test/)).toBeChecked();
  });

  it("names everybody taken out by several changes of date", async () => {
    const left = (iso: string) => ({ status: "LEFT", leftAt: day(iso) }) as const;
    const list = [
      person(1, "Léo", "Un", left("2026-11-10")),
      person(2, "Mia", "Deux", left("2026-11-20")),
    ];
    const view = render(<Picker date={day("2026-11-01")} list={list} />);
    await userEvent.click(box(/Léo/));
    await userEvent.click(box(/Mia/));
    view.rerender(<Picker date={day("2026-11-15")} list={list} />);
    view.rerender(<Picker date={day("2026-11-25")} list={list} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "2 personnes enlevées de ton choix, car parties avant cette date : Léo Un, Mia Deux.",
    );
    expect(screen.getByText("Personne à ajouter.")).toBeInTheDocument();
  });

  it("tells two people with the same name apart by their number", () => {
    const list = [person(1, "Anne", "Adam"), person(5, "Anne", "Adam"), person(3, "Léo", "Roux")];
    render(<Picker date={null} list={list} />);
    expect(names()).toEqual(["Anne AdamP-00001", "Anne AdamP-00005", "Léo Roux"]);
  });
});
