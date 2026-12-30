import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { correctionsQuery } from "@/lib/todayAddresses";
import { parseAlertFilters, type AlertFilters } from "@/server/services/alerts";
import type { Actor } from "@/server/policy/types";
import type { TodayContext } from "@/server/services/today";
import { CorrectionsView } from "../ToCorrect";

const actor: Actor = {
  userId: "u1",
  name: "Alex Démo",
  email: "alex@binivol.test",
  profiles: new Set(),
};
const { todayCorrections } = vi.hoisted(() => ({ todayCorrections: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/today", () => ({ todayCorrections }));
vi.mock("../../benevoles/[ref]/actions", () => ({}));
vi.mock("../../benevoles/[ref]/followUpActions", () => ({}));

const row = (name: string) => ({
  key: name,
  code: "TRAINING_EXPIRED",
  personId: name,
  referenceId: null,
  ownerId: null,
  subject: name,
  message: "PSE.",
  href: "/benevoles/P-00001?onglet=formations",
  action: { type: "link", label: "Inscrire", href: "/benevoles/P-00001?onglet=formations" },
});
const found = (names: string[], personName: string | null = null) => ({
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
});
const day = new Date("2026-12-30T00:00:00.000Z");
const lines = { lines: [], context: {} as TodayContext };

const show = async (query: Record<string, string> = {}) =>
  render(
    await CorrectionsView({
      actor,
      day,
      today: lines,
      filters: parseAlertFilters(correctionsQuery(query)),
    }),
  );
const choice = (name: string) =>
  within(screen.getByRole("navigation", { name: "Fiches à afficher" })).getByRole("link", { name });
const asked = () => todayCorrections.mock.lastCall?.[3] as AlertFilters;
const details = () => screen.getByText("Formation expirée depuis peu").closest("details");

beforeEach(() => {
  todayCorrections.mockReset().mockResolvedValue(found([]));
});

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
  ])("%j opens %s", async (query, scope) => {
    await show(query);
    expect(asked().scope).toBe(scope);
    expect(choice(scope === "mine" ? "Pour moi" : "Toutes")).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("each choice keeps the filters; the lines of the day are given back", async () => {
    todayCorrections.mockResolvedValue(found(["Alix Exemple"]));
    await show({ priorite: "HIGH" });
    expect(todayCorrections).toHaveBeenCalledWith(
      {},
      actor,
      lines.lines,
      asked(),
      day,
      lines.context,
    );
    expect(choice("Toutes")).not.toHaveAttribute("aria-current");
    expect(choice("Toutes")).toHaveAttribute("href", "/?voir=corriger&pour=tous&priorite=HIGH");
    expect(details()).not.toHaveAttribute("open");
  });

  it("an old link to a rule opens « Toutes », its group open; « Pour moi » keeps the rule", async () => {
    todayCorrections.mockResolvedValue(found(["Alix Exemple"]));
    await show({ regle: "TRAINING_EXPIRED" });
    expect(choice("Pour moi")).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=moi&regle=TRAINING_EXPIRED",
    );
    expect(details()).toHaveAttribute("open");
    expect(screen.getByRole("link", { name: "Alix Exemple" })).toBeVisible();
  });

  it("the filter form stays in the scope", async () => {
    const { container } = await show({ pour: "tous" });
    expect(container.querySelector("input[name='pour']")).toHaveValue("tous");
    expect(container.querySelector("input[name='voir']")).toHaveValue("corriger");
  });

  it.each([
    ["Priorité", { priorite: "LOW" }, "LOW"],
    ["Règle", { regle: "B3_DUE", pour: "moi" }, "B3_DUE"],
    ["Responsable", { responsable: "moi" }, "moi"],
  ])(
    "%s: shown as chosen, and « Effacer les filtres » keeps the scope",
    async (label, query, v) => {
      await show(query);
      expect(screen.getByLabelText(label)).toHaveValue(v);
      expect(screen.getByRole("link", { name: "Effacer les filtres" })).toHaveAttribute(
        "href",
        "/?voir=corriger",
      );
    },
  );

  it("no filter: nothing to clear", async () => {
    await show({ pour: "tous" });
    expect(screen.queryByRole("link", { name: "Effacer les filtres" })).toBeNull();
  });

  it("the person of an old link stays when the filters change", async () => {
    todayCorrections.mockResolvedValue(found([], "Alix Exemple"));
    const { container } = await show({ fiche: "P-00001" });
    expect(container.querySelector("input[name='fiche']")).toHaveValue("P-00001");
    expect(screen.getByText("0 chose à corriger pour Alix Exemple")).toBeInTheDocument();
  });

  it("counts the rows shown", async () => {
    todayCorrections.mockResolvedValue(found(["Alix Exemple", "Noé Fictif"]));
    await show();
    expect(screen.getByText("2 choses à corriger")).toBeInTheDocument();
  });

  it("nothing for the actor: says so and leads to everything", async () => {
    await show();
    expect(screen.getByText("Rien à corriger pour toi")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir toutes les fiches" })).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=tous",
    );
  });

  it("nothing for these filters is not « nothing for you »; « Voir toutes » leaves them", async () => {
    await show({ priorite: "LOW", regle: "B3_DUE", pour: "moi" });
    expect(screen.queryByText("Rien à corriger pour toi")).toBeNull();
    expect(screen.getByText("Rien ici")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir toutes les fiches" })).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=tous",
    );
  });

  it("« Toutes » with nothing left offers no way back to itself", async () => {
    await show({ pour: "tous" });
    expect(screen.queryByRole("link", { name: "Voir toutes les fiches" })).toBeNull();
  });
});
