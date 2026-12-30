import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { Field } from "../Field";
import { PasswordInput } from "../PasswordInput";

const show = () => {
  render(
    <form aria-label="Essai">
      <Field label="Mot de passe" required>
        <PasswordInput name="password" autoComplete="current-password" />
      </Field>
    </form>,
  );
  return screen.getByLabelText(/^Mot de passe/);
};

it("shows and hides what is typed, without sending the form nor losing the text", async () => {
  const input = show();
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "current-password");
  await userEvent.type(input, "phrase fictive");
  await userEvent.click(screen.getByRole("button", { name: "Afficher le mot de passe" }));
  expect(input).toHaveAttribute("type", "text");
  expect(input).toHaveValue("phrase fictive");
  const hide = screen.getByRole("button", { name: "Masquer le mot de passe" });
  expect(hide).toHaveAttribute("type", "button");
  await userEvent.click(hide);
  expect(input).toHaveAttribute("type", "password");
});

it("is hidden again when the form is sent, so that a password manager can save it", async () => {
  const input = show();
  await userEvent.click(screen.getByRole("button", { name: "Afficher le mot de passe" }));
  const form = screen.getByRole("form", { name: "Essai" });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
  });
  fireEvent.submit(form);
  expect(input).toHaveAttribute("type", "password");
});
