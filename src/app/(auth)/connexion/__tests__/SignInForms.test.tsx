import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { passwordSignInAction } from "../actions";
import { PasswordSignInForm } from "../SignInForms";

vi.mock("../actions", () => ({ passwordSignInAction: vi.fn(), demoSignInAction: vi.fn() }));

it("a refusal keeps the identifier, empties the password and gives it the focus", async () => {
  vi.mocked(passwordSignInAction).mockResolvedValue({
    ok: false,
    code: "SIGN_IN_DENIED",
    error: "Identifiant ou mot de passe incorrect.",
  });
  render(<PasswordSignInForm />);
  const username = screen.getByLabelText(/^Identifiant/);
  const password = screen.getByLabelText(/^Mot de passe/);
  expect(username).toHaveAttribute("autocomplete", "username");
  await userEvent.type(username, "camille.fictif");
  await userEvent.type(password, "phrase fictive");
  await userEvent.click(screen.getByRole("button", { name: "Se connecter" }));
  expect(await screen.findByTestId("signin-error")).toHaveTextContent(
    "Identifiant ou mot de passe incorrect.",
  );
  expect(passwordSignInAction).toHaveBeenCalledExactlyOnceWith({
    username: "camille.fictif",
    password: "phrase fictive",
  });
  expect(username).toHaveValue("camille.fictif");
  expect(password).toHaveValue("");
  expect(password).toHaveFocus();
});
