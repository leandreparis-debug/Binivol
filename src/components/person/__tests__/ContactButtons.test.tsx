import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContactButtons, ContactValue } from "../ContactButtons";

const LONG = "prenom-compose.nom-de-famille-tres-long@delegation-fictive.exemple.test";

afterEach(() => {
  vi.restoreAllMocks();
});

/** `userEvent.setup()` installs a clipboard that works; `refused` makes it fail. */
function setup(ui: React.ReactElement, { refused = false } = {}) {
  const user = userEvent.setup();
  if (refused) vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("refused"));
  return { user, ...render(ui) };
}

describe("ContactButtons", () => {
  it("on a phone: links that call and write, named after the person", () => {
    setup(<ContactButtons name="Anne Exemple" phone="0639980011" email="anne@exemple.test" />);
    const call = screen.getByRole("link", { name: "Appeler Anne Exemple" });
    expect(call).toHaveAttribute("href", "tel:+33639980011");
    expect(call).toHaveTextContent("Appeler");
    const write = screen.getByRole("link", { name: "Écrire à Anne Exemple" });
    expect(write).toHaveAttribute("href", "mailto:anne@exemple.test");
    for (const link of [call, write])
      expect(link).toHaveClass("hidden", "pointer-coarse:inline-flex");
  });

  it("on a computer: the number in large type, and copied as it is shown", async () => {
    const { user } = setup(<ContactButtons name="Anne Exemple" phone="0639980011" email={null} />);
    const button = screen.getByRole("button", { name: "Téléphone, Anne Exemple" });
    expect(button).toHaveClass("pointer-coarse:hidden");
    await user.click(button);
    const dialog = screen.getByRole("dialog", { name: "Téléphone" });
    expect(dialog).toHaveAccessibleDescription("Anne Exemple");
    expect(within(dialog).getByText("06 39 98 00 11")).toHaveClass("select-all");
    await user.click(within(dialog).getByRole("button", { name: "Copier le numéro" }));
    expect(await within(dialog).findByRole("button", { name: "Copié" })).toBeVisible();
    expect(await navigator.clipboard.readText()).toBe("06 39 98 00 11");
  });

  it("says what to do when the browser refuses the copy, and starts afresh next time", async () => {
    const { user } = setup(
      <ContactButtons name="Anne Exemple" phone={null} email="anne@exemple.test" />,
      { refused: true },
    );
    const open = screen.getByRole("button", { name: "E-mail, Anne Exemple" });
    await user.click(open);
    await user.click(screen.getByRole("button", { name: "Copier l'e-mail" }));
    const message = "La copie est bloquée ici. Sélectionne le texte, puis copie-le.";
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Copié" })).toBeNull();
    // Already selected: Ctrl+C or Cmd+C is enough.
    expect(window.getSelection()?.toString()).toBe("anne@exemple.test");
    await user.keyboard("{Escape}");
    expect(open).toHaveFocus();
    await user.click(open);
    expect(screen.queryByText(message)).toBeNull();
  });

  it("wraps a number kept as it was written", async () => {
    const written = "0033639980011poste4567890123456789";
    const { user } = setup(<ContactButtons name="Anne Exemple" phone={written} email={null} />);
    await user.click(screen.getByRole("button", { name: "Téléphone, Anne Exemple" }));
    expect(screen.getByText(written)).toHaveClass("wrap-anywhere");
  });

  it("wraps a long address instead of cutting it", async () => {
    const { user } = setup(<ContactButtons name="Anne Exemple" phone={null} email={LONG} />);
    await user.click(screen.getByRole("button", { name: "E-mail, Anne Exemple" }));
    const value = screen.getByText(LONG);
    expect(value).toHaveClass("wrap-anywhere");
    expect(value).not.toHaveClass("truncate");
  });

  it("shows nothing for a missing value", () => {
    const { container, rerender } = setup(
      <ContactButtons name="Anne Exemple" phone={null} email="anne@exemple.test" />,
    );
    expect(screen.queryByRole("link", { name: /Appeler/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Téléphone/ })).toBeNull();
    rerender(<ContactButtons name="Anne Exemple" phone={null} email={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("ContactValue", () => {
  it("is one line of a list: the value calls on a phone, opens large on a computer", async () => {
    const { user } = setup(
      <dl>
        <ContactValue kind="phone" label="Téléphone professionnel" value="0139980011" />
      </dl>,
    );
    expect(screen.getByRole("term")).toHaveTextContent("Téléphone professionnel");
    expect(screen.getByRole("link", { name: "01 39 98 00 11" })).toHaveAttribute(
      "href",
      "tel:+33139980011",
    );
    await user.click(screen.getByRole("button", { name: "01 39 98 00 11" }));
    const dialog = screen.getByRole("dialog", { name: "Téléphone professionnel" });
    expect(within(dialog).getByRole("button", { name: "Copier le numéro" })).toBeVisible();
  });

  it("writes to an address", () => {
    setup(
      <dl>
        <ContactValue kind="email" label="E-mail Croix-Rouge" value={LONG} />
      </dl>,
    );
    expect(screen.getByRole("link", { name: LONG })).toHaveAttribute("href", `mailto:${LONG}`);
    expect(screen.getByRole("button", { name: LONG })).toHaveClass("wrap-anywhere");
  });
});
