import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SkillRow } from "@/server/services/skills";
import { SkillList } from "../SkillList";

const row = (code: string, numbers: Partial<SkillRow> = {}): SkillRow => ({
  code,
  label: `Libellé ${code}`,
  kind: "TRAINING",
  valid: 0,
  expiring: 0,
  expired: 0,
  planned: 0,
  ...numbers,
});

const parts = (link: HTMLElement) =>
  [...link.querySelectorAll<HTMLElement>("[data-part]")].map((p) => [
    p.dataset.part,
    p.style.width,
  ]);

describe("SkillList", () => {
  it("counts who can do it, and says the rest in words", () => {
    render(
      <SkillList
        skills={[
          row("PSE", { valid: 5, expiring: 2, expired: 1, planned: 1 }),
          row("OPR", { valid: 1, expired: 2, planned: 2 }),
          row("CI", { valid: 3 }),
          row("ECG"),
        ]}
        chosen="OPR"
        names={{}}
      />,
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(4);
    const [pse, opr, ci, ecg] = links as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    expect(pse).toHaveAttribute("href", "/benevoles/competences?competence=PSE");
    expect(pse).toHaveTextContent("7 personnes");
    expect(within(pse).getByText("2 à recycler, 1 expiré, 1 date prise")).toBeInTheDocument();
    expect(opr).toHaveTextContent("1 personne");
    expect(within(opr).getByText("2 expirés, 2 dates prises")).toBeInTheDocument();
    expect(ci).not.toHaveTextContent(/recycler|expiré|date/);
    // Nothing but a result to enter.
    expect(within(ecg).getByText("Résultat à saisir")).toBeInTheDocument();
    expect(opr).toHaveAttribute("aria-current", "true");
    expect(pse).not.toHaveAttribute("aria-current");
  });

  it("reads the name of the skill, not a raw code, and does not say it twice", () => {
    const paps = { ...row("CHEF_PAPS", { valid: 1 }), label: "Chef de PAPS" };
    render(
      <SkillList
        skills={[paps, row("PSE")]}
        chosen={null}
        names={{ CHEF_PAPS: "Chef de PAPS", PSE: "PSE" }}
      />,
    );
    const [first, second] = screen.getAllByRole("link") as [HTMLElement, HTMLElement];
    expect(first).not.toHaveTextContent("CHEF_PAPS");
    expect(within(first).getAllByText("Chef de PAPS")).toHaveLength(1);
    expect(first).toHaveAttribute("href", "/benevoles/competences?competence=CHEF_PAPS");
    expect(within(second).getByText("Libellé PSE")).toBeInTheDocument();
  });

  it("draws the three parts on one scale, without the empty ones", () => {
    render(
      <SkillList
        skills={[row("PSE", { valid: 5, expiring: 2, expired: 1 }), row("CI", { valid: 2 })]}
        chosen={null}
        names={{}}
      />,
    );
    const [pse, ci] = screen.getAllByRole("link") as [HTMLElement, HTMLElement];
    expect(parts(pse)).toEqual([
      ["valid", "62.5%"],
      ["expiring", "25%"],
      ["expired", "12.5%"],
    ]);
    expect(parts(ci)).toEqual([["valid", "25%"]]);
  });
});
