import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { OpenLink } from "../OpenLink";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

type Exchange = Parameters<typeof OpenLink>[0]["exchange"];
const exchange = vi.fn<Exchange>();

beforeEach(() => {
  router.replace.mockClear();
  exchange.mockReset();
  window.history.replaceState(null, "", "/dossier/ouvrir#jeton-fictif");
});
const retry = () => screen.findByRole("button", { name: "Réessayer" });
const goesTo = (path: string) =>
  waitFor(() => {
    expect(router.replace).toHaveBeenCalledWith(path);
  });

it("a valid link opens the dossier, and leaves no token in the address", async () => {
  exchange.mockResolvedValue({ ok: true, data: { ok: true } });
  render(<OpenLink exchange={exchange} />);
  await goesTo("/dossier");
  expect(window.location.hash).toBe("");
});

it("a refused link leads to the neutral page", async () => {
  exchange.mockResolvedValue({ ok: true, data: { ok: false } });
  render(<OpenLink exchange={exchange} />);
  await goesTo("/dossier/lien-invalide");
});

it("a cut network is not an invalid link: the same token is tried again", async () => {
  exchange.mockRejectedValueOnce(new Error("network"));
  exchange.mockResolvedValue({ ok: true, data: { ok: true } });
  render(<OpenLink exchange={exchange} />);
  const button = await retry();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Connexion impossible. Vérifie ton réseau et réessaie.",
  );
  expect(router.replace).not.toHaveBeenCalled();
  await userEvent.click(button);
  await goesTo("/dossier");
  expect(exchange.mock.calls).toEqual([[{ token: "jeton-fictif" }], [{ token: "jeton-fictif" }]]);
});

it("too many openings: the real message is shown", async () => {
  const error = "Trop de tentatives en peu de temps. Réessaie dans quelques minutes.";
  exchange.mockResolvedValue({ ok: false, code: "RATE_LIMITED", error });
  render(<OpenLink exchange={exchange} />);
  await retry();
  expect(screen.getByRole("alert")).toHaveTextContent(error);
  expect(router.replace).not.toHaveBeenCalled();
});
