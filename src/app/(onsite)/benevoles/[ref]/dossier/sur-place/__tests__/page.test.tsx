import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { signingState } from "@/server/dossier/signing";
import { dossierStatus, submissionToSign } from "@/server/dossier/store";
import OnSitePage from "../page";

vi.mock("@fontsource/caveat/400.css", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/dossier/page", () => ({
  requireDossierPage: () => Promise.resolve({ personId: "p-1", actor: { name: "Maé Démo" } }),
}));
vi.mock("@/server/dossier/signing", () => ({ signingState: vi.fn() }));
vi.mock("@/server/dossier/store", () => ({ dossierStatus: vi.fn(), submissionToSign: vi.fn() }));
vi.mock("@/server/services/dossierForm", () => ({
  onSiteContext: () => Promise.resolve(null),
  dossierFormView: vi.fn(),
}));
vi.mock("@/server/services/dossiers", () => ({
  dossierPerson: () => Promise.resolve({ ref: "P-0001", firstName: "Camille" }),
}));
vi.mock("@/app/(app)/benevoles/[ref]/dossierActions", () => ({}));

type State = Awaited<ReturnType<typeof signingState>>;

beforeEach(() => {
  vi.mocked(submissionToSign).mockResolvedValue(null);
  vi.mocked(dossierStatus).mockResolvedValue({
    state: "submitted",
    submissionId: "s-1",
    updatedAt: null,
    submittedAt: null,
  });
});
const show = async () => render(await OnSitePage({ params: Promise.resolve({ ref: "P-0001" }) }));

it.each(["SIGNED", "COMPLETE"] as const)(
  "after the last signature (%s), nothing more is asked",
  async (status) => {
    vi.mocked(signingState).mockResolvedValue({ status } as State);
    const { container } = await show();
    expect(signingState).toHaveBeenCalledWith({}, "s-1");
    expect(screen.getByTestId("dossier-step-title")).toHaveTextContent("Le dossier est signé");
    expect(container).not.toHaveTextContent("Il reste une étape");
    expect(
      screen.getAllByRole("link", { name: "Rendre l'appareil au responsable" })[0],
    ).toHaveAttribute("href", "/benevoles/P-0001?onglet=dossier&voir=arrivee#arrivee");
  },
);
