import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { UserMenu } from "../UserMenu";

vi.mock("@/app/(app)/actions", () => ({ signOutAction: vi.fn() }));

const user = { name: "Alex Dupont", email: "alex@binivol.test" };

async function openMenu(canAdmin: boolean) {
  render(<UserMenu user={{ ...user, canAdmin }} />);
  await userEvent.click(screen.getByRole("button", { name: /Menu du compte/ }));
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

it("lists the account, Administration, help and sign-out", async () => {
  const items = await openMenu(true);
  expect(items).toEqual([
    "Mon compte",
    "AdministrationComptes, réglages, imports, journaux",
    "Aide",
    "Se déconnecter",
  ]);
  expect(screen.getByRole("menuitem", { name: /Administration/ })).toHaveAttribute(
    "href",
    "/admin",
  );
  expect(screen.getByText("Responsable")).toBeInTheDocument();
});

it("hides Administration when no page of it is allowed", async () => {
  expect(await openMenu(false)).toEqual(["Mon compte", "Aide", "Se déconnecter"]);
});
