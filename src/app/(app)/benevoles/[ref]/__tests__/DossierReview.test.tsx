import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { DossierReview } from "../dossier/DossierReview";

const m = vi.hoisted(() => ({ applyDossierAction: vi.fn(), readDossierReviewAction: vi.fn() }));
vi.mock("../dossierActions", () => m);

const LEFT_OUT =
  "L'adresse, la naissance et la personne à prévenir ne se reportent plus : le NIVOL est ajouté.";

it.each([
  [0, null, "Rien à écrire : la fiche avait déjà ces valeurs."],
  [2, null, "Report effectué : 2 valeur(s) écrite(s) dans la fiche."],
  [0, LEFT_OUT, `Rien n'a été écrit. ${LEFT_OUT}`],
  [2, LEFT_OUT, `Report effectué : 2 valeur(s) écrite(s) dans la fiche. ${LEFT_OUT}`],
])("%s written, left out: %s", async (written, leftOut, text) => {
  m.readDossierReviewAction.mockResolvedValue({
    ok: true,
    data: {
      submissionId: "s1",
      submittedAt: new Date("2026-12-01T10:00:00.000Z"),
      leftOut: null,
      attachments: [],
      rows: [
        {
          key: "city",
          group: "Naissance et adresse",
          label: "Ville",
          current: null,
          proposed: "Villefictive",
          differs: true,
          defaultChecked: true,
          reportable: true,
          target: "sensitive",
        },
      ],
    },
  });
  m.applyDossierAction.mockResolvedValue({ ok: true, data: { written, leftOut } });
  render(<DossierReview personId="p1" />);
  await userEvent.click(screen.getByRole("button", { name: "Afficher le dossier" }));
  await userEvent.click(await screen.findByRole("button", { name: /Reporter dans la fiche/ }));
  expect((await screen.findByRole("status")).textContent).toBe(text);
});

it("no box for what can no longer be written, and the reason", async () => {
  m.readDossierReviewAction.mockResolvedValue({
    ok: true,
    data: {
      submissionId: "s1",
      submittedAt: new Date("2026-12-01T10:00:00.000Z"),
      leftOut: LEFT_OUT,
      attachments: [],
      rows: [
        {
          key: "city",
          group: "Naissance et adresse",
          label: "Ville",
          current: null,
          proposed: "Villefictive",
          differs: true,
          defaultChecked: false,
          reportable: false,
          target: "sensitive",
        },
      ],
    },
  });
  render(<DossierReview personId="p1" />);
  await userEvent.click(screen.getByRole("button", { name: "Afficher le dossier" }));
  const row = await screen.findByTestId("review-city");
  expect(row).toHaveTextContent("Villefictive");
  expect(row).toHaveTextContent("Non reporté");
  expect(row).not.toHaveTextContent("Identique");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.getByText(LEFT_OUT)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Reporter dans la fiche/ })).toBeDisabled();
});
