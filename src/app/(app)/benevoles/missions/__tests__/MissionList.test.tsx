import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MissionRow } from "@/server/services/missions";
import { MissionList, parseListQuery, type MissionListProps } from "../MissionList";

const row = (data: Partial<MissionRow> = {}): MissionRow => ({
  id: "m1",
  type: "POSTE",
  name: "Course du parc",
  date: new Date("2026-10-24T00:00:00.000Z"),
  startTime: null,
  durationMinutes: 480,
  place: "Parc",
  status: "UPCOMING",
  registered: 0,
  present: 0,
  absent: 0,
  cancelReason: null,
  ...data,
});

const show = (props: Partial<MissionListProps> = {}) =>
  render(
    <MissionList
      toConfirm={[]}
      upcoming={[]}
      past={[]}
      morePast={false}
      type={null}
      pastLimit={50}
      {...props}
    />,
  );

/** The one line of the list. */
const line = () => screen.getByRole("listitem");

describe("a line", () => {
  it("links the name and says the type, the day, the start time and the place", () => {
    show({ upcoming: [row({ startTime: "09:00", durationMinutes: 510 })] });

    expect(within(line()).getByRole("link", { name: "Course du parc" })).toHaveAttribute(
      "href",
      "/benevoles/missions/m1",
    );
    expect(within(line()).getByText("Poste, samedi 24 octobre 2026 à 09:00, Parc")).toBeVisible();
  });

  it("leaves out an empty place and an unknown start time", () => {
    show({ upcoming: [row({ place: null, durationMinutes: 90 })] });

    expect(within(line()).getByText("Poste, samedi 24 octobre 2026")).toBeVisible();
  });

  it.each([
    [{ status: "UPCOMING", registered: 0 }, "Aucun inscrit"],
    [{ status: "UPCOMING", registered: 1 }, "1 inscrit"],
    [{ status: "UPCOMING", registered: 4 }, "4 inscrits"],
    [{ status: "TO_CONFIRM", registered: 2 }, "Présences à confirmer"],
    [{ status: "DONE", present: 0, absent: 2 }, "Aucun présent"],
    [{ status: "DONE", present: 1 }, "1 présent"],
    [{ status: "DONE", present: 3, absent: 1 }, "3 présents"],
    [{ status: "CANCELLED" }, "Annulée"],
  ] as const)("says the word of %o", (data, word) => {
    show({ upcoming: [row(data)] });

    expect(within(line()).getByText(word)).toBeInTheDocument();
  });

  it("offers « Confirmer », named after the mission, when presences are to confirm", () => {
    show({ toConfirm: [row({ status: "TO_CONFIRM", registered: 2 })] });

    const button = screen.getByRole("link", { name: /^Confirmer.*Course du parc/ });
    expect(button).toHaveAttribute("href", "/benevoles/missions/m1");
    expect(button).toHaveClass("h-11");
  });

  it.each(["UPCOMING", "DONE", "CANCELLED"] as const)("has no « Confirmer » once %s", (status) => {
    show({ past: [row({ status, registered: 2 })] });

    expect(screen.queryByRole("link", { name: /Confirmer/ })).not.toBeInTheDocument();
  });
});

describe("sections", () => {
  const titles = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);

  it("shows « À confirmer » first, then « À venir » and « Passées », in the order given", () => {
    show({
      toConfirm: [row({ id: "a", status: "TO_CONFIRM", registered: 1 })],
      upcoming: [row({ id: "b", name: "Forum" }), row({ id: "c", name: "Cross" })],
      past: [row({ id: "d", status: "DONE" })],
    });

    expect(titles()).toEqual(["À confirmer", "À venir", "Passées"]);
    const upcoming = screen.getByRole("region", { name: "À venir" });
    expect(
      within(upcoming)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["Forum", "Cross"]);
  });

  it("hides « À confirmer » when empty and says when the others are", () => {
    show({ past: [row({ status: "DONE" })] });

    expect(titles()).toEqual(["À venir", "Passées"]);
    expect(screen.getByText("Aucune mission à venir.")).toBeInTheDocument();
  });

  it("says there is no past mission yet", () => {
    show({ upcoming: [row()] });

    expect(screen.getByText("Aucune mission passée.")).toBeInTheDocument();
  });

  it("invites to add the first mission", () => {
    show();

    expect(screen.getByText("Aucune mission pour l'instant.")).toBeInTheDocument();
    expect(screen.getByText("Ajoute la première.")).toBeInTheDocument();
    expect(titles()).toEqual([]);
  });

  it("says there is no mission of the chosen type", () => {
    show({ type: "URGENCE" });

    expect(screen.getByText("Aucune mission de ce type.")).toBeInTheDocument();
    expect(screen.queryByText("Ajoute la première.")).not.toBeInTheDocument();
  });
});

describe("filters and « Voir plus »", () => {
  const filters = () =>
    within(screen.getByRole("navigation", { name: "Type de mission" })).getAllByRole("link");

  it("offers the five filters as links, the chosen one marked", () => {
    show({ type: "RESEAU" });

    expect(filters().map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Tout", "/benevoles/missions"],
      ["Postes", "/benevoles/missions?type=poste"],
      ["Réseaux", "/benevoles/missions?type=reseau"],
      ["Urgences", "/benevoles/missions?type=urgence"],
      ["Autres", "/benevoles/missions?type=autre"],
    ]);
    expect(filters().filter((l) => l.getAttribute("aria-current") === "true")).toEqual([
      filters()[2],
    ]);
  });

  it.each([
    [null, 50, "/benevoles/missions?passees=100"],
    ["POSTE", 100, "/benevoles/missions?type=poste&passees=150"],
  ] as const)("asks for more past missions (%s, %i)", (type, pastLimit, href) => {
    show({ type, pastLimit, past: [row({ status: "DONE" })], morePast: true });

    expect(screen.getByRole("link", { name: "Voir plus" })).toHaveAttribute("href", href);
  });

  it("has no « Voir plus » when everything is shown", () => {
    show({ past: [row({ status: "DONE" })] });

    expect(screen.queryByRole("link", { name: "Voir plus" })).not.toBeInTheDocument();
  });
});

describe("parseListQuery", () => {
  it.each([
    [{}, { type: null, pastLimit: 50 }],
    [{ type: "poste" }, { type: "POSTE", pastLimit: 50 }],
    [
      { type: "autre", passees: "100" },
      { type: "AUTRE", pastLimit: 100 },
    ],
    [
      { type: "n'importe", passees: "abc" },
      { type: null, pastLimit: 50 },
    ],
    [
      { type: ["urgence", "poste"], passees: "3" },
      { type: "URGENCE", pastLimit: 50 },
    ],
    [{ passees: "100.5" }, { type: null, pastLimit: 50 }],
    [{ passees: "999999999" }, { type: null, pastLimit: 5000 }],
  ])("reads %o", (raw, query) => {
    expect(parseListQuery(raw)).toEqual(query);
  });
});
