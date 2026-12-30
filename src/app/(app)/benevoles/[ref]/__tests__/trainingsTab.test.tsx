import { isValidElement, type ReactElement, type ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type * as Dates from "@/lib/dates";
import Page from "../page";

const m = vi.hoisted(() => ({
  canWrite: true,
  lines: [] as object[],
  wishes: [] as object[],
  removeWishAction: vi.fn(),
  validateTrainingAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  forbidden: vi.fn(),
  notFound: vi.fn(),
  unstable_rethrow: vi.fn(),
}));
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<typeof Dates>()),
  toParisDay: () => new Date("2026-12-29T00:00:00.000Z"),
}));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: () => Promise.resolve({}) }));
vi.mock("@/server/actions/defineAction", () => ({ defineAction: () => vi.fn() }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/policy/can", () => ({
  can: () => ({ allowed: m.canWrite }),
  canSome: () => true,
}));
vi.mock("@/server/services/personProfile", () => ({
  lookupPerson: () =>
    Promise.resolve({ status: "ok", personId: "p1", facts: {}, access: "trainings" }),
  personReducedHeader: () =>
    Promise.resolve({
      person: { id: "p1", ref: "P-00001", firstName: "Anne", lastName: "Exemple", usageName: null },
      perimeters: [],
      alertDays: 60,
    }),
  personTrainings: () =>
    Promise.resolve({
      groups: [{ category: "SECOURS", lines: m.lines }],
      qualifications: [],
      counts: {},
      wishes: m.wishes,
    }),
}));
vi.mock("@/server/services/trainings", () => ({
  referenceOptions: () => Promise.resolve([]),
  appointableFunctions: vi.fn(),
}));
vi.mock("@/server/services/declaredDiplomas", () => ({
  diplomaProposals: () => Promise.resolve([]),
}));
vi.mock("@/server/services/alerts", () => ({ alertCountsFor: vi.fn() }));
vi.mock("../../../formations/actions", () => ({
  validateTrainingAction: m.validateTrainingAction,
  moveRegistrationAction: vi.fn(),
  addWishAction: vi.fn(),
  removeWishAction: m.removeWishAction,
  cancelRecordAction: vi.fn(),
  recordForPersonAction: vi.fn(),
  recordGroupAction: vi.fn(),
  setResultsAction: vi.fn(),
}));

/** The tab is an async server component: found in the page, then run by hand. */
function find(node: ReactNode, name: string): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node as ReactNode[]) {
      const found = find(child, name);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  if (typeof node.type === "function" && node.type.name === name) return node;
  return find(node.props.children, name);
}

const line = (id: string, code: string, patch: object) => ({
  id,
  ref: id,
  code,
  label: code,
  result: "REGISTERED",
  date: new Date("2026-12-12T00:00:00.000Z"),
  lastDay: new Date("2026-12-13T00:00:00.000Z"),
  pending: true,
  comesBackAfterMiss: true,
  expiresAt: null,
  deadline: null,
  place: null,
  cancelled: false,
  ...patch,
});

async function show() {
  const page = await Page({
    params: Promise.resolve({ ref: "P-00001" }),
    searchParams: Promise.resolve({ onglet: "formations" }),
  });
  const tab = find(page, "TrainingsTab") as ReactElement<object> | null;
  if (!tab) throw new Error("TrainingsTab");
  render(await (tab.type as (props: object) => Promise<ReactElement>)(tab.props));
}

beforeEach(() => {
  m.canWrite = true;
  m.validateTrainingAction.mockResolvedValue({ ok: true, data: null });
  m.lines = [
    line("r1", "PSE", {}),
    line("r2", "PSC", { result: "TO_CONFIRM", date: null, lastDay: null }),
    line("r3", "TCAU", { result: "PASSED", pending: false }),
  ];
});

it("« Valider » is on the lines without a result, and saves with the day shown", async () => {
  await show();
  expect(
    screen.getAllByRole("button", { name: /^Valider/ }).map((b) => b.getAttribute("aria-label")),
  ).toEqual(["Valider PSE, Anne Exemple", "Valider PSC, Anne Exemple"]);
  await userEvent.click(screen.getByRole("button", { name: "Valider PSE, Anne Exemple" }));
  await userEvent.click(screen.getByRole("radio", { name: "Obtenue" }));
  await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(m.validateTrainingAction).toHaveBeenCalledWith({
    id: "r1",
    outcome: "PASSED",
    date: "2026-12-13",
    seenDate: "2026-12-12",
  });
  await waitFor(() => {
    expect(document.activeElement).toHaveAttribute("data-focus-after");
  });
});

it("is not offered without the right to write", async () => {
  m.canWrite = false;
  await show();
  expect(screen.queryByRole("button", { name: /^Valider/ })).toBeNull();
});

it("a request for a training she has already can be withdrawn here", async () => {
  const wish = { status: "OPEN", comment: null };
  m.wishes = [
    { ...wish, id: "w1", code: "TCAU", label: "Tronc commun", alreadyHeld: true },
    { ...wish, id: "w2", code: "PSE", label: "Secours en équipe", alreadyHeld: false },
  ];
  m.removeWishAction.mockResolvedValue({ ok: true, data: null });
  await show();
  await userEvent.click(screen.getByRole("button", { name: /^Retirer la demande/ }));
  expect(screen.getByText("Anne Exemple a déjà cette formation.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Retirer la demande" }));
  expect(m.removeWishAction).toHaveBeenCalledWith({ id: "w1" });
});
