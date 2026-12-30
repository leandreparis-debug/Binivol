import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedErasure } from "@/lib/erasureTexts";
import type { CandidacyView, IntegrationTab } from "@/server/services/candidacies";
import { IntegrationPanel } from "../IntegrationPanel";

/* « Finaliser l'intégration »: what is said before the click, and what is sent (ADR-084). */

const { finalizeAction } = vi.hoisted(() => ({ finalizeAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../../../parcours/candidats/actions", () => ({ finalizeAction }));

const NIVOL = "00012345678A";
const current: CandidacyView = {
  id: "c1",
  legacyRef: null,
  stage: "GAIA",
  source: null,
  interest: null,
  firstContactAt: null,
  meetingAt: null,
  nextAction: null,
  followUpAt: null,
  followUp: "none",
  ownerId: null,
  owner: null,
  notes: null,
  abandonReason: null,
  abandonNote: null,
  closedAt: null,
  idleDays: 1,
  events: [],
  transitions: [{ to: "DONE", kind: "finalize", allowed: true, from: "GAIA", requires: [] }],
};
const tab: IntegrationTab = {
  current,
  past: [],
  owners: [],
  sources: [],
  followUpDays: 7,
  defaultNextActions: {},
  canReengage: false,
  personStatus: "CANDIDATE",
};

async function open(erasure: PlannedErasure) {
  render(
    <IntegrationPanel
      personId="p1"
      firstName="Josselin"
      href="/arrivee"
      tab={tab}
      erasure={erasure}
      today="2026-12-29"
      defaultFollowUpAt="2027-01-05"
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Finaliser l'intégration" }));
  return screen.getByRole("dialog");
}
const button = (name: string) => screen.getByRole("button", { name });
const nivol = () => screen.getByRole("textbox", { name: /^NIVOL/ });

beforeEach(() => {
  finalizeAction.mockReset().mockResolvedValue({ ok: true, data: null });
});

it("OFF, or nothing held: one step as before, not a word of erasure", async () => {
  const dialog = await open({ announced: "NONE", keepsBirth: false });
  await userEvent.type(nivol(), NIVOL);
  expect(dialog).not.toHaveTextContent(/effac/i);
  expect(within(dialog).queryByRole("button", { name: "Continuer" })).toBeNull();
  await userEvent.click(button("Finaliser"));
  expect(finalizeAction).toHaveBeenCalledExactlyOnceWith({
    candidacyId: "c1",
    nivol: NIVOL,
    crfEmail: "",
    entryDate: "2026-12-29",
    announced: "NONE",
  });
});

describe("something will be erased", () => {
  const BOTH = { announced: "ADDRESS_AND_BIRTH", keepsBirth: false } as const;

  it("a second step says the number, what goes, that it is final and what stays; nothing sent before", async () => {
    const dialog = await open(BOTH);
    await userEvent.type(nivol(), NIVOL);
    await userEvent.click(button("Continuer"));
    expect(finalizeAction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Vérifie le NIVOL" })).toHaveFocus();
    expect(dialog).toHaveTextContent(NIVOL);
    expect(dialog).toHaveTextContent("Pour Josselin, l'adresse et la naissance seront effacées");
    expect(dialog).toHaveTextContent("On ne peut pas revenir en arrière.");
    expect(dialog).toHaveTextContent("les PDF signés restent tels quels");
    await userEvent.click(button("Ajouter et effacer"));
    expect(finalizeAction).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ nivol: NIVOL, announced: "ADDRESS_AND_BIRTH" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("« Corriger » keeps what was typed, and gives the field back", async () => {
    await open(BOTH);
    await userEvent.type(nivol(), NIVOL);
    await userEvent.type(screen.getByLabelText("E-mail Croix-Rouge"), "a.b@croix-rouge.fr");
    await userEvent.click(button("Continuer"));
    await userEvent.click(button("Corriger"));
    expect(nivol()).toHaveValue(NIVOL);
    expect(nivol()).toHaveFocus();
    expect(screen.getByLabelText("E-mail Croix-Rouge")).toHaveValue("a.b@croix-rouge.fr");
    expect(finalizeAction).not.toHaveBeenCalled();
  });

  it("a wrong number never reaches the second step", async () => {
    await open(BOTH);
    await userEvent.type(nivol(), "123");
    await userEvent.click(button("Continuer"));
    expect(screen.getByRole("alert")).toHaveTextContent("NIVOL invalide");
    expect(nivol()).toBeInvalid();
    expect(screen.queryByRole("button", { name: "Ajouter et effacer" })).toBeNull();
  });

  it("two clicks, one sending", async () => {
    let answer: (value: object) => void = () => undefined;
    finalizeAction.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await open(BOTH);
    await userEvent.type(nivol(), NIVOL);
    await userEvent.click(button("Continuer"));
    await userEvent.dblClick(button("Ajouter et effacer"));
    expect(finalizeAction).toHaveBeenCalledOnce();
    expect(button("Corriger")).toBeDisabled();
    answer({ ok: true, data: null });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("refused by the server: said there, nothing lost", async () => {
    const error = "Le réglage a changé. Recharge la page.";
    finalizeAction.mockResolvedValue({ ok: false, error, code: "STALE_CANDIDACY" });
    await open(BOTH);
    await userEvent.type(nivol(), NIVOL);
    await userEvent.click(button("Continuer"));
    await userEvent.click(button("Ajouter et effacer"));
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    await waitFor(() => {
      expect(button("Corriger")).toBeEnabled();
    });
    await userEvent.click(button("Corriger"));
    expect(nivol()).toHaveValue(NIVOL);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

it.each([
  [{ announced: "ADDRESS", keepsBirth: true }, "Ajouter et effacer", "gardées jusqu'à ses 18 ans"],
  [{ announced: "BIRTH", keepsBirth: false }, "Ajouter et effacer", "la naissance sera effacée"],
  [{ announced: "NONE", keepsBirth: true }, "Ajouter le NIVOL", "gardées jusqu'à ses 18 ans"],
  [{ announced: "UNREADABLE", keepsBirth: false }, "Ajouter le NIVOL", "Rien ne sera effacé"],
] as const)("%o: « %s », and sends what was announced", async (erasure, label, text) => {
  const dialog = await open(erasure);
  await userEvent.type(nivol(), NIVOL);
  await userEvent.click(button("Continuer"));
  expect(dialog).toHaveTextContent(text);
  await userEvent.click(button(label));
  expect(finalizeAction).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ announced: erasure.announced }),
  );
});
