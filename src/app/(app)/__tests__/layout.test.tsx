import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAttendanceDrafts } from "../benevoles/missions/AttendanceDrafts";
import AppLayout from "../layout";
import { todayForRequest } from "../(aujourdhui)/today";
import type { AppShellProps } from "@/components/layout/AppShell";
import { MainNav } from "@/components/layout/MainNav";
import { TodayBadge, TodayBadgeProvider } from "@/components/layout/TodayBadge";

const m = vi.hoisted(() => ({
  todayLines: vi.fn(),
  /** What React keeps for one request. */
  request: new Map<unknown, unknown>(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  cache: (read: () => unknown) => () => {
    if (!m.request.has(read)) m.request.set(read, read());
    return m.request.get(read);
  },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  redirect: vi.fn(),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/server/services/today", () => ({ todayLines: m.todayLines }));
const actor = vi.hoisted(() => ({ userId: "u1", name: "Alex Démo", profiles: new Set() }));
vi.mock("@/server/auth/actor", () => ({ requireActor: () => Promise.resolve({ ...actor }) }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ MAIL_DRIVER: "log" }) }));
vi.mock("@/server/services/candidacies", () => ({ overdueCandidacies: () => 0 }));
vi.mock("@/server/services/notifications", () => ({ countUnreadNotifications: () => 0 }));
vi.mock("@/server/services/alerts", () => ({ canSeeAlerts: () => true }));
vi.mock("@/components/layout/AppShell", () => ({
  // The menu and the page, as the real one has them: a menu in a test is enough.
  AppShell: ({ today, sections, badges, children }: AppShellProps) => (
    <TodayBadgeProvider layout={today}>
      <MainNav sections={sections} {...(badges && { badges })} />
      {children}
    </TodayBadgeProvider>
  ),
}));

const late = (overdue: number) => ({
  lines: [],
  counts: { overdue, today: 2, week: 1 },
  context: {},
});
beforeEach(() => {
  m.request.clear();
  m.todayLines.mockReset().mockResolvedValue(late(0));
});

/** Counts the missions with choices kept, and keeps one more. */
function Probe() {
  const store = useAttendanceDrafts();
  return (
    <button
      onClick={() => {
        store.set("m1", { drafts: {}, lost: [] });
      }}
    >
      {store.size}
    </button>
  );
}

const probe = () => screen.getByRole("button");

it("another account never inherits the choices kept in memory", async () => {
  const layout = () => AppLayout({ children: <Probe key={Math.random()} /> });
  const view = render(await layout());
  await userEvent.click(probe());
  view.rerender(await layout());
  expect(probe()).toHaveTextContent("1");
  // Signed in as somebody else in a second tab.
  actor.userId = "u2";
  view.rerender(await layout());
  expect(probe()).toHaveTextContent("0");
});

/** The page « Ma liste », for what matters here. */
async function MaListe() {
  const { counts, at } = await todayForRequest();
  return (
    <>
      <p data-testid="counter">{counts.overdue}</p>
      <TodayBadge count={counts.overdue} at={at} />
    </>
  );
}
const menu = () =>
  within(screen.getByRole("navigation", { name: "Navigation principale" })).getByRole("link", {
    name: /^Aujourd'hui/,
  });
describe("the badge of « Aujourd'hui »", () => {
  it("equals the counter « En retard », by the same computation, once per request", async () => {
    m.todayLines.mockResolvedValue(late(3));
    const [, content] = await Promise.all([AppLayout({ children: null }), MaListe()]);
    expect(m.todayLines).toHaveBeenCalledTimes(1);
    render(await AppLayout({ children: content }));
    expect(m.todayLines).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("counter")).toHaveTextContent("3");
    expect(menu()).toHaveAccessibleName(/3 choses en retard/);
  });

  it("a failure hides the badge only, and logs no detail", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue(undefined);
    m.todayLines.mockRejectedValue(new TypeError("Louise Martel, donnée fictive"));
    render(await AppLayout({ children: <p>Autre page</p> }));
    expect(screen.getByText("Autre page")).toBeInTheDocument();
    expect(menu()).toHaveAccessibleName("Aujourd'hui");
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.flat().join()).toContain("TypeError");
    expect(log.mock.calls.flat().join()).not.toContain("Louise");
    log.mockRestore();
  });
});
