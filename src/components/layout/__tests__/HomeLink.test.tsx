import { render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { HomeLink } from "../HomeLink";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

const open = (path: string) => {
  window.history.replaceState(null, "", path);
  render(<HomeLink />);
};

it.each(["/", "/page-inconnue", "/benevoles/P-00012"])("%s: leads back to Aujourd'hui", (path) => {
  open(path);
  expect(screen.getByRole("link", { name: "Retour à Aujourd'hui" })).toHaveAttribute("href", "/");
});

it.each(["/acces/inconnu", "/confidentialite"])("%s, open to all: leads to the sign-in", (path) => {
  open(path);
  expect(screen.getByRole("link", { name: "Aller à la connexion" })).toHaveAttribute(
    "href",
    "/connexion",
  );
});

it("offers nothing to a candidate, who has no account", () => {
  open("/dossier/inconnu");
  expect(screen.queryByRole("link")).toBeNull();
});
