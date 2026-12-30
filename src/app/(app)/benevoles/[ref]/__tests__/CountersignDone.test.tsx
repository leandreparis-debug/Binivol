import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { MAIL_NOT_SENT } from "@/lib/mailTexts";
import { Countersign, CountersignDone } from "../dossier/contresigner/Countersign";

vi.mock("@fontsource/caveat/400.css", () => ({}));
vi.mock("../dossierActions", () => ({ countersignAction: vi.fn() }));

beforeEach(() => {
  // Not implemented by jsdom.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

it("the button promises no e-mail", () => {
  render(
    <Countersign personId="p_1" personRef="P-00001" actorName="Maé Démo" defaultQuality="DLUS" />,
  );
  expect(screen.getByTestId("signature-validate")).toHaveTextContent(/^Contresigner$/);
});

it("opens the document to read in its own tab: no frame, which the browser refuses here", () => {
  const { container } = render(
    <Countersign personId="p_1" personRef="P-00001" actorName="Maé Démo" defaultQuality="DLUS" />,
  );
  const link = screen.getByRole("link", { name: /^Lire la charte \(PDF\)/ });
  expect(link).toHaveAttribute("href", "/benevoles/P-00001/dossier/apercu/charte");
  expect(link).toHaveAttribute("target", "_blank");
  expect(container.querySelector("iframe")).toBeNull();
});

it("nothing left: says so, and gives every document", () => {
  render(<CountersignDone personRef="P-00001" mailSent={false} mailError={MAIL_NOT_SENT} />);
  expect(screen.getByRole("alert")).toHaveTextContent(MAIL_NOT_SENT);
  expect(screen.getByRole("link", { name: "Voir les documents" })).toBeVisible();
  for (const [name, key] of [
    ["Règlement du bénévolat", "reglement"],
    ["Code de conduite", "conduite"],
  ]) {
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      `/benevoles/P-00001/dossier/apercu/${String(key)}`,
    );
  }
});

it("sent: says so", () => {
  render(<CountersignDone personRef="P-00001" mailSent mailError={null} />);
  expect(screen.getByRole("status")).toHaveTextContent("est parti");
});
