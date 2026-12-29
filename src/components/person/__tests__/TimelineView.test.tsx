import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { TimelineView } from "@/app/(app)/benevoles/[ref]/TimelineView";
import { TIMELINE_TYPE_LABELS } from "@/lib/timeline";

it("TimelineView outlines the types shown, not the hidden ones", async () => {
  render(
    <TimelineView
      events={[{ id: "1", type: "entry", title: "Entrée fictive", date: new Date("2024-03-01") }]}
    />,
  );
  const filter = screen.getByRole("button", { name: TIMELINE_TYPE_LABELS.entry });
  expect(filter).toHaveAttribute("aria-pressed", "true");
  expect(filter).toHaveClass("bg-action", "inset-ring-ink", "font-bold");

  await userEvent.click(filter);
  expect(filter).toHaveAttribute("aria-pressed", "false");
  expect(filter).toHaveClass("bg-band", "font-medium");
  expect(filter).not.toHaveClass("inset-ring-ink");
  expect(screen.queryByText("Entrée fictive")).toBeNull();
});
