import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { HeaderTools } from "../HeaderTools";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/actions", () => ({ signOutAction: vi.fn() }));
vi.mock("@/app/(app)/rappels/actions", () => ({
  markAllReadAction: vi.fn(),
  markReadAction: vi.fn(),
  recentNotificationsAction: vi.fn(),
}));

const user = { name: "Alex Dupont", email: "alex@binivol.test", canAdmin: false };

it("sends the typed text to the directory", () => {
  render(<HeaderTools user={user} unreadNotifications={0} canSearch />);
  const field = screen.getByRole("searchbox", { name: "Nom, prénom ou NIVOL" });
  expect(field).toHaveAttribute("name", "q");
  expect(field.closest("form")).toHaveAttribute("action", "/benevoles");
  expect(screen.getByRole("link", { name: /Chercher/ })).toHaveAttribute("href", "/benevoles");
});

it("without the directory, the search and its connector disappear", () => {
  const { container } = render(<HeaderTools user={user} unreadNotifications={0} canSearch />);
  expect(container.querySelectorAll("[data-connector]")).toHaveLength(2);
  const other = render(<HeaderTools user={user} unreadNotifications={0} canSearch={false} />);
  expect(other.container.querySelector("input, a")).toBeNull();
  expect(other.container.querySelectorAll("[data-connector]")).toHaveLength(1);
});
