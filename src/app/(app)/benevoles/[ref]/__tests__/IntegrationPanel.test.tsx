import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { CandidacyView, IntegrationTab } from "@/server/services/candidacies";
import { IntegrationPanel } from "../IntegrationPanel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../../../candidats/actions", () => ({}));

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
    <IntegrationPanel personId="p1" tab={tab} today="2026-12-29" defaultFollowUpAt="2027-01-05" />,
  );
  expect(screen.getByText("De « Premier contact » à « Rencontre »")).toBeInTheDocument();
  expect(screen.getByText(/, par Sofia Lambert/)).toBeInTheDocument();
  expect(container).toHaveTextContent("Abandon, close le 01/12/2026");
  expect(container).not.toHaveTextContent(/[·→]|parrain/i);
});
