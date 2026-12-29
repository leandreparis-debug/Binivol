import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { UnheldFunctions } from "../UnheldFunctions";

it("one sentence per function, saying only what really reaches everybody", () => {
  render(
    <UnheldFunctions
      functions={[
        { profile: "TOPAZE", alerts: true, reminders: true },
        { profile: "FORMAT_GP", alerts: true, reminders: false },
        { profile: "DIAMANT", alerts: false, reminders: true },
      ]}
    />,
  );
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "Personne n'a la fonction TOPAZE. Ses alertes et ses rappels arrivent à tout le monde. Plus personne ne peut ouvrir Binitenue, l'application des tenues, sauf par une délégation donnée là-bas.",
    "Personne n'a la fonction FORMAT GP. Ses alertes arrivent à tout le monde.",
    "Personne n'a la fonction DIAMANT. Ses rappels arrivent à tout le monde.",
  ]);
});

it("nothing when every function is held", () => {
  const { container } = render(<UnheldFunctions functions={[]} />);
  expect(container).toBeEmptyDOMElement();
});
