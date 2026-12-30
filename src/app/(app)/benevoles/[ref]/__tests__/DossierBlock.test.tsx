import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { SignatureStatus } from "@/server/dossier/signing";
import type { DossierBlock as DossierBlockData } from "@/server/services/dossiers";
import { DossierBlock } from "../DossierBlock";
import {
  createDossierLinkAction,
  resendFinalMailAction,
  setDossierAsideAction,
} from "../dossierActions";

vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("../dossierActions", () => ({
  createDossierLinkAction: vi.fn(),
  openOnSiteAction: vi.fn(),
  resendFinalMailAction: vi.fn(),
  revokeDossierLinkAction: vi.fn(),
  sendDossierLinkAction: vi.fn(),
  setDossierAsideAction: vi.fn(),
}));

beforeEach(() => vi.clearAllMocks());

const at = new Date("2026-12-01T10:00:00Z");

function show(
  mailDriver: "log" | "smtp",
  signature: Partial<SignatureStatus> | null = {},
  holdsErasure = false,
) {
  const block: DossierBlockData = {
    links: [],
    status: signature
      ? { state: "submitted", updatedAt: at, submittedAt: at, submissionId: "sub_1" }
      : { state: "none", updatedAt: null, submittedAt: null, submissionId: null },
    signature: signature && {
      submissionId: "sub_1",
      status: "COMPLETE",
      minor: false,
      volunteerSignedAt: at,
      parentSignedAt: null,
      countersignedAt: at,
      finalMailSentAt: null,
      finalMailError: null,
      waitingFor: null,
      ...signature,
    },
    hasEmail: true,
    linkDays: 7,
    mailDriver,
  };
  render(
    <DossierBlock personId="p_1" personRef="P-00001" block={block} holdsErasure={holdsErasure} />,
  );
}

const resend = () => screen.queryByRole("button", { name: "Renvoyer l'e-mail" });
const state = () => screen.getByTestId("dossier-signature-state");

it("nothing leaves: « E-mail non envoyé », and no button that would send nothing", () => {
  show("log");
  expect(state()).toHaveTextContent("E-mail non envoyé");
  expect(screen.getByText("Documents envoyés par e-mail")).toHaveTextContent(
    "Documents envoyés par e-mail, en attente",
  );
  expect(resend()).toBeNull();
  expect(screen.getByText(/Télécharge les documents et remets-les au bénévole/)).toBeVisible();
  expect(screen.getByText(/page E-mails\./)).toBeVisible();
});

it("a failure from another time does not promise a button that is not there", () => {
  show("log", { finalMailError: "Utilise « Renvoyer l'e-mail »." });
  expect(state()).toHaveTextContent("E-mail non envoyé");
  expect(screen.queryByText(/Renvoyer l'e-mail/)).toBeNull();
});

it.each<[string, Partial<SignatureStatus>, string]>([
  ["never sent", {}, "E-mail non envoyé"],
  ["sent", { finalMailSentAt: at }, "E-mail envoyé"],
  ["failed", { finalMailError: "L'e-mail a échoué." }, "E-mail en échec"],
])("with SMTP, every complete dossier can be sent again: %s", (_label, signature, label) => {
  show("smtp", signature);
  expect(state()).toHaveTextContent(label);
  expect(resend()).toBeVisible();
});

it("no resend before the countersignature", () => {
  show("smtp", { status: "SIGNED", countersignedAt: null, waitingFor: "COUNTERSIGN" });
  expect(resend()).toBeNull();
});

it.each([
  [{ mailSent: true, mailError: null }, "status", "E-mail renvoyé."],
  [{ mailSent: false, mailError: "L'e-mail n'a pas pu partir." }, "alert", "L'e-mail n'a pas pu"],
])("« Renvoyer l'e-mail » says what really happened: %o", async (data, role, text) => {
  vi.mocked(resendFinalMailAction).mockResolvedValue({ ok: true, data });
  show("smtp");
  fireEvent.click(screen.getByRole("button", { name: "Renvoyer l'e-mail" }));
  expect(await screen.findByRole(role)).toHaveTextContent(text);
});

async function createLink() {
  vi.mocked(createDossierLinkAction).mockResolvedValue({
    ok: true,
    data: {
      linkId: "link_1",
      token: "jeton",
      url: "https://binivole.exemple.test/dossier/ouvrir#jeton",
      expiresAt: at.toISOString(),
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Créer un lien de dossier" }));
  fireEvent.click(screen.getByRole("button", { name: "Créer le lien" }));
  await screen.findByRole("button", { name: "Copier le lien" });
}

it("nothing leaves: the new link is copied, not sent", async () => {
  show("log", null);
  await createLink();
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Ce lien ne sera plus affiché : copie-le maintenant.",
  );
  expect(
    screen.getByText("Les e-mails ne partent pas encore : copie le lien et transmets-le."),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Envoyer par e-mail" })).toBeNull();
});

it("with SMTP, the new link can be sent", async () => {
  show("smtp", null);
  await createLink();
  expect(screen.getByRole("dialog")).toHaveTextContent("copie-le ou envoie-le maintenant");
  expect(screen.getByRole("button", { name: "Envoyer par e-mail" })).toBeEnabled();
});

const SENT = {
  status: "SUBMITTED",
  volunteerSignedAt: null,
  countersignedAt: null,
  waitingFor: "VOLUNTEER",
} as const;
const setAside = () => screen.queryByRole("button", { name: "Classer ce dossier" });

it.each<[string, Partial<SignatureStatus> | null, boolean]>([
  ["the setting OFF, or no erasure held back", SENT, false],
  ["signed by the volunteer, not yet by the parent", { ...SENT, volunteerSignedAt: at }, true],
  ["signed by the parent alone", { ...SENT, parentSignedAt: at }, true],
  ["to countersign", { status: "SIGNED", countersignedAt: null }, true],
  ["complete", {}, true],
  ["not sent", null, true],
])("« Classer ce dossier » is not offered: %s", (_label, signature, holdsErasure) => {
  show("log", signature, holdsErasure);
  expect(setAside()).toBeNull();
});

it("« Classer ce dossier »: says what it does, asks, then sends once", async () => {
  vi.mocked(setDossierAsideAction).mockResolvedValue({ ok: true, data: null });
  show("log", SENT, true);
  fireEvent.click(screen.getByRole("button", { name: "Classer ce dossier" }));
  const dialog = screen.getByRole("dialog", { name: "Classer ce dossier ?" });
  expect(dialog).toHaveTextContent("Il ne pourra plus être signé");
  expect(dialog).toHaveTextContent("Tu ne pourras pas revenir en arrière.");
  expect(setDossierAsideAction).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Classer le dossier" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(setDossierAsideAction).toHaveBeenCalledExactlyOnceWith({
    personId: "p_1",
    submissionId: "sub_1",
    confirmed: true,
  });
});

it("refused meanwhile: said in the dialog", async () => {
  const error = "Ce dossier est déjà signé ou classé. Recharge la page.";
  vi.mocked(setDossierAsideAction).mockResolvedValue({ ok: false, error });
  show("log", SENT, true);
  fireEvent.click(screen.getByRole("button", { name: "Classer ce dossier" }));
  fireEvent.click(screen.getByRole("button", { name: "Classer le dossier" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(error);
});
