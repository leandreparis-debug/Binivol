import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DlusDashboard } from "../DlusDashboard";

/** Synthetic figures: only the first card matters, the highlighted one. */
const data: React.ComponentProps<typeof DlusDashboard>["data"] = {
  indicators: [
    {
      key: "secouristes",
      label: "Secouristes",
      value: 40,
      href: "/benevoles",
      variation: 2,
      since: "29/12/2025",
      expiring: 1,
      detail: null,
    },
  ],
  enrolments: [],
  arrivals: {
    period: "12mois",
    months: [],
    arrivalsSinceJanuary: 0,
    arrivalsLast12Months: 0,
    medianDays: null,
    conversionRate: null,
    funnel: [],
    byActivity: [],
    cohorts: [],
  },
};

describe("DlusDashboard", () => {
  it("writes the expiry notice of the highlighted card in black, never white", () => {
    render(<DlusDashboard data={data} />);
    const card = screen.getByTestId("indicator-secouristes").firstElementChild;
    expect(card).toHaveAttribute("data-variant", "highlight");
    expect(screen.getByText("1 expire sous 60 jours").parentElement).toHaveClass("text-ink");
    expect(card?.querySelector('[class*="text-white"]')).toBeNull();
  });
});
