import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { correctionsQuery } from "@/lib/todayAddresses";
import { parseAlertFilters } from "@/server/services/alerts";
import { shownAlertCodes } from "@/server/alerts/rules";
import type { TodayCorrections } from "@/server/services/today";
import type { CorrectionRow } from "@/server/today";
import { CorrectionsView } from "../ToCorrect";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../../benevoles/[ref]/actions", () => ({}));
vi.mock("../../benevoles/[ref]/followUpActions", () => ({}));

const row = (name: string): CorrectionRow => ({
  key: name,
  code: "TRAINING_EXPIRED",
  priority: "HIGH",
  personId: name,
  referenceId: null,
  ownerId: null,
  subject: name,
  message: "PSE.",
  href: "/benevoles/P-00001?onglet=formations",
  action: { type: "link", label: "Inscrire", href: "/benevoles/P-00001?onglet=formations" },
});
const found = (names: string[], personName: string | null = null): TodayCorrections => ({
  groups:
    names.length > 0
      ? [
          {
            code: "TRAINING_EXPIRED",
            label: "Formation expirée depuis peu",
            priority: "HIGH",
            rows: names.map(row),
          },
        ]
      : [],
  mine: names.length,
  shown: names.length,
  personName,
  rules: shownAlertCodes("OFF"),
});

const show = (query: Record<string, string> = {}, corrections = found([])) => {
  const filters = parseAlertFilters(correctionsQuery(query));
  const view = render(
    <CorrectionsView corrections={corrections} today="2026-12-30" filters={filters} />,
  );
  return { ...view, filters };
};
const choice = (name: string) =>
  within(screen.getByRole("navigation", { name: "Fiches à afficher" })).getByRole("link", { name });
const details = () => screen.getByText("Formation expirée depuis peu").closest("details");

describe("the scope of « À corriger »", () => {
  it.each([
    [{}, "mine"],
    [{ priorite: "HIGH" }, "mine"],
    [{ pour: "tous" }, "all"],
    [{ pour: "inconnu" }, "mine"],
    // Links saved before the two choices: nothing is hidden.
    [{ regle: "B3_DUE" }, "all"],
    [{ fiche: "P-00001" }, "all"],
    [{ regle: "B3_DUE", pour: "moi" }, "mine"],
    [{ regle: "inconnue" }, "mine"],
  ])("%j opens %s", (query, scope) => {
    expect(show(query).filters.scope).toBe(scope);
    expect(choice(scope === "mine" ? "Pour moi" : "Toutes")).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("each choice keeps the filters", () => {
    show({ priorite: "HIGH" }, found(["Alix Exemple"]));
    expect(choice("Toutes")).not.toHaveAttribute("aria-current");
    expect(choice("Toutes")).toHaveAttribute("href", "/?voir=corriger&pour=tous&priorite=HIGH");
    expect(details()).not.toHaveAttribute("open");
  });

  it("an old link to a rule opens « Toutes », its group open; « Pour moi » keeps the rule", () => {
    show({ regle: "TRAINING_EXPIRED" }, found(["Alix Exemple"]));
    expect(choice("Pour moi")).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=moi&regle=TRAINING_EXPIRED",
    );
    expect(details()).toHaveAttribute("open");
    expect(screen.getByRole("link", { name: "Alix Exemple" })).toBeVisible();
  });

  it("the filter form stays in the scope", () => {
    const { container } = show({ pour: "tous" });
    expect(container.querySelector("input[name='pour']")).toHaveValue("tous");
    expect(container.querySelector("input[name='voir']")).toHaveValue("corriger");
  });

  it.each([
    ["Priorité", { priorite: "LOW" }, "LOW"],
    ["Règle", { regle: "B3_DUE", pour: "moi" }, "B3_DUE"],
    ["Responsable", { responsable: "moi" }, "moi"],
  ])("%s: shown as chosen, and « Effacer les filtres » keeps the scope", (label, query, v) => {
    show(query);
    expect(screen.getByLabelText(label)).toHaveValue(v);
    expect(screen.getByRole("link", { name: "Effacer les filtres" })).toHaveAttribute(
      "href",
      "/?voir=corriger",
    );
  });

  it("no filter: nothing to clear", () => {
    show({ pour: "tous" });
    expect(screen.queryByRole("link", { name: "Effacer les filtres" })).toBeNull();
  });

  it("the person of an old link stays when the filters change", () => {
    const { container } = show({ fiche: "P-00001" }, found([], "Alix Exemple"));
    expect(container.querySelector("input[name='fiche']")).toHaveValue("P-00001");
    expect(screen.getByText("0 chose à corriger pour Alix Exemple")).toBeInTheDocument();
  });

  it("the rule on the erasure is offered only where the setting shows it", () => {
    const rules = () =>
      within(screen.getByRole("combobox", { name: "Règle" }))
        .getAllByRole("option")
        .map((o) => o.textContent);
    const { unmount } = show();
    expect(rules()).toContain("Formation qui expire bientôt");
    expect(rules()).not.toContain("Données à effacer après le NIVOL");
    unmount();
    show({ regle: "ERASURE_PENDING" }, { ...found([]), rules: shownAlertCodes("ON") });
    expect(rules()).toContain("Données à effacer après le NIVOL");
    expect(screen.getByLabelText("Règle")).toHaveValue("ERASURE_PENDING");
  });

  it("counts the rows shown", () => {
    show({}, found(["Alix Exemple", "Noé Fictif"]));
    expect(screen.getByText("2 choses à corriger")).toBeInTheDocument();
  });

  it("nothing for the actor: says so and leads to everything", () => {
    show();
    expect(screen.getByText("Rien à corriger pour toi")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir toutes les fiches" })).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=tous",
    );
  });

  it("nothing for these filters is not « nothing for you »; « Voir toutes » leaves them", () => {
    show({ priorite: "LOW", regle: "B3_DUE", pour: "moi" });
    expect(screen.queryByText("Rien à corriger pour toi")).toBeNull();
    expect(screen.getByText("Rien ici")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir toutes les fiches" })).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=tous",
    );
  });

  it("« Toutes » with nothing left offers no way back to itself", () => {
    show({ pour: "tous" });
    expect(screen.queryByRole("link", { name: "Voir toutes les fiches" })).toBeNull();
  });
});
