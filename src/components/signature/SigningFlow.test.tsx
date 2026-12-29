import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DossierSubmitted } from "@/components/dossier/DossierForm";
import type { SigningState } from "@/server/dossier/signing";
import { SigningFlow, type SigningActions, type SigningFlowProps } from "./SigningFlow";

vi.mock("@fontsource/caveat/400.css", () => ({}));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeEach(() => {
  router.refresh.mockClear();
  // Not implemented by jsdom.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

/** The guardian of a minor signs last: these screens must not treat her as the candidate. */
const CANDIDATE_ONLY =
  /\b(ton|ta) (dossier|signature|représentant|parent)|\btes (trois )?documents|tu recevras|te seront/i;

const NAMES = { VOLUNTEER: "Camille Exemple", PARENT: "Dominique Exemple" };

const state = (next: "VOLUNTEER" | "PARENT" | null, minor = next === "PARENT") =>
  ({
    submissionId: "s-1",
    next,
    required: minor ? ["VOLUNTEER", "PARENT"] : ["VOLUNTEER"],
    nextSigner: next ? { fullName: NAMES[next] } : null,
    documents: [
      { key: "dossier", label: "Dossier bénévole" },
      { key: "charte", label: "Charte du bénévolat" },
      { key: "aptitude", label: "Attestation d'aptitude" },
    ],
  }) as unknown as SigningState;

const ON_SITE = { personId: "p-1", responsibleName: "Maé Démo", exitHref: "/retour" };

const show = (
  next: "VOLUNTEER" | "PARENT" | null,
  options: {
    sign?: SigningActions["sign"];
    onSite?: SigningFlowProps["onSite"];
    minor?: boolean;
  } = {},
) =>
  render(
    <SigningFlow
      initial={state(next, options.minor)}
      actions={{ sign: options.sign ?? vi.fn() }}
      previewBase="/apercu/"
      onSite={options.onSite}
    />,
  );

const signAction = () => vi.fn<SigningActions["sign"]>();
/** What a call (the first by default) sent to the server. */
const sent = (sign: ReturnType<typeof signAction>, call = 0) =>
  Object.fromEntries(sign.mock.calls[call]?.[0] ?? []);
const title = () => screen.getByTestId("signing-title");
/** The answer of the server shows a little after the click. */
const expectTitle = (text: string) =>
  waitFor(() => {
    expect(title()).toHaveTextContent(text);
  });
const button = (name: string) => screen.getByRole("button", { name });
const identityCheck = () => screen.getByRole("checkbox", { name: /J'ai vérifié l'identité/ });

/** From the documents to the confirmation, with the typed name. */
async function typeSignature(start: string, name: string) {
  const user = userEvent.setup();
  await user.click(button(start));
  await user.click(button("Écrire mon nom à la place"));
  await user.type(screen.getByLabelText(/Ton nom complet/), name);
  await user.click(button("Valider ma signature"));
}
const START = {
  VOLUNTEER: "Commencer la signature",
  PARENT: "Signer en tant que parent ou tuteur",
};

describe("the candidate signs", () => {
  it("one signature is asked for three documents", async () => {
    const sign = signAction().mockResolvedValue({ ok: true, data: state(null) });
    const { container } = show("VOLUNTEER", { sign });
    expect(title()).toHaveTextContent("Signe tes trois documents");
    expect(container).toHaveTextContent(
      "Ton dossier est envoyé. Une seule signature suffit pour les trois.",
    );
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/apercu/dossier",
      "/apercu/charte",
      "/apercu/aptitude",
      "/apercu/reglement",
      "/apercu/conduite",
    ]);
    expect(screen.getByRole("heading", { name: "Les documents à signer" })).toBeInTheDocument();
    expect(container).toHaveTextContent("L'unité locale te remettra les versions finales.");

    await typeSignature(START.VOLUNTEER, NAMES.VOLUNTEER);
    await userEvent.click(button("Signer"));

    expect(sign).toHaveBeenCalledTimes(1);
    expect(sent(sign)).toEqual({
      submissionId: "s-1",
      role: "VOLUNTEER",
      confirmed: "0",
      kind: "typed",
      typedName: NAMES.VOLUNTEER,
    });
    await expectTitle("C'est signé, merci");
  });

  it("tells a minor that the parent signs next, never an adult nor the parent", () => {
    const text = "Ton parent ou tuteur signera ensuite la charte.";
    const { unmount } = show("VOLUNTEER", { minor: true });
    expect(screen.getByText(text)).toBeInTheDocument();
    unmount();
    const adult = show("VOLUNTEER");
    expect(screen.queryByText(text)).not.toBeInTheDocument();
    adult.unmount();
    show("PARENT");
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it("the confirmation names the three documents", async () => {
    const { container } = show("VOLUNTEER");
    await typeSignature(START.VOLUNTEER, NAMES.VOLUNTEER);
    expect(container).toHaveTextContent(
      "En signant, tu confirmes être Camille Exemple et accepter tes trois documents : Dossier bénévole, Charte du bénévolat et Attestation d'aptitude.",
    );
    expect(screen.getByText(NAMES.VOLUNTEER).tagName).toBe("STRONG");
  });

  it("a name refused by the server leads back to the pad, with the message", async () => {
    const error = "Saisis exactement ton nom complet.";
    const sign = signAction().mockResolvedValue({ ok: false, code: "SIGNATURE_INVALID", error });
    show("VOLUNTEER", { sign });
    await typeSignature(START.VOLUNTEER, "Quelqu'un Exemple");
    await userEvent.click(button("Signer"));
    await expectTitle("Ta signature");
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    expect(screen.getByTestId("signature-canvas")).toBeInTheDocument();
  });

  it("a cut network keeps the signature and says to try again", async () => {
    const sign = signAction().mockRejectedValue(new Error("network"));
    show("VOLUNTEER", { sign });
    await typeSignature(START.VOLUNTEER, NAMES.VOLUNTEER);
    await userEvent.click(button("Signer"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "On ne sait pas si ta signature est enregistrée. Vérifie ta connexion et réessaie.",
    );
    await waitFor(() => {
      expect(button("Signer")).not.toHaveAttribute("aria-busy");
    });
    await userEvent.click(button("Signer"));
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["from the link", undefined],
    ["on site", ON_SITE],
  ])(
    "a double click signs once, and « Signer » is free again after a refusal (%s)",
    async (_, onSite) => {
      let answer: (value: Awaited<ReturnType<SigningActions["sign"]>>) => void = () => undefined;
      const sign = signAction().mockImplementation(
        () => new Promise((resolve) => (answer = resolve)),
      );
      show("VOLUNTEER", { sign, onSite });
      await typeSignature(START.VOLUNTEER, NAMES.VOLUNTEER);
      if (onSite) await userEvent.click(identityCheck());
      await userEvent.dblClick(button("Signer"));
      expect(sign).toHaveBeenCalledTimes(1);

      answer({ ok: false, code: "STORAGE_UNAVAILABLE", error: "Refus fictif." });
      expect(await screen.findByRole("alert")).toHaveTextContent("Refus fictif.");
      await waitFor(() => {
        expect(button("Signer")).not.toHaveAttribute("aria-busy");
      });
      await userEvent.click(button("Signer"));
      expect(sign).toHaveBeenCalledTimes(2);
      // Answered too: a call left open would keep the forms of the next tests busy.
      answer({ ok: true, data: state(null) });
      await expectTitle("C'est signé, merci");
    },
  );

  it("a new step gives the focus to its title at once, never later from under a field", async () => {
    show("VOLUNTEER");
    expect(title()).not.toHaveFocus();
    fireEvent.click(button(START.VOLUNTEER));
    expect(title()).toHaveFocus();
    fireEvent.click(button("Écrire mon nom à la place"));
    const field = screen.getByLabelText(/Ton nom complet/);
    field.focus();
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    expect(field).toHaveFocus();
  });

  it.each(["the answer", "the page made again"])(
    "back on the documents before %s: the parent's turn takes the focus to the title",
    async (way) => {
      let answer: (value: Awaited<ReturnType<SigningActions["sign"]>>) => void = () => undefined;
      const sign = signAction().mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const page = (next: "VOLUNTEER" | "PARENT") => (
        <SigningFlow initial={state(next, true)} actions={{ sign }} previewBase="/apercu/" />
      );
      const { rerender } = render(page("VOLUNTEER"));
      await typeSignature(START.VOLUNTEER, NAMES.VOLUNTEER);
      await userEvent.click(button("Signer"));
      await userEvent.click(button("Refaire ma signature"));
      await userEvent.click(button("Revenir aux documents"));
      button(START.VOLUNTEER).focus();
      if (way === "the answer") answer({ ok: true, data: state("PARENT") });
      else {
        answer({ ok: false, code: "SIGNATURE_STATE", error: "Refus fictif." });
        await waitFor(() => {
          expect(router.refresh).toHaveBeenCalledTimes(1);
        });
        rerender(page("PARENT"));
      }
      await expectTitle("Au tour du parent ou tuteur");
      expect(title()).toHaveFocus();
    },
  );

  it("already recorded (the answer was lost): the page is asked again, and moves on", async () => {
    const error = "Ce n'est pas le moment de cette signature.";
    const sign = signAction().mockResolvedValue({ ok: false, code: "SIGNATURE_STATE", error });
    const page = (next: "VOLUNTEER" | "PARENT") => (
      <SigningFlow initial={state(next, true)} actions={{ sign }} previewBase="/apercu/" />
    );
    const { rerender } = render(page("VOLUNTEER"));
    await typeSignature(START.VOLUNTEER, NAMES.VOLUNTEER);
    await userEvent.click(button("Signer"));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    // The same state: nothing to show but the message.
    rerender(page("VOLUNTEER"));
    expect(screen.getByRole("alert")).toHaveTextContent(error);
    rerender(page("PARENT"));
    expect(title()).toHaveTextContent("Au tour du parent ou tuteur");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(button(START.PARENT));
    await userEvent.click(button("Écrire mon nom à la place"));
    expect(screen.getByLabelText(/Ton nom complet/)).toHaveValue("");
  });

  it("the pad offers to draw or to write the name", async () => {
    show("VOLUNTEER");
    await userEvent.click(button(START.VOLUNTEER));
    expect(screen.getByTestId("signature-canvas")).toHaveAccessibleDescription(
      "Signe dans le cadre avec le doigt, un stylet ou la souris.",
    );
    await userEvent.click(button("Écrire mon nom à la place"));
    await userEvent.click(button("Dessiner ma signature"));
    expect(screen.getByTestId("signature-canvas")).toBeInTheDocument();
  });
});

describe("screens the legal guardian reads", () => {
  it("overview, at her turn (also when the link is reopened)", () => {
    const { container } = show("PARENT");
    expect(title()).toHaveTextContent("Au tour du parent ou tuteur");
    expect(container).toHaveTextContent(
      "Dominique Exemple lit les documents, puis signe la charte sur ce téléphone.",
    );
    expect(button(START.PARENT)).toBeEnabled();
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
  });

  it("overview on site", () => {
    const { container } = show("PARENT", { onSite: ON_SITE });
    expect(container).toHaveTextContent(
      "Dominique Exemple lit les documents, puis signe la charte sur cet appareil, après la vérification de son identité.",
    );
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
  });

  it("signature, then a confirmation that names the charte only", async () => {
    const { container } = show("PARENT");
    await userEvent.click(button(START.PARENT));
    expect(title()).toHaveTextContent("Signature du parent ou tuteur");
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
    await userEvent.click(button("Revenir aux documents"));

    await typeSignature(START.PARENT, NAMES.PARENT);
    expect(container).toHaveTextContent(
      "En signant, tu confirmes être Dominique Exemple et accepter la Charte du bénévolat.",
    );
    expect(screen.getByText(NAMES.PARENT).tagName).toBe("STRONG");
    expect(container.textContent).not.toMatch(/Dossier bénévole|Attestation/);
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
  });

  it("end of the signature", () => {
    const { container } = show(null);
    expect(title()).toHaveTextContent("C'est signé, merci");
    expect(container).toHaveTextContent(
      "L'unité locale relit et signe à son tour, puis te remet les documents signés.",
    );
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
    expect(container).not.toHaveTextContent("e-mail");
    expect(screen.getByRole("link", { name: /Code de conduite/ })).toHaveAttribute(
      "href",
      "/apercu/conduite",
    );
  });

  it("page of a link already used", () => {
    const { container } = render(<DossierSubmitted signed />);
    expect(screen.getByTestId("dossier-step-title")).toHaveTextContent("Le dossier est signé");
    expect(container).toHaveTextContent(
      "Merci. L'unité locale signe à son tour la charte, puis te remet les documents signés.",
    );
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
  });
});

describe("two signers on the same device", () => {
  it("the parent starts with an empty pad and an unticked identity check", async () => {
    const sign = signAction()
      .mockResolvedValueOnce({ ok: true, data: state("PARENT") })
      .mockResolvedValueOnce({ ok: true, data: state(null, true) });
    show("VOLUNTEER", { sign, onSite: ON_SITE, minor: true });
    await typeSignature(START.VOLUNTEER, NAMES.VOLUNTEER);
    await userEvent.click(identityCheck());
    await userEvent.click(button("Signer"));

    await expectTitle("Au tour du parent ou tuteur");
    await userEvent.click(button(START.PARENT));
    expect(screen.getByTestId("signature-canvas")).toBeInTheDocument();
    await userEvent.click(button("Écrire mon nom à la place"));
    expect(screen.getByLabelText(/Ton nom complet/)).toHaveValue("");
    await userEvent.type(screen.getByLabelText(/Ton nom complet/), NAMES.PARENT);
    await userEvent.click(button("Valider ma signature"));
    expect(identityCheck()).not.toBeChecked();

    await userEvent.click(identityCheck());
    await userEvent.click(button("Signer"));
    expect(sign).toHaveBeenCalledTimes(2);
    expect(sent(sign, 1)).toEqual({
      personId: ON_SITE.personId,
      submissionId: "s-1",
      role: "PARENT",
      confirmed: "1",
      kind: "typed",
      typedName: NAMES.PARENT,
    });
    await expectTitle("C'est signé, merci");
  });

  it.each(["VOLUNTEER", "PARENT"] as const)(
    "on site, « Signer » stays disabled until the identity is checked (%s)",
    async (role) => {
      const sign = signAction().mockResolvedValue({ ok: true, data: state(null) });
      show(role, { sign, onSite: ON_SITE });
      await typeSignature(START[role], NAMES[role]);
      expect(button("Signer")).toBeDisabled();
      await userEvent.click(identityCheck());
      expect(button("Signer")).toBeEnabled();
      await userEvent.click(button("Signer"));
      expect(sent(sign)).toMatchObject({
        role,
        confirmed: "1",
        personId: ON_SITE.personId,
      });
    },
  );
});
