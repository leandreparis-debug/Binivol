import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { ComingItem } from "@/server/services/today";
import { ComingUp } from "../ComingUp";

const today = new Date("2026-11-06T00:00:00.000Z");
const item = (over: Partial<ComingItem>): ComingItem => ({
  key: "mission:m1",
  kind: "MISSION",
  day: "2026-11-14",
  name: "Marché de Noël",
  registered: 4,
  href: "/benevoles/missions/m1",
  ...over,
});

it("says the day, the name, how many people, and leads there", () => {
  render(
    <ComingUp
      today={today}
      items={[
        item({
          key: "t",
          kind: "TRAINING",
          day: "2026-11-06",
          name: "PSC",
          registered: 1,
          href: "/formations/sessions/s1",
        }),
        item({}),
        item({ key: "mission:m2", day: "2026-11-15", name: "Poste fictif", registered: 0 }),
      ]}
    />,
  );
  const rows = within(screen.getByRole("region", { name: "À venir" })).getAllByRole("listitem");
  expect(rows.map((r) => r.textContent)).toEqual([
    "Aujourd'huiPSCFormation, 1 inscrit",
    "Samedi 14 novembreMarché de Noël4 inscrits",
    "Dimanche 15 novembrePoste fictifAucun inscrit",
  ]);
  expect(screen.getByRole("link", { name: "PSC" })).toHaveAttribute(
    "href",
    "/formations/sessions/s1",
  );
});

it("nothing in the next two weeks is said in words", () => {
  render(<ComingUp today={today} items={[]} />);
  expect(screen.getByRole("region", { name: "À venir" })).toHaveTextContent(
    "Aucune mission ni formation dans les deux semaines qui viennent.",
  );
});
