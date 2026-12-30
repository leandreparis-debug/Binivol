import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Profile } from "@/generated/prisma/enums";
import MyAccountPage from "../page";

const { requireActor } = vi.hoisted(() => ({ requireActor: vi.fn() }));
vi.mock("@/server/auth/actor", () => ({ requireActor }));

const open = async (...profiles: Profile[]) => {
  requireActor.mockResolvedValue({
    userId: "u1",
    name: "Alex Démo",
    email: "alex@exemple.org",
    profiles: new Set(profiles),
  });
  render(await MyAccountPage());
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/moi", () => {
  it("lists the functions, and says that everyone has the same rights", async () => {
    await open("LASER", "FORMAT_GP");
    const items = within(screen.getByRole("list", { name: "Tes fonctions" })).getAllByRole(
      "listitem",
    );
    expect(items.map((li) => li.textContent)).toEqual([
      "LASERUrgence",
      "FORMAT GPFormation grand public",
    ]);
    expect(
      screen.getByText("Comme chaque responsable, tu peux tout voir et tout modifier."),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/profil/i);
  });

  it("without any function, says so", async () => {
    await open();
    expect(screen.queryByRole("list", { name: "Tes fonctions" })).toBeNull();
    expect(screen.getByText("Aucune fonction pour l'instant.")).toBeInTheDocument();
  });
});
