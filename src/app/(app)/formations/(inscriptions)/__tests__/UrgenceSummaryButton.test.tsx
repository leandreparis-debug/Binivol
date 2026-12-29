import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { sendUrgenceSummaryAction } from "../../actions";
import { UrgenceSummaryButton } from "../UrgenceSummaryButton";

vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("../../actions", () => ({ sendUrgenceSummaryAction: vi.fn() }));

it.each([
  [true, "status", /^Récapitulatif envoyé au pôle Urgence\.$/],
  [false, "alert", /^Aucun e-mail n'est parti\./],
])("says « envoyé » only when it left (%s)", async (sent, role, text) => {
  vi.mocked(sendUrgenceSummaryAction).mockResolvedValue({ ok: true, data: { sent, people: 3 } });
  render(<UrgenceSummaryButton codes={["TCAU"]} />);
  fireEvent.click(screen.getByRole("button", { name: "Récapitulatif TCAU" }));
  expect(await screen.findByRole(role)).toHaveTextContent(text);
});
