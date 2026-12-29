import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ArchivedBanner } from "../ArchivedBanner";

it("says that the page is archived, and since when", () => {
  render(<ArchivedBanner since={new Date("2026-11-04T10:00:00Z")} />);
  expect(screen.getByTestId("archived-banner")).toHaveTextContent(
    "Fiche archivée le 04/11/2026. Pour la voir dans l'annuaire, choisis « Archivé » dans « Filtres ».",
  );
  expect(screen.getByRole("link", { name: "Voir les personnes archivées" })).toHaveAttribute(
    "href",
    "/benevoles?archives=1",
  );
});
