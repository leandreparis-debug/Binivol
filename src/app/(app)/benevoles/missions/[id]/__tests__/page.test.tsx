import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { toParisDay } from "@/lib/dates";
import { AttendanceDraftsProvider } from "../../AttendanceDrafts";
import MissionPage from "../page";

const missionDetail = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ notFound: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: vi.fn() }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/missions", () => ({ missionDetail }));
vi.mock("../../actions", () => ({}));

const day = (offset: number) => new Date(toParisDay().getTime() + offset * 86_400_000);
const show = async (mission: object) => {
  missionDetail.mockResolvedValue({
    id: "mission1",
    type: "POSTE",
    name: "Forum",
    date: day(0),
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
    ...mission,
  });
  const page = await MissionPage({ params: Promise.resolve({ id: "mission1" }) });
  render(<AttendanceDraftsProvider>{page}</AttendanceDraftsProvider>);
};

beforeEach(() => {
  vi.clearAllMocks();
});

it.each([
  [-1, "Qui était là ?"],
  [0, "Qui est là ?"],
  [1, "Qui est inscrit ?"],
])("day %i: « %s »", async (offset, title) => {
  await show({ date: day(offset) });
  expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(title);
});

it.each([
  [{ present: 0, absent: 0 }, "Passée"],
  [{ present: 0, absent: 1 }, "Présences confirmées"],
  [{ present: 2, absent: 0 }, "Présences confirmées"],
])("a past mission with %o says « %s »", async (counts, word) => {
  await show({ date: day(-1), status: "DONE", ...counts });
  expect(screen.getByText(word)).toBeVisible();
});

it("says the hours, the commitment time and for whom", async () => {
  await show({
    startTime: "19:00",
    endTime: "01:30",
    durationMinutes: 390,
    organizer: "DT78",
  });
  expect(screen.getByText(/ de 19:00 à 01:30 le lendemain$/)).toBeVisible();
  expect(screen.getByText("Temps d'engagement").nextSibling).toHaveTextContent("6 h 30");
  expect(screen.getByText("Pour").nextSibling).toHaveTextContent("DT78");
});

it("an old mission shows its length, and nothing about whose it is", async () => {
  await show({ durationMinutes: 300 });
  expect(screen.getByText("Temps d'engagement").nextSibling).toHaveTextContent("5 h");
  expect(screen.queryByText("Pour")).toBeNull();
});
