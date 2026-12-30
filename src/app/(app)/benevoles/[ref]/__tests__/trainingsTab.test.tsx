import { isValidElement, type ReactElement, type ReactNode } from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type * as Dates from "@/lib/dates";
import Page from "../page";

const m = vi.hoisted(() => ({
  canWrite: true,
  lines: [] as object[],
  wishes: [] as object[],
  qualifications: [] as object[],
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
      qualifications: m.qualifications,
      counts: { ok: 0, soon: 0, expired: 0, none: 0 },
      wishes: m.wishes,
    }),
}));
vi.mock("@/server/services/trainings", () => ({
  referenceOptions: () =>
    Promise.resolve([
      { id: "ref-CRB", code: "CRB", label: "Croix-Rouge Bienvenue" },
      { id: "ref-PSE", code: "PSE", label: "Premiers secours en équipe" },
    ]),
  appointableFunctions: vi.fn(),
}));
vi.mock("@/server/services/declaredDiplomas", () => ({
  diplomaProposals: () => Promise.resolve([]),
}));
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
  m.wishes = [];
  m.qualifications = [];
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

it("a request can be added from its card, empty or not, and gives the focus back", async () => {
  const user = userEvent.setup();
  const wish = { id: "w1", status: "OPEN", comment: null, code: "PSE", label: "Secours" };
  for (const wishes of [[], [wish]]) {
    m.wishes = wishes;
    await show();
    const card = within(screen.getByRole("region", { name: "Demandes de formation" }));
    if (wishes.length === 0) expect(card.getByText("Aucune demande.")).toBeInTheDocument();
    const button = card.getByRole("button", { name: "Ajouter une demande" });
    expect(screen.getAllByRole("button", { name: "Ajouter une demande" })).toEqual([button]);
    await user.click(button);
    expect(
      screen.getByRole("dialog", { name: "Ajouter une demande de formation" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(button).toHaveFocus();
    });
    cleanup();
  }
});

it("a training is added from « Formations valides »; nothing to add without the right", async () => {
  await show();
  const valid = within(screen.getByRole("region", { name: "Formations valides" }));
  expect(valid.getByText("Aucune formation valide.")).toBeInTheDocument();
  expect(valid.getByRole("button", { name: "Ajouter une formation" })).toBeInTheDocument();
  cleanup();
  m.canWrite = false;
  await show();
  expect(screen.queryByRole("button", { name: /^Ajouter/ })).toBeNull();
});

const held = (code: string, patch: object) => ({
  referenceId: `ref-${code}`,
  code,
  label: `Formation ${code}`,
  obtainedAt: new Date("2026-05-12T00:00:00.000Z"),
  expiresAt: new Date("2027-12-31T00:00:00.000Z"),
  deadline: "ok",
  via: null,
  withoutBase: false,
  due: false,
  ...patch,
});

it("says why an FCPSE is valid: by the FCFPSE, with its day", async () => {
  m.qualifications = [held("FCPSE", { via: "FCFPSE" }), held("FCFPSE", {})];
  await show();
  const line = (code: string) => screen.getByText(code).closest("li");
  expect(line("FCPSE")).toHaveTextContent("Par la FCFPSE du 12/05/2026");
  expect(line("FCPSE")).toHaveTextContent("31/12/2027");
  expect(line("FCFPSE")).toHaveTextContent("Obtenue en mai 2026");
});

it("an FCPSE without a PSE has no deadline: « PSE à vérifier » adds the PSE", async () => {
  const user = userEvent.setup();
  m.qualifications = [held("FCPSE", { expiresAt: null, deadline: "none", withoutBase: true })];
  await show();
  const line = within(screen.getByText("FCPSE").closest("li") as HTMLElement);
  expect(line.getByText("Faite en mai 2026")).toBeInTheDocument();
  expect(line.queryByText(/échéance/i)).toBeNull();
  await user.click(line.getByRole("button", { name: "PSE à vérifier" }));
  const dialog = within(screen.getByRole("dialog", { name: "Ajouter une formation" }));
  expect(dialog.getByRole("combobox", { name: /Formation/ })).toHaveValue("ref-PSE");
  // The day of an old PSE is not today.
  expect(dialog.getByLabelText(/Date/)).toHaveValue("");
  cleanup();
  m.canWrite = false;
  await show();
  expect(screen.getByText("PSE à vérifier").closest("button")).toBeNull();
});

it("an FCCI to do is not a valid training", async () => {
  m.qualifications = [
    held("F_CI", { expiresAt: null }),
    held("FCCI", { obtainedAt: null, expiresAt: null, deadline: "none", due: true }),
  ];
  await show();
  const valid = within(screen.getByRole("region", { name: "Formations valides" }));
  expect(valid.getAllByRole("listitem")).toHaveLength(1);
  expect(valid.queryByText("FCCI")).toBeNull();
});

it("a PSE2 is one line: the PSE and the PSE1 it is worth are not repeated", async () => {
  m.qualifications = [
    held("PSE2", { expiresAt: null }),
    held("PSE", { expiresAt: null, via: "PSE2" }),
    held("PSE1", { expiresAt: null, via: "PSE2" }),
  ];
  await show();
  const valid = within(screen.getByRole("region", { name: "Formations valides" }));
  expect(valid.getAllByRole("listitem")).toHaveLength(1);
  expect(valid.getByText("PSE2")).toBeInTheDocument();
});
