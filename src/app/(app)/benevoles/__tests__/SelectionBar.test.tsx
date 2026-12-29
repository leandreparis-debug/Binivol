import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { parseDirectoryQuery } from "@/lib/directoryFilters";
import { SelectionBar } from "../SelectionBar";

const people = [
  { ref: "P-00001", email: "anne@exemple.test" },
  { ref: "P-00002", email: null },
  { ref: "P-00003", email: "paul@exemple.test" },
];

it("copies the e-mails and exports the people chosen, with the filters of the list", async () => {
  const user = userEvent.setup();
  const onCancel = vi.fn();
  render(
    <SelectionBar
      people={people}
      query={parseDirectoryQuery({ avec: "PSE", sans: "ECG" })}
      onCancel={onCancel}
    />,
  );
  expect(screen.getByText("3 personnes choisies, 1 sans e-mail")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Copier les e-mails" }));
  expect(await screen.findByText("2 e-mails copiés.")).toBeInTheDocument();
  expect(await navigator.clipboard.readText()).toBe("anne@exemple.test;paul@exemple.test");
  expect(screen.getByRole("link", { name: "Exporter" })).toHaveAttribute(
    "href",
    "/api/exports/annuaire?avec=PSE&sans=ECG&personnes=P-00001,P-00002,P-00003",
  );
  await user.click(screen.getByRole("button", { name: "Annuler" }));
  expect(onCancel).toHaveBeenCalledOnce();
});
