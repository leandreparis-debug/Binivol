import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MissionType } from "@/generated/prisma/enums";
import {
  tallyByMonth,
  tallyLines,
  type DoneLine,
  type PersonActivity,
  type PersonMission,
} from "@/server/services/missionActivity";
import { ActivityFigures, ActivitySummary, LastMissions } from "../ActivityFigures";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-12-29");
const RANGE = { from: day("2026-01-01"), to: day("2026-12-30") };
const done = (n: number, type: MissionType, date: string, minutes: number): DoneLine => ({
  missionId: `m${String(n)}`,
  personId: "p1",
  type,
  date: day(date),
  minutes,
  role: "VOLUNTEER",
});
const activity = (lines: DoneLine[], patch: Partial<PersonActivity> = {}): PersonActivity => {
  const last = lines.at(-1);
  return {
    range: RANGE,
    year: tallyLines(lines),
    months: tallyByMonth(lines, RANGE, TODAY),
    last: last ? { missionId: last.missionId, name: "Cross fictif", date: last.date } : null,
    missions: [],
    more: false,
    ...patch,
  };
};
const LINES = [
  done(1, "POSTE", "2026-03-02", 480),
  done(2, "POSTE", "2026-03-09", 450),
  done(3, "RESEAU", "2026-11-05", 720),
];
const mission = (patch: Partial<PersonMission>): PersonMission => ({
  missionId: "m1",
  type: "POSTE",
  name: "Cross fictif",
  date: day("2026-11-05"),
  startTime: null,
  organizer: null,
  organizerOther: null,
  place: null,
  state: "PRESENT",
  role: "VOLUNTEER",
  preciseRole: null,
  minutes: 480,
  ...patch,
});
const term = (name: string) => screen.getByText(name, { selector: "dt" }).parentElement;

describe("figures of the year", () => {
  it("the total, then the four types with number and hours, zeros included", () => {
    render(<ActivityFigures activity={activity(LINES)} since={null} />);
    expect(screen.getByRole("heading", { name: "3 missions, 27,5 heures" })).toBeInTheDocument();
    expect(screen.getByText("Sur 12 mois.")).toBeInTheDocument();
    expect(term("Postes")).toHaveTextContent("2 missions, 15,5 heures");
    expect(term("Réseaux")).toHaveTextContent("1 mission, 12 heures");
    expect(term("Urgences")).toHaveTextContent("0 mission, 0 heure");
    expect(term("Autres")).toHaveTextContent("0 mission, 0 heure");
    // Valid HTML: one group per type, right under the list.
    for (const dt of screen.getAllByRole("term"))
      expect(dt.parentElement?.parentElement?.tagName).toBe("DL");
    // The heading, 12 months, the total.
    const chart = screen.getByRole("figure");
    expect(within(chart).getAllByRole("row", { hidden: true })).toHaveLength(14);
    expect(chart).toHaveTextContent("3 missions sur la période.");
  });

  it("the singular", () => {
    render(
      <ActivityFigures activity={activity([done(1, "POSTE", "2026-03-02", 60)])} since={null} />,
    );
    expect(screen.getByRole("heading", { name: "1 mission, 1 heure" })).toBeInTheDocument();
  });

  it("says since when missions are noted, when that is within these 12 months", () => {
    const { rerender } = render(
      <ActivityFigures activity={activity(LINES)} since={day("2026-10-14")} />,
    );
    expect(screen.getByText("Missions notées depuis le 14/10/2026.")).toBeInTheDocument();
    rerender(<ActivityFigures activity={activity(LINES)} since={day("2025-10-14")} />);
    expect(screen.queryByText(/Missions notées/)).toBeNull();
  });

  it("nobody's mission: one sentence, no chart", () => {
    render(<ActivityFigures activity={activity([])} since={null} />);
    expect(screen.getByText("Aucune mission pour l'instant.")).toBeInTheDocument();
    expect(screen.queryByRole("figure")).toBeNull();
  });

  it("nothing for a year: the last one is still told", () => {
    const last = { missionId: "m9", name: "Ancien poste", date: day("2025-02-03") };
    render(<ActivityFigures activity={activity([], { last })} since={null} />);
    expect(screen.getByRole("heading", { name: "0 mission, 0 heure" })).toBeInTheDocument();
    expect(screen.getByText(/Dernière mission le 3 février 2025/)).toBeInTheDocument();
    expect(screen.queryByRole("figure")).toBeNull();
  });

  it("in « Aperçu »: two figures, the last mission and the way to the detail", () => {
    render(
      <ActivitySummary activity={activity(LINES)} href="/benevoles/P-00001?onglet=activite" />,
    );
    const card = screen.getByRole("region", { name: "Activité" });
    expect(card).toHaveTextContent("3missions");
    expect(card).toHaveTextContent("27,5heures");
    expect(card).toHaveTextContent("Sur 12 mois. Dernière mission le 5 novembre 2026.");
    expect(within(card).getByRole("link", { name: "Détail de l'activité" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001?onglet=activite",
    );
  });
});

describe("« Dernières missions »", () => {
  const show = (missions: PersonMission[], more = false, all = false) => {
    render(
      <LastMissions
        missions={missions}
        more={more}
        all={all}
        moreHref="/plus"
        today={day("2026-11-06")}
      />,
    );
  };

  it("the name leads to the mission, with its day, her hours and her role", () => {
    show([mission({ role: "TRAINEE", minutes: 90 })]);
    expect(screen.getByRole("link", { name: "Cross fictif" })).toHaveAttribute(
      "href",
      "/benevoles/missions/m1",
    );
    const item = screen.getByRole("listitem");
    expect(item).toHaveTextContent("5 novembre 2026, 1 h 30");
    expect(item).toHaveTextContent("Rôle : stagiaire");
    expect(item).not.toHaveTextContent("Présent");
  });

  it("says her precise role as it is written", () => {
    show([mission({ preciseRole: "PSE en réseau" })]);
    expect(screen.getByRole("listitem")).toHaveTextContent("Rôle : PSE en réseau");
  });

  it("says for whom the mission was, and nothing for an old one", () => {
    show([
      mission({ missionId: "a", organizer: "AUTRE", organizerOther: "UL fictive" }),
      mission({ missionId: "b" }),
    ]);
    const [other, old] = screen.getAllByRole("listitem");
    expect(other).toHaveTextContent("Pour : UL fictive");
    expect(old).not.toHaveTextContent("Pour");
  });

  it("registered and absent, in words; no hours for an absence", () => {
    show([
      mission({ missionId: "a", state: "REGISTERED", date: day("2026-11-07") }),
      mission({ missionId: "b", state: "ABSENT" }),
    ]);
    const [registered, absent] = screen.getAllByRole("listitem");
    expect(registered).toHaveTextContent("Inscrit");
    expect(absent).toHaveTextContent("Absent");
    expect(absent).not.toHaveTextContent("8 h");
  });

  it("still « Inscrit » once the day has come: her presence is to confirm", () => {
    show([
      mission({ missionId: "a", state: "REGISTERED", date: day("2026-11-06") }),
      mission({ missionId: "b", state: "REGISTERED", date: day("2026-11-05") }),
    ]);
    for (const item of screen.getAllByRole("listitem")) {
      expect(item).toHaveTextContent("Présence à confirmer");
      expect(item).not.toHaveTextContent("Inscrit");
    }
  });

  it("« Voir plus » while there are older ones, then says where it stops", () => {
    show([mission({})], true);
    expect(screen.getByRole("link", { name: "Voir plus de missions" })).toHaveAttribute(
      "href",
      "/plus",
    );
    show([mission({})], true, true);
    expect(screen.getByText("Les missions plus anciennes ne sont pas affichées.")).toBeVisible();
    expect(screen.getAllByRole("link", { name: "Voir plus de missions" })).toHaveLength(1);
  });

  it("no mission, no card", () => {
    show([]);
    expect(screen.queryByRole("region")).toBeNull();
  });
});
