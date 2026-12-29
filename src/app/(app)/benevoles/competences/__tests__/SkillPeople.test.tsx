import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillPerson, SkillRow } from "@/server/services/skills";
import { SkillList } from "../SkillList";
import { SkillPeople } from "../SkillPeople";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

let phone = false;
beforeEach(() => {
  phone = false;
  vi.stubGlobal("matchMedia", () => ({
    matches: phone,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  replace.mockReset();
});

const skill: SkillRow = {
  code: "PSE",
  label: "Premiers secours en équipe",
  kind: "TRAINING",
  valid: 2,
  expiring: 1,
  expired: 1,
  planned: 1,
};
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const person = (
  name: string,
  state: SkillPerson["state"],
  date: string | null,
  email: string | null = `${name.toLowerCase()}@exemple.test`,
): SkillPerson => ({
  ref: `P-${name}`,
  name,
  phone: null,
  email,
  state,
  date: date ? day(date) : null,
});
const people = [
  person("Alix", "EXPIRED", "2026-11-03"),
  person("Basile", "EXPIRING", "2026-12-31"),
  person("Chloe", "PLANNED", "2027-01-12"),
  person("Denis", "PENDING", "2026-10-10"),
  person("Elsa", "VALID", "2028-12-31", null),
  person("Farid", "VALID", null),
];

const wordsOf = () =>
  screen
    .getAllByRole("listitem")
    .map((li) => li.querySelector("[data-state]")?.textContent ?? null);

describe("SkillPeople", () => {
  it("on a computer: each person beside the list, her state in words with its date", async () => {
    const user = userEvent.setup();
    render(<SkillPeople name="PSE" skill={skill} people={people} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    const panel = screen.getByRole("region", { name: "PSE" });
    expect(panel).toHaveTextContent("3 personnes peuvent le faire, sur 6.");
    expect(wordsOf()).toEqual([
      "Expiré depuis le 03/11/2026",
      "À recycler avant le 31/12/2026",
      "Date prise le 12/01/2027",
      "Résultat à saisir depuis le 10/10/2026",
      "Valide jusqu'au 31/12/2028",
      "Valide",
    ]);
    expect(within(panel).getByRole("link", { name: "Alix" })).toHaveAttribute(
      "href",
      "/benevoles/P-Alix?onglet=formations",
    );
    expect(within(panel).getByRole("link", { name: "Voir dans l'annuaire" })).toHaveAttribute(
      "href",
      "/benevoles?avec=PSE",
    );
    await user.click(within(panel).getByRole("button", { name: "Copier les e-mails" }));
    expect(await navigator.clipboard.readText()).toBe(
      "alix@exemple.test;basile@exemple.test;chloe@exemple.test;denis@exemple.test;farid@exemple.test",
    );
    expect(await within(panel).findByText("5 e-mails copiés.")).toBeInTheDocument();
    expect(panel).toHaveTextContent("1 personne sans e-mail");
  });

  it("a function says since when", () => {
    render(
      <SkillPeople
        name="CI"
        skill={{ ...skill, code: "CI", kind: "FUNCTION", valid: 2, expiring: 0 }}
        people={[person("Alix", "VALID", "2025-09-01"), person("Basile", "VALID", null)]}
      />,
    );
    expect(wordsOf()).toEqual(["En fonction depuis le 01/09/2025", "En fonction"]);
    expect(screen.getByRole("region")).toHaveTextContent("2 personnes peuvent le faire.");
  });

  it.each([false, true])("is titled with the name, said once (phone: %s)", (onPhone) => {
    phone = onPhone;
    render(
      <SkillPeople
        name="Chef de PAPS"
        skill={{ ...skill, code: "CHEF_PAPS", label: "Chef de PAPS" }}
        people={people}
      />,
    );
    const panel = screen.getByRole(onPhone ? "dialog" : "region", { name: "Chef de PAPS" });
    expect(within(panel).getAllByText("Chef de PAPS")).toHaveLength(1);
    expect(within(panel).getByRole("link", { name: "Voir dans l'annuaire" })).toHaveAttribute(
      "href",
      "/benevoles?avec=CHEF_PAPS",
    );
  });

  it("nobody can do it: no link to an empty directory", () => {
    render(
      <SkillPeople
        name="PSE"
        skill={{ ...skill, valid: 0, expiring: 0 }}
        people={[person("Alix", "EXPIRED", "2026-11-03")]}
      />,
    );
    expect(screen.getByRole("region")).toHaveTextContent(
      "Personne ne peut le faire pour l'instant.",
    );
    expect(screen.queryByRole("link", { name: "Voir dans l'annuaire" })).toBeNull();
  });

  it("on a phone: a dialog, and closing it goes back to the skill in the list", async () => {
    phone = true;
    const user = userEvent.setup();
    render(
      <>
        <SkillList skills={[skill]} chosen="PSE" names={{ PSE: "PSE" }} />
        <SkillPeople name="PSE" skill={skill} people={people} />
      </>,
    );
    const dialog = screen.getByRole("dialog", { name: "PSE" });
    expect(dialog).toHaveAccessibleDescription("Premiers secours en équipe");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(6);
    await user.click(within(dialog).getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/benevoles/competences", { scroll: false });
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /^PSE/ })).toHaveFocus();
    });
  });
});
