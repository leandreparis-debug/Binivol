import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseAlertFilters } from "@/server/services/alerts";
import AlertsPage from "../page";

const { alertsFor, setting } = vi.hoisted(() => ({ alertsFor: vi.fn(), setting: vi.fn() }));

vi.mock("@/server/auth/actor", () => ({
  requireActor: () => Promise.resolve({ userId: "u1", name: "Alex Démo", profiles: new Set() }),
}));
vi.mock("@/server/db", () => ({
  getDb: () => ({
    setting: { findMany: setting },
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
  render(await AlertsPage({ searchParams: Promise.resolve(query) }));
const choice = (name: string) =>
  within(screen.getByRole("navigation", { name: "Alertes à afficher" })).getByRole("link", {
    name,
  });
const askedScope = () => (alertsFor.mock.lastCall?.[2] as { scope: string }).scope;

beforeEach(() => {
  alertsFor.mockReset().mockResolvedValue([]);
  setting.mockReset().mockResolvedValue([]);
});

describe("the rule on the erasure", () => {
  const rules = () =>
    within(screen.getByRole("combobox", { name: "Règle" }))
      .getAllByRole("option")
      .map((o) => o.textContent);

  it("is not named while the setting is OFF", async () => {
    await show();
    expect(rules()).not.toContain("Adresse et naissance à effacer");
    expect(rules()).toContain("Formation qui expire bientôt");
  });

  it("is in the filter once it is ON", async () => {
    setting.mockResolvedValue([{ key: "SENSITIVE_ERASURE", value: "ON" }]);
    await show();
    expect(rules()).toContain("Adresse et naissance à effacer");
  });
});

describe("scope of /alertes", () => {
  it.each([
    [{}, "mine"],
    [{ priorite: "HIGH" }, "mine"],
    [{ pour: "tous" }, "all"],
    [{ pour: "inconnu" }, "mine"],
    // Links saved before the two choices: nothing is hidden.
    [{ regle: "B3_DUE" }, "all"],
    [{ personne: "P-00001" }, "all"],
    [{ regle: "B3_DUE", pour: "moi" }, "mine"],
    [{ regle: "inconnue" }, "mine"],
  ])("%j opens %s", (query, scope) => {
    expect(parseAlertFilters(query as Record<string, string>).scope).toBe(scope);
  });

  it("opens on « Pour moi », and each choice keeps the filters", async () => {
    alertsFor.mockResolvedValue([late]);
    await show({ priorite: "HIGH" });
    expect(askedScope()).toBe("mine");
    expect(choice("Pour moi")).toHaveAttribute("aria-current", "true");
    expect(choice("Toutes")).not.toHaveAttribute("aria-current");
    expect(choice("Toutes")).toHaveAttribute("href", "/alertes?pour=tous&priorite=HIGH");
    expect(screen.getByRole("link", { name: "Alix Exemple" })).toBeInTheDocument();
  });

  it("an old link to a rule opens « Toutes »; « Pour moi » keeps the rule", async () => {
    await show({ regle: "B3_DUE" });
    expect(askedScope()).toBe("all");
    expect(choice("Toutes")).toHaveAttribute("aria-current", "true");
    expect(choice("Pour moi")).toHaveAttribute("href", "/alertes?pour=moi&regle=B3_DUE");
    expect(screen.getByText("Aucune alerte")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Voir toutes les alertes" })).toBeNull();
  });

  it("the filter form stays in the scope", async () => {
    const { container } = await show({ pour: "tous" });
    expect(container.querySelector("input[name='pour']")).toHaveValue("tous");
  });

  it("nothing for the actor: says so and leads to every alert", async () => {
    await show();
    expect(screen.getByText("Rien pour toi en ce moment.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir toutes les alertes" })).toHaveAttribute(
      "href",
      "/alertes?pour=tous",
    );
  });

  it("« Voir toutes les alertes » leaves the filters behind", async () => {
    alertsFor.mockResolvedValue([late]);
    await show({ priorite: "LOW", regle: "B3_DUE", pour: "moi" });
    expect(screen.getByRole("link", { name: "Voir toutes les alertes" })).toHaveAttribute(
      "href",
      "/alertes?pour=tous",
    );
  });

  it("alerts hidden by the filters are not « nothing »", async () => {
    alertsFor.mockResolvedValue([late]);
    await show({ priorite: "LOW" });
    expect(screen.queryByText("Rien pour toi en ce moment.")).toBeNull();
    expect(screen.getByText("Aucune alerte")).toBeInTheDocument();
  });
});
