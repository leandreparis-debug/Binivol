import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RegisterPage from "../[id]/inscrire/page";
import EditPage from "../[id]/modifier/page";
import NewPage from "../nouvelle/page";

const { missionDetail, missionCandidates, requirePageAccess } = vi.hoisted(() => ({
  missionDetail: vi.fn(),
  missionCandidates: vi.fn(),
  requirePageAccess: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404");
  },
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/missions", () => ({ missionDetail, missionCandidates }));
vi.mock("../actions", () => ({}));

const mission = {
  id: "mission1",
  type: "POSTE",
  name: "Forum",
  date: new Date("2027-01-02T00:00:00.000Z"),
  startTime: null,
  endTime: null,
  durationMinutes: 480,
  organizer: null,
  organizerOther: null,
  place: null,
  status: "UPCOMING",
  registered: 0,
  present: 0,
  absent: 0,
  cancelReason: null,
  lines: [],
};
const anne = {
  id: "p1",
  ref: "P-00001",
  firstName: "Anne",
  lastName: "Adam",
  status: "ACTIVE",
  leftAt: null,
};
const at = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  requirePageAccess.mockResolvedValue({ userId: "u1" });
  missionDetail.mockResolvedValue(mission);
  missionCandidates.mockResolvedValue([anne]);
});

describe.each([
  ["/modifier", EditPage],
  ["/inscrire", RegisterPage],
])("%s", (_, Page) => {
  it("asks for the right", async () => {
    await Page(at("mission1"));
    expect(requirePageAccess).toHaveBeenCalledWith("mission.manage");
  });

  it("gives a 404 for an unknown or malformed id", async () => {
    await expect(Page(at("../x"))).rejects.toThrow("404");
    expect(missionDetail).not.toHaveBeenCalled();
    missionDetail.mockResolvedValue(null);
    await expect(Page(at("mission1"))).rejects.toThrow("404");
  });

  it("sends a cancelled mission back to its page", async () => {
    missionDetail.mockResolvedValue({ ...mission, status: "CANCELLED" });
    await expect(Page(at("mission1"))).rejects.toThrow("redirect /benevoles/missions/mission1");
  });
});

it("/modifier warns about the people with their own hours, once the hours change", async () => {
  const line = { startTime: null, endTime: null, minutes: null };
  missionDetail.mockResolvedValue({
    ...mission,
    startTime: "08:00",
    endTime: "16:00",
    lines: [
      line,
      { ...line, startTime: "08:00", endTime: "09:00", minutes: 60 },
      { ...line, minutes: 30 },
    ],
  });
  render(await EditPage(at("mission1")));
  expect(screen.queryByText(/leurs propres heures/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/^Fin/), { target: { value: "18:00" } });
  expect(
    screen.getByText(
      "2 personnes ont leurs propres heures. Elles ne changent pas : vérifie-les ensuite.",
    ),
  ).toBeVisible();
});

it("/nouvelle asks for the right and offers the people", async () => {
  render(await NewPage({ searchParams: Promise.resolve({}) }));
  expect(requirePageAccess).toHaveBeenCalledWith("mission.manage");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nouvelle mission");
  expect(screen.getByRole("checkbox", { name: "Anne Adam" })).not.toBeChecked();
});

describe("/nouvelle?personne=", () => {
  const bob = { ...anne, id: "p2", ref: "P-00002", firstName: "Bob", lastName: "Zola" };
  const boxes = async (personne: string | string[]) => {
    missionCandidates.mockResolvedValue([anne, bob]);
    render(await NewPage({ searchParams: Promise.resolve({ personne }) }));
    return screen.getAllByRole<HTMLInputElement>("checkbox");
  };

  it("chooses the person, first of the list", async () => {
    const [first, second] = await boxes("P-00002");
    expect(first).toHaveAccessibleName("Bob Zola");
    expect(first).toBeChecked();
    expect(second).not.toBeChecked();
  });

  it.each([["P-99999"], ["../x"], [["P-00002", "P-00001"]]])("ignores %j", async (personne) => {
    for (const box of await boxes(personne)) expect(box).not.toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

it("/inscrire says when everybody is already there", async () => {
  missionCandidates.mockResolvedValue([]);
  render(await RegisterPage(at("mission1")));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Ajouter des personnes");
  expect(screen.getByText("Tout le monde est déjà sur la liste.")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});
