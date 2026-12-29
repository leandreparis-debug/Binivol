import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DlusDashboard } from "../DlusDashboard";

/** Synthetic figures: only the first card matters, the highlighted one. */
const none = { value: 0, href: "/chiffres/liste" };
const data: React.ComponentProps<typeof DlusDashboard>["data"] = {
  alertDays: 60,
  statuses: [],
  indicators: [
    {
      key: "secouristes",
      label: "Secouristes",
      value: 40,
      href: "/benevoles",
      past: { value: 38, href: "/chiffres/liste", variation: 2, since: "29/12/2025" },
      expiring: { value: 1, href: "/chiffres/liste" },
      detail: null,
    },
  ],
  evolution: { key: "effectif", label: "Effectif", choices: [], months: [] },
  flows: {
    period: "12mois",
    months: [],
    arrivals: none,
    departures: none,
    balance: 0,
    reasons: [],
    byActivity: [],
  },
  integration: {
    medianDays: null,
    successRate: null,
    done: none,
    closed: none,
    funnel: [],
    overdue: none,
    toCountersign: none,
  },
  retention: { cohorts: [], total: { entered: none, retained: none, rate: null } },
  seniority: [],
  appointments: [],
  withoutEntryDate: none,
};

describe("DlusDashboard", () => {
  it("writes the expiry notice of the highlighted card in black, never white", () => {
    render(<DlusDashboard data={data} enrolments={[]} />);
    const card = screen.getByTestId("indicator-secouristes").firstElementChild;
    expect(card).toHaveAttribute("data-variant", "highlight");
    expect(screen.getByText("1 expire sous 60 jours").parentElement).toHaveClass("text-ink");
    expect(card?.querySelector('[class*="text-white"]')).toBeNull();
  });
});
