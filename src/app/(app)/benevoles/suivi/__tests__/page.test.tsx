import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OldPage from "../../../candidats/suivi/page";
import FollowUpPage from "../page";

const { followUpBoard, peopleToCallBack, b3ToCheck, requirePageAccess } = vi.hoisted(() => ({
  followUpBoard: vi.fn(),
  peopleToCallBack: vi.fn(),
  b3ToCheck: vi.fn(),
  requirePageAccess: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock(import("@/lib/dates"), async (load) => ({
  ...(await load()),
  toParisDay: () => new Date("2026-11-06T00:00:00.000Z"),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/policy/can", () => ({ canSome: () => true }));
vi.mock("@/server/sensitive", () => ({ b3ToCheck }));
vi.mock("@/server/services/followUps", () => ({ followUpBoard }));
vi.mock("@/server/services/callBacks", () => ({ peopleToCallBack }));
vi.mock("../../[ref]/followUpActions", () => ({}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const point = (id: string, lastName: string, date: string, more = {}) => ({
  id,
  personId: `p-${id}`,
  ref: `P-${id}`,
  firstName: "Anne",
  lastName,
  usageName: null,
  kind: "ANNUAL",
  scheduledAt: day(date),
  bucket: date < "2026-11-06" ? "overdue" : "week",
  phone: null,
  email: null,
  ownerId: "u2",
  owner: "Sofia Lambert",
  otherOpenAt: null,
  ...more,
});
const show = async (params: Record<string, string> = {}) => {
  render(await FollowUpPage({ searchParams: Promise.resolve(params) }));
};
const card = (name: RegExp) => screen.getByRole("link", { name });
const region = (name: string) => screen.queryByRole("region", { name });

beforeEach(() => {
  vi.clearAllMocks();
  requirePageAccess.mockResolvedValue({ userId: "u1" });
  followUpBoard.mockResolvedValue([
    point("1", "Tardive", "2026-10-28"),
    point("2", "Prévue", "2026-11-10", { ownerId: "u1", owner: "Moi Même", usageName: "Dusage" }),
    point("3", "Jour", "2026-11-06"),
  ]);
  peopleToCallBack.mockResolvedValue({
    months: 3,
    countingSince: day("2026-01-04"),
    startsOn: day("2026-04-04"),
    people: [
      {
        id: "p9",
        ref: "P-9",
        name: "Noé Garnier",
        phone: null,
        email: null,
        status: "ACTIVE",
        pauseUntil: null,
        lastMission: null,
        lastFollowUp: null,
        openPoint: null,
      },
    ],
  });
  b3ToCheck.mockResolvedValue([
    { personId: "b1", ref: "P-B1", firstName: "Lina", lastName: "Morel", lastCheckedAt: null },
    {
      personId: "b2",
      ref: "P-B2",
      firstName: "Karim",
      lastName: "Benali",
      lastCheckedAt: day("2025-03-02"),
    },
  ]);
});

describe("/benevoles/suivi", () => {
  it("three cards count and filter; both lists by default", async () => {
    await show();
    expect(requirePageAccess).toHaveBeenCalledWith("followUp.manage");
    expect(card(/^En retard/)).toHaveTextContent("1point à faire");
    expect(card(/^En retard/)).toHaveAttribute("href", "/benevoles/suivi?voir=retard");
    expect(card(/^Ce mois/)).toHaveTextContent("2points prévus");
    expect(card(/^À relancer/)).toHaveTextContent("1");
    expect(
      within(screen.getByRole("region", { name: "Points à faire" })).getAllByRole("listitem"),
    ).toHaveLength(3);
    expect(region("À relancer")).toHaveTextContent("Noé Garnier");
    expect(screen.getByText("Point annuel, avec toi")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Anne Dusage" })).toBeInTheDocument();
    expect(screen.queryByText(/parrain/i)).toBeNull();
  });

  it.each([
    ["retard", "Points en retard", ["Anne Tardive"], /^En retard/],
    ["mois", "Points à venir ce mois", ["Anne Dusage", "Anne Jour"], /^Ce mois/],
  ])(
    "?voir=%s shows those points only; the card chosen goes back",
    async (voir, title, names, on) => {
      await show({ voir });
      const list = within(screen.getByRole("region", { name: title }));
      for (const name of names) expect(list.getByRole("link", { name })).toBeInTheDocument();
      expect(list.getAllByRole("listitem")).toHaveLength(names.length);
      expect(region("À relancer")).toBeNull();
      expect(card(on)).toHaveAttribute("aria-current", "page");
      expect(card(on)).toHaveAttribute("href", "/benevoles/suivi");
    },
  );

  it("?voir=relancer shows the people to call back only", async () => {
    await show({ voir: "relancer" });
    expect(region("À relancer")).toBeInTheDocument();
    expect(region("Points à faire")).toBeNull();
  });

  it("?responsable=moi asks for hers and shows « Seulement avec moi », which goes away", async () => {
    await show({ responsable: "moi", voir: "retard" });
    expect(followUpBoard).toHaveBeenCalledWith(
      {},
      { userId: "u1" },
      { owner: "me" },
      expect.any(Date),
    );
    const chip = screen.getByRole("link", { name: "Seulement avec moi" });
    expect(chip).toHaveAttribute("aria-current", "page");
    expect(chip).toHaveAttribute("href", "/benevoles/suivi?voir=retard");
    // The other cards keep it.
    expect(card(/^Ce mois/)).toHaveAttribute("href", "/benevoles/suivi?voir=mois&responsable=moi");
  });

  it("everybody by default; « Seulement avec moi » is offered", async () => {
    await show({ responsable: "x" });
    expect(followUpBoard).toHaveBeenCalledWith(
      {},
      { userId: "u1" },
      { owner: "all" },
      expect.any(Date),
    );
    const chip = screen.getByRole("link", { name: "Seulement avec moi" });
    expect(chip).not.toHaveAttribute("aria-current");
    expect(chip).toHaveAttribute("href", "/benevoles/suivi?responsable=moi");
  });

  it("B3: folded at the bottom, dates only", async () => {
    await show();
    const summary = screen.getByText("B3 à vérifier cette année (2)");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    const list = screen.getByTestId("b3-to-check");
    expect(list).toHaveTextContent("Jamais vérifié");
    expect(list).toHaveTextContent("Dernière vérification le 02/03/2025");
    expect(within(list).getByRole("link", { name: "Lina Morel", hidden: true })).toHaveAttribute(
      "href",
      "/benevoles/P-B1?onglet=activite#suivi",
    );
  });
});

describe("/candidats/suivi, the old address", () => {
  const old = (params: Record<string, string>) =>
    OldPage({ searchParams: Promise.resolve(params) });

  it("checks the access first", async () => {
    requirePageAccess.mockRejectedValue(new Error("no access"));
    await expect(old({})).rejects.toThrow("no access");
    expect(requirePageAccess).toHaveBeenCalledWith("followUp.manage");
  });

  it("leads to the new page, « avec moi » kept", async () => {
    await expect(old({})).rejects.toThrow(/^redirect \/benevoles\/suivi$/);
    await expect(old({ responsable: "moi" })).rejects.toThrow(
      /^redirect \/benevoles\/suivi\?responsable=moi$/,
    );
  });
});
