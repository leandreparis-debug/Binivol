import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import ParcoursLayout from "../layout";

const pathname = vi.hoisted(() => ({ current: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () => Promise.resolve({ userId: "u1", profiles: new Set() }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/parcours", () => ({
  openCandidacyCount: () => Promise.resolve(5),
  openTraineeCount: () => Promise.resolve(6),
}));

const show = async () => render(await ParcoursLayout({ children: <p>La page</p> }));

beforeEach(() => {
  pathname.current = "/parcours/candidats";
});

it("switches between the candidates and the trainees, each with their number", async () => {
  await show();
  expect(screen.getByRole("navigation", { name: "Dans cette rubrique" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Candidats 5" })).toHaveAttribute(
    "href",
    "/parcours/candidats",
  );
  expect(screen.getByRole("link", { name: "Stagiaires 6" })).toHaveAttribute(
    "href",
    "/parcours/stagiaires",
  );
  expect(screen.getByText("La page")).toBeInTheDocument();
});

it.each([
  ["/parcours/candidats", "Candidats 5"],
  ["/parcours/stagiaires", "Stagiaires 6"],
  ["/parcours/stagiaires/P-00001", "Stagiaires 6"],
])("on %s, « %s » is current", async (path, label) => {
  pathname.current = path;
  await show();
  const current = screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page");
  expect(current.map((link) => link.textContent)).toEqual([label]);
});
