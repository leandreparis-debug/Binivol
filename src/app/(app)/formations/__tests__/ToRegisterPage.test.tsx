import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ToRegisterPage from "../(inscriptions)/a-inscrire/page";

const data = vi.hoisted(() => ({ needs: vi.fn(), dates: vi.fn() }));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: vi.fn(() => Promise.resolve({})) }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/trainingNeeds", () => ({ loadTrainingNeeds: data.needs }));
vi.mock("@/server/services/trainingDates", () => ({ trainingDates: data.dates }));
vi.mock("../(inscriptions)/FormationsHeader", () => ({ FormationsHeader: () => null }));
vi.mock("../actions", () => ({ recordGroupAction: vi.fn(), removeWishAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ refresh: vi.fn() }),
}));

const date = (referenceId: string, day: string, place: string | null) => ({
  sessionId: `s-${referenceId}-${day}`,
  referenceId,
  startDate: new Date(`${day}T00:00:00.000Z`),
  place,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-20T12:00:00.000Z"));
  data.dates.mockResolvedValue({
    toEnter: [],
    upcoming: [
      date("r1", "2027-01-12", "Local"),
      date("r1", "2027-03-02", null),
      date("r2", "2027-02-01", null),
    ],
    past: [],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("/formations/a-inscrire", () => {
  it("says when nobody waits", async () => {
    data.needs.mockResolvedValue([]);
    render(await ToRegisterPage());
    expect(screen.getByText("Personne n'attend de formation.")).toBeInTheDocument();
  });

  it("shows a card per training with its own dates to come", async () => {
    data.needs.mockResolvedValue([
      {
        referenceId: "r1",
        code: "PSE1",
        label: "Premiers secours en équipe",
        people: [
          {
            personId: "p1",
            referenceId: "r1",
            ref: "B-001",
            name: "Alice Fictive",
            wishId: null,
            reasons: [{ kind: "NO_DATE" }],
          },
        ],
      },
    ]);
    render(await ToRegisterPage());
    expect(
      screen.getByRole("heading", { level: 2, name: "PSE1 — Premiers secours en équipe" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1 personne")).toBeInTheDocument();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "12/01/2027, Local",
      "02/03/2027",
      "Autre date",
    ]);
    // The course of 12/01 has started: not the one proposed.
    expect(screen.getByLabelText<HTMLSelectElement>("Date").selectedOptions[0]?.textContent).toBe(
      "02/03/2027",
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
