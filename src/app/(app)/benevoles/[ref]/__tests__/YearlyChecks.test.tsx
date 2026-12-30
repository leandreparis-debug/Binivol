import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { YearlyChecksCard } from "../YearlyChecks";

const { setYearlyCheckAction, setMinorSupervisorAction, refresh } = vi.hoisted(() => ({
  setMinorSupervisorAction: vi.fn(),
  setYearlyCheckAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../followUpActions", () => ({ setYearlyCheckAction }));
vi.mock("../actions", () => ({ setMinorSupervisorAction }));

const seen = { on: new Date("2026-11-06T00:00:00.000Z"), by: "Camille Essai" };
const show = (over: Partial<Parameters<typeof YearlyChecksCard>[0]["checks"]> = {}) =>
  render(
    <YearlyChecksCard
      personId="p1"
      checks={{ year: 2026, minors: true, B3: null, DRIVING: null, ...over }}
    />,
  );
const box = (name: RegExp) => screen.getByRole("checkbox", { name });

beforeEach(() => {
  vi.clearAllMocks();
  setYearlyCheckAction.mockResolvedValue({ ok: true, data: null });
  setMinorSupervisorAction.mockResolvedValue({ ok: true, data: null });
});

it("supervises minors: the boxes with the year, and neither a file nor an outcome to give", () => {
  show();
  expect(screen.getByRole("region", { name: "Vérifications de l'année" })).toBeInTheDocument();
  expect(screen.getAllByRole("checkbox").map((b) => b.closest("label")?.textContent)).toEqual([
    "Encadre des mineurs",
    "B3 vu en 2026",
    "Autorisation de conduite 2026",
  ]);
  expect(box(/^Encadre des mineurs/)).toBeChecked();
  expect(box(/^B3 vu en 2026/)).not.toBeChecked();
  expect(box(/^Autorisation de conduite 2026/)).not.toBeChecked();
  expect(screen.getByText("Binivole ne garde ni le B3, ni son résultat.")).toBeInTheDocument();
  expect(document.querySelector("input[type=file], select")).toBeNull();
});

it("does not supervise minors: no word of the B3", async () => {
  show({ minors: false });
  expect(box(/^Encadre des mineurs/)).not.toBeChecked();
  expect(document.body.textContent).not.toMatch(/B3/);
  expect(box(/^Autorisation de conduite 2026/)).toBeInTheDocument();
  await userEvent.click(box(/^Encadre des mineurs/));
  expect(setMinorSupervisorAction).toHaveBeenCalledWith({ personId: "p1", supervises: true });
});

it("ticked: when and by whom; from the workbook, only when", () => {
  show({ B3: seen, DRIVING: { ...seen, by: null } });
  expect(box(/^B3 vu en 2026/)).toBeChecked();
  expect(screen.getByText("Coché par Camille Essai le 06/11/2026")).toBeInTheDocument();
  expect(screen.getByText("Noté le 06/11/2026")).toBeInTheDocument();
});

it.each([
  ["ticks", null, /^Autorisation de conduite 2026/, "DRIVING", true],
  ["unticks", seen, /^B3 vu en 2026/, "B3", false],
] as const)("%s at once, with the year shown", async (_, B3, name, kind, checked) => {
  show({ B3 });
  await userEvent.click(box(name));
  expect(setYearlyCheckAction).toHaveBeenCalledWith({ personId: "p1", kind, year: 2026, checked });
  await waitFor(() => {
    expect(refresh).toHaveBeenCalled();
  });
  expect(box(name)).toHaveFocus();
});

it("a refusal is said, and the box goes back to what is saved", async () => {
  setYearlyCheckAction.mockResolvedValue({
    ok: false,
    error: "L'année a changé. Recharge la page.",
  });
  show();
  await userEvent.click(box(/^B3 vu/));
  expect(await screen.findByRole("alert")).toHaveTextContent("L'année a changé. Recharge la page.");
  expect(box(/^B3 vu/)).not.toBeChecked();
});
