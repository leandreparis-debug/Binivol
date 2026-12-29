import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { useAttendanceDrafts } from "../benevoles/missions/AttendanceDrafts";
import AppLayout from "../layout";

const actor = vi.hoisted(() => ({ userId: "u1", name: "Alex Démo", profiles: new Set() }));
vi.mock("@/server/auth/actor", () => ({ requireActor: () => Promise.resolve({ ...actor }) }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ MAIL_DRIVER: "log" }) }));
vi.mock("@/server/services/candidacies", () => ({ overdueCandidacies: () => 0 }));
vi.mock("@/server/services/notifications", () => ({ countUnreadNotifications: () => 0 }));
vi.mock("@/server/services/todos", () => ({ countUrgentTodos: () => 0 }));
vi.mock("@/server/services/alerts", () => ({ canSeeAlerts: () => true }));
vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => children,
}));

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

it("another account never inherits the choices kept in memory", async () => {
  const layout = () => AppLayout({ children: <Probe key={Math.random()} /> });
  const view = render(await layout());
  await userEvent.click(screen.getByRole("button"));
  view.rerender(await layout());
  expect(screen.getByRole("button")).toHaveTextContent("1");
  // Signed in as somebody else in a second tab.
  actor.userId = "u2";
  view.rerender(await layout());
  expect(screen.getByRole("button")).toHaveTextContent("0");
});
