import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { NotificationView } from "@/server/services/notifications";
import { BellMenu } from "../BellMenu";

const actions = vi.hoisted(() => ({
  markAllReadAction: vi.fn(),
  markReadAction: vi.fn(),
  notificationsAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../notificationActions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const reminder = (i: number, over: Partial<NotificationView> = {}): NotificationView => ({
  id: `n${String(i)}`,
  title: `Rappel ${String(i)}`,
  body: `Texte ${String(i)}`,
  href: `/benevoles/P-0000${String(i)}`,
  createdAt: new Date("2026-12-20T08:30:00Z"),
  read: false,
  ...over,
});
const all = Array.from({ length: 12 }, (_, i) => reminder(i + 1));

const open = async (unread = 2) => {
  render(<BellMenu unread={unread} />);
  await userEvent.click(screen.getByTestId("bell"));
  return within(await screen.findByRole("menu"));
};

beforeEach(() => {
  vi.clearAllMocks();
  actions.markAllReadAction.mockResolvedValue({ ok: true, data: 2 });
  actions.markReadAction.mockResolvedValue({ ok: true, data: null });
  actions.notificationsAction.mockImplementation(({ all: every }: { all: boolean }) =>
    Promise.resolve({
      ok: true,
      data: every ? { items: all, more: false } : { items: all.slice(0, 8), more: true },
    }),
  );
});

/** Chooses a button of the menu once it can be used: not while the reminders are loading. */
async function choose(menu: Awaited<ReturnType<typeof open>>, name: string) {
  const button = menu.getByRole("menuitem", { name });
  await waitFor(() => {
    expect(button).not.toHaveAttribute("aria-disabled");
  });
  await userEvent.click(button);
}

it("shows the title, the text and the date of each reminder, and says which are not read", async () => {
  actions.notificationsAction.mockResolvedValue({
    ok: true,
    data: { items: [reminder(1), reminder(2, { read: true, body: null })], more: false },
  });
  const menu = await open(1);
  const first = await menu.findByRole("menuitem", { name: /Rappel 1/ });
  expect(first).toHaveAttribute("href", "/benevoles/P-00001");
  expect(first).toHaveTextContent("Texte 1");
  expect(first).toHaveTextContent("20/12/2026 09:30");
  expect(first).toHaveTextContent("Non lu");
  expect(menu.getByRole("menuitem", { name: /Rappel 2/ })).not.toHaveTextContent("Non lu");
  expect(menu.queryByRole("menuitem", { name: "Voir les plus anciens" })).toBeNull();
});

it("loads the older ones on demand and goes on from the first of them", async () => {
  const menu = await open();
  await menu.findByRole("menuitem", { name: /Rappel 8/ });
  expect(menu.queryByRole("menuitem", { name: /Rappel 9/ })).toBeNull();
  await choose(menu, "Voir les plus anciens");
  const ninth = await menu.findByRole("menuitem", { name: /Rappel 9/ });
  expect(menu.getByRole("menuitem", { name: /Rappel 12/ })).toBeInTheDocument();
  expect(menu.queryByRole("menuitem", { name: "Voir les plus anciens" })).toBeNull();
  await waitFor(() => {
    expect(ninth).toHaveFocus();
  });
});

it("a reminder without address is not a link: choosing it marks it as read, the menu stays", async () => {
  actions.notificationsAction.mockResolvedValue({
    ok: true,
    data: { items: [reminder(1, { href: null })], more: false },
  });
  const menu = await open(1);
  const item = await menu.findByRole("menuitem", { name: /Rappel 1/ });
  expect(item).not.toHaveAttribute("href");
  await userEvent.click(item);
  expect(actions.markReadAction).toHaveBeenCalledWith({ id: "n1" });
  expect(item).not.toHaveTextContent("Non lu");
  expect(screen.getByRole("menu")).toBeInTheDocument();
});

it("« Tout marquer comme lu »", async () => {
  const menu = await open();
  await menu.findByRole("menuitem", { name: /Rappel 1$|Rappel 1\D/ });
  await choose(menu, "Tout marquer comme lu");
  expect(actions.markAllReadAction).toHaveBeenCalled();
  await waitFor(() => {
    expect(menu.queryByText("Non lu")).toBeNull();
  });
  expect(refresh).toHaveBeenCalled();
});

it("nothing to show, or a failure, is said in words", async () => {
  actions.notificationsAction.mockResolvedValue({ ok: true, data: { items: [], more: false } });
  const menu = await open(0);
  expect(await menu.findByText("Aucun rappel.")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  actions.notificationsAction.mockResolvedValue({ ok: false, error: "x" });
  await userEvent.click(screen.getByTestId("bell"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Les rappels n'ont pas pu être chargés.",
  );
});
