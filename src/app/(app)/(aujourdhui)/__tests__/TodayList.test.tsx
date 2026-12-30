import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { LineGroup, TodayLine } from "@/server/today";
import { TodayCards } from "../TodayCards";
import { TodayList } from "../TodayList";
import { arrival, countsOf, link, pause, point, TODAY, todo } from "./lines";

const { params } = vi.hoisted(() => ({ params: { current: "" } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(params.current),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../actions", () => ({}));
vi.mock("../arrivalActions", () => ({}));
vi.mock("../../benevoles/[ref]/followUpActions", () => ({}));
vi.mock("../../benevoles/[ref]/actions", () => ({}));
vi.mock("../../formations/actions", () => ({}));
vi.mock("../../parcours/stagiaires/actions", () => ({}));

interface Options {
  view?: LineGroup | "corrections" | null;
  all?: boolean;
  withoutFunction?: boolean;
  corrections?: number | null;
}
const show = (
  lines: TodayLine[],
  { view = null, all = false, withoutFunction = false, corrections = 16 }: Options = {},
) => {
  render(
    <>
      <TodayCards counts={countsOf(lines)} corrections={corrections} view={view} today={TODAY} />
      {view !== "corrections" && (
        <TodayList {...{ lines, view, all, withoutFunction }} today={TODAY} />
      )}
    </>,
  );
};
const card = (name: RegExp) =>
  within(screen.getByRole("navigation", { name: "Choisir quoi afficher" })).getByRole("link", {
    name,
  });
const highlighted = () =>
  [...document.querySelectorAll("[data-variant=highlight]")].map(
    (e) => e.querySelector("p")?.textContent,
  );
const group = (name: string) => screen.getByRole("region", { name });
const rows = (name: string) => within(group(name)).queryAllByRole("listitem");
const many = (n: number, of: LineGroup) =>
  Array.from({ length: n }, (_, i) =>
    todo(`${of}${String(i)}`, `Tâche ${of} ${String(i + 1)}`, of),
  );

const mixed = [
  point(),
  arrival(),
  pause(),
  link("m1", "Réseau, garde de jour"),
  todo("t1", "Commander les gants", "week"),
  todo("t2", "Ranger le local", "week"),
];

it("cards and rows give the same totals, in the order of the days", () => {
  show(mixed);
  expect(card(/^En retard/)).toHaveTextContent("3");
  expect(card(/^Aujourd'hui/)).toHaveTextContent(/1.*vendredi 6/);
  expect(card(/^Semaine/)).toHaveTextContent(/2.*d'ici dimanche/);
  expect(card(/^À corriger/)).toHaveTextContent("16");
  expect(
    [rows("En retard"), rows("Aujourd'hui"), rows("Cette semaine")].map((r) => r.length),
  ).toEqual([3, 1, 2]);
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
    "En retard",
    "Aujourd'hui",
    "Cette semaine",
  ]);
});

it("a card filters, again shows all; one highlighted card: the chosen one, otherwise En retard", () => {
  show(mixed);
  expect(highlighted()).toEqual(["En retard"]);
  expect(card(/^En retard/)).toHaveAttribute("href", "/?voir=retard");
  expect(card(/^Aujourd'hui/)).toHaveAttribute("href", "/?voir=aujourdhui");
  expect(card(/^Semaine/)).toHaveAttribute("href", "/?voir=semaine");
  expect(card(/^À corriger/)).toHaveAttribute("href", "/?voir=corriger");
  expect(document.querySelector("[aria-current]")).toBeNull();
});

it("filtered: this group alone, the counters unchanged, the way back on the card itself", () => {
  show(mixed, { view: "week" });
  expect(rows("Cette semaine")).toHaveLength(2);
  expect(screen.queryByRole("region", { name: "En retard" })).toBeNull();
  expect(card(/^En retard/)).toHaveTextContent("3");
  expect(highlighted()).toEqual(["Semaine"]);
  const chosen = card(/^Semaine/);
  expect(chosen).toHaveAttribute("aria-current", "true");
  expect(chosen).toHaveAttribute("href", "/");
  expect(chosen).toHaveTextContent("Tout revoir");
});

it("a filtered group without a line says so", () => {
  show(mixed.slice(3), { view: "overdue" });
  expect(screen.getByText("Rien ici.")).toBeInTheDocument();
  expect(screen.queryByText("Rien ne t'attend aujourd'hui")).toBeNull();
});

it("one button per row, named with its line", () => {
  show(mixed);
  for (const [i, name] of [
    "Noter : Louise Martel, Point annuel, avec toi",
    "Appeler : Ascelin Roche, Rappeler pour la rencontre",
    "Changer le statut : Lina Morel, Retour de pause prévu mardi 3 novembre",
    "Confirmer : Réseau, garde de jour, 3 présences à confirmer",
    "Terminer : Commander les gants",
    "Terminer : Ranger le local",
  ].entries()) {
    const row = within(screen.getAllByTestId("today-line")[i] ?? document.body);
    const title = row.getByTestId("line-title");
    const controls = [...row.queryAllByRole("button"), ...row.getAllByRole("link")];
    expect(controls.filter((c) => c !== title).map((c) => c.getAttribute("aria-label"))).toEqual([
      name,
    ]);
  }
});

it("a word beside each colour: how late, or which day", () => {
  show(mixed);
  expect(rows("En retard")[0]).toHaveTextContent("Point annuel, avec toi");
  expect(rows("En retard")[0]).toHaveTextContent("3 jours de retard");
  expect(rows("Aujourd'hui")[0]).not.toHaveTextContent("retard");
  // On a line of its own, even when there is no reason between.
  expect(screen.getAllByText("Samedi 7 novembre")[0]?.tagName).toBe("P");
  expect(screen.getAllByText("3 jours de retard")[0]?.closest("p")).not.toBeNull();
  expect(rows("Cette semaine")[0]).toHaveTextContent("Samedi 7 novembre");
});

it("one day late is singular", () => {
  show([{ ...point(), day: "2026-11-05" }]);
  expect(rows("En retard")[0]).toHaveTextContent("1 jour de retard");
});

it("the title of a task opens its panel, and keeps the filter; the others lead to their page", () => {
  params.current = "voir=retard";
  show([todo("t1", "Appeler la mairie", "overdue"), point()], { view: "overdue" });
  params.current = "";
  expect(screen.getByRole("link", { name: "Appeler la mairie" })).toHaveAttribute(
    "href",
    "/?voir=retard&tache=t1",
  );
  expect(screen.getByRole("link", { name: "Louise Martel" })).toHaveAttribute("href", "/lien/p1");
});

it("50 lines of a group, then the others", () => {
  show([...many(62, "overdue"), ...many(51, "today"), ...many(50, "week")]);
  expect(rows("En retard")).toHaveLength(50);
  const others = within(group("En retard")).getByRole("link", { name: /^Voir les 12 autres/ });
  expect(others).toHaveAttribute("href", "/?tout=1");
  expect(
    within(group("Aujourd'hui")).getByRole("link", { name: /^Voir la dernière/ }),
  ).toBeVisible();
  expect(within(group("Cette semaine")).queryByRole("link", { name: /^Voir/ })).toBeNull();
  expect(card(/^En retard/)).toHaveTextContent("62");
});

it("with everything asked, every line", () => {
  show(many(62, "overdue"), { all: true, view: "overdue" });
  expect(rows("En retard")).toHaveLength(62);
  expect(screen.queryByRole("link", { name: /^Voir les/ })).toBeNull();
});

it("all done: says so, then the week", () => {
  show([todo("t1", "Commander les gants", "week")]);
  expect(screen.getByText("Rien ne t'attend aujourd'hui")).toBeInTheDocument();
  expect(rows("Cette semaine")).toHaveLength(1);
  expect(screen.queryByText(/suivi par personne/)).toBeNull();
});

it("no function: says what may still come", () => {
  show([], { withoutFunction: true });
  expect(screen.getByText("Rien ne t'attend aujourd'hui")).toBeInTheDocument();
  expect(screen.getByText("Ce qui n'est suivi par personne arrive ici.")).toBeInTheDocument();
});

it("without the right to see the alerts, no card for them", () => {
  show(mixed, { corrections: null });
  expect(screen.queryByRole("link", { name: /^À corriger/ })).toBeNull();
});
