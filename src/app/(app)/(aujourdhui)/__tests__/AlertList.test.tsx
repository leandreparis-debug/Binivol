import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { correctionsQuery } from "@/lib/todayAddresses";
import { parseAlertFilters } from "@/server/services/alerts";
import type { Actor } from "@/server/policy/types";
import { AlertList } from "../AlertList";

const actor: Actor = {
  userId: "u1",
  name: "Alex Démo",
  email: "alex@binivol.test",
  profiles: new Set(),
};
const { alertsFor } = vi.hoisted(() => ({ alertsFor: vi.fn() }));

vi.mock("@/server/db", () => ({
  getDb: () => ({
    person: {
      findUnique: () => Promise.resolve({ id: "p1", firstName: "Alix", lastName: "Exemple" }),
    },
  }),
}));
vi.mock("@/server/alerts/load", () => ({ alertsFor, canSeeAlerts: () => true }));

const late = {
  code: "TRAINING_EXPIRED",
  priority: "HIGH",
  topic: "training",
  personId: "p1",
  subject: "Alix Exemple",
  message: "PSE.",
  href: "/benevoles/P-00001?onglet=formations",
  ownerId: null,
};

const show = async (query: Record<string, string> = {}) =>
  render(await AlertList({ actor, filters: parseAlertFilters(correctionsQuery(query)) }));
const choice = (name: string) =>
  within(screen.getByRole("navigation", { name: "Alertes à afficher" })).getByRole("link", {
    name,
  });
const askedScope = () => (alertsFor.mock.lastCall?.[2] as { scope: string }).scope;

beforeEach(() => {
  alertsFor.mockReset().mockResolvedValue([]);
});

describe("the scope of the alerts", () => {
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
    expect(parseAlertFilters(correctionsQuery(query as Record<string, string>)).scope).toBe(scope);
  });

  it("opens on « Pour moi », and each choice keeps the filters", async () => {
    alertsFor.mockResolvedValue([late]);
    await show({ priorite: "HIGH" });
    expect(askedScope()).toBe("mine");
    expect(choice("Pour moi")).toHaveAttribute("aria-current", "true");
    expect(choice("Toutes")).not.toHaveAttribute("aria-current");
    expect(choice("Toutes")).toHaveAttribute("href", "/?voir=corriger&pour=tous&priorite=HIGH");
    expect(screen.getByRole("link", { name: "Alix Exemple" })).toBeInTheDocument();
  });

  it("an old link to a rule opens « Toutes »; « Pour moi » keeps the rule", async () => {
    await show({ regle: "B3_DUE" });
    expect(askedScope()).toBe("all");
    expect(choice("Toutes")).toHaveAttribute("aria-current", "true");
    expect(choice("Pour moi")).toHaveAttribute("href", "/?voir=corriger&pour=moi&regle=B3_DUE");
    expect(screen.getByText("Aucune alerte")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Voir toutes les alertes" })).toBeNull();
  });

  it("the filter form stays in the scope", async () => {
    const { container } = await show({ pour: "tous" });
    expect(container.querySelector("input[name='pour']")).toHaveValue("tous");
    expect(container.querySelector("input[name='voir']")).toHaveValue("corriger");
  });

  it("the person of an old link stays when the filters change", async () => {
    const { container } = await show({ fiche: "P-00001" });
    expect(container.querySelector("input[name='fiche']")).toHaveValue("P-00001");
    expect(screen.getByRole("status")).toHaveTextContent("0 alerte pour Alix Exemple");
  });

  it("nothing for the actor: says so and leads to every alert", async () => {
    await show();
    expect(screen.getByText("Rien pour toi en ce moment.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir toutes les alertes" })).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=tous",
    );
  });

  it("« Voir toutes les alertes » leaves the filters behind", async () => {
    alertsFor.mockResolvedValue([late]);
    await show({ priorite: "LOW", regle: "B3_DUE", pour: "moi" });
    expect(screen.getByRole("link", { name: "Voir toutes les alertes" })).toHaveAttribute(
      "href",
      "/?voir=corriger&pour=tous",
    );
  });

  it("alerts hidden by the filters are not « nothing »", async () => {
    alertsFor.mockResolvedValue([late]);
    await show({ priorite: "LOW" });
    expect(screen.queryByText("Rien pour toi en ce moment.")).toBeNull();
    expect(screen.getByText("Aucune alerte")).toBeInTheDocument();
  });
});
