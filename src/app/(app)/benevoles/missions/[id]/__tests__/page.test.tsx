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
    durationMinutes: 480,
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
