import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DossierSubmitted } from "@/components/dossier/DossierForm";
import type { SigningState } from "@/server/dossier/signing";
import { SigningFlow } from "./SigningFlow";

// The pad loads font styles, and none of these screens shows it.
vi.mock("./SignaturePad", () => ({ SignaturePad: () => null }));

/** The guardian of a minor signs last: these screens must not treat her as the candidate. */
const CANDIDATE_ONLY =
  /\b(ton|ta) (dossier|signature|représentant)|\btes documents|tu recevras|te seront/i;

const state = (next: "PARENT" | null) =>
  ({
    next,
    nextSigner: next ? { fullName: "Dominique Exemple" } : null,
    documents: [{ key: "charte", label: "Charte" }],
  }) as unknown as SigningState;

const show = (next: "PARENT" | null) =>
  render(<SigningFlow initial={state(next)} actions={{ sign: vi.fn() }} previewBase="/apercu/" />);

describe("screens the legal guardian reads", () => {
  it("overview, at her turn", () => {
    const { container } = show("PARENT");
    expect(screen.getByTestId("signing-title")).toHaveTextContent("Au tour du représentant légal");
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
  });

  it("end of the signature", () => {
    const { container } = show(null);
    expect(container.textContent).toContain("Merci ! Le dossier est signé.");
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
  });

  it("page of a link already used", () => {
    const { container } = render(<DossierSubmitted signed />);
    expect(screen.getByTestId("dossier-step-title")).toHaveTextContent("Le dossier est signé");
    expect(container.textContent).not.toMatch(CANDIDATE_ONLY);
  });
});
