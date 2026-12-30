import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { CandidacyView, IntegrationTab } from "@/server/services/candidacies";
import { IntegrationPanel } from "../IntegrationPanel";

const { finalizeAction, replace } = vi.hoisted(() => ({
  finalizeAction: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../../../parcours/candidats/actions", () => ({ finalizeAction }));

const at = new Date("2026-12-01T10:00:00.000Z");
const candidacy: CandidacyView = {
  id: "c1",
  legacyRef: null,
  stage: "MEETING",
  source: null,
  interest: null,
  firstContactAt: null,
  meetingAt: null,
  nextAction: null,
  followUpAt: null,
  followUp: "none",
  ownerId: null,
  owner: null,
  notes: null,
  abandonReason: null,
  abandonNote: null,
  closedAt: null,
  idleDays: 1,
  events: [
    {
      id: "e2",
      at,
      author: "Sofia Lambert",
      fromStage: "FIRST_CONTACT",
      toStage: "MEETING",
      note: null,
    },
    { id: "e1", at, author: null, fromStage: null, toStage: "FIRST_CONTACT", note: null },
  ],
  transitions: [],
};
const tab: IntegrationTab = {
  current: candidacy,
  past: [{ ...candidacy, id: "c0", stage: "ABANDONED", closedAt: at, events: [] }],
  owners: [],
  sources: [],
  followUpDays: 7,
  defaultNextActions: {},
  canReengage: false,
  personStatus: "CANDIDATE",
};

it("tells each step in words, and nothing about mentorships", () => {
  const { container } = render(
    <IntegrationPanel
      personId="p1"
      firstName="Anne"
      erasure={{ announced: "NONE", keepsBirth: false }}
      href="/arrivee"
      tab={tab}
      today="2026-12-29"
      defaultFollowUpAt="2027-01-05"
    />,
  );
  expect(screen.getByText("De « Premier contact » à « Rencontre »")).toBeInTheDocument();
  expect(screen.getByText(/, par Sofia Lambert/)).toBeInTheDocument();
  expect(container).toHaveTextContent("Abandon, close le 01/12/2026");
  expect(container).not.toHaveTextContent(/[·→]|parrain/i);
});

it("finalizing: goes to « Arrivée » first, where the message stays once she is a volunteer", async () => {
  finalizeAction.mockResolvedValue({ ok: true, data: null });
  const current: CandidacyView = {
    ...candidacy,
    stage: "GAIA",
    transitions: [{ to: "DONE", kind: "finalize", allowed: true, from: "GAIA", requires: [] }],
  };
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  const panel = (shown: IntegrationTab) => (
    <IntegrationPanel
      personId="p1"
      firstName="Anne"
      erasure={{ announced: "NONE", keepsBirth: false }}
      href="/arrivee"
      tab={shown}
      today="2026-12-29"
      defaultFollowUpAt="2027-01-05"
    />
  );
  const { rerender } = render(panel({ ...tab, current }));
  await userEvent.click(screen.getByRole("button", { name: "Finaliser l'intégration" }));
  expect(replace).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Finaliser" }));
  const message = await screen.findByText(/Intégration finalisée/);
  await waitFor(() => {
    expect(message).toHaveFocus();
  });
  // The page comes back with a volunteer, whose arrival is lower: the message is brought into view.
  expect(scrollIntoView).not.toHaveBeenCalled();
  rerender(panel({ ...tab, current: null, personStatus: "ACTIVE" }));
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "center" });
  expect(scrollIntoView.mock.contexts[0]).toBe(message);
  expect(replace).toHaveBeenCalledWith("/arrivee", { scroll: false });
  // The action renders the page again: the address must be right before it runs.
  expect(replace.mock.invocationCallOrder[0]).toBeLessThan(
    finalizeAction.mock.invocationCallOrder[0] ?? 0,
  );

  // Undone: the application is open again, the message would be wrong.
  rerender(panel({ ...tab, current, personStatus: "CANDIDATE" }));
  await waitFor(() => {
    expect(screen.queryByText(/Intégration finalisée/)).not.toBeInTheDocument();
  });
});
