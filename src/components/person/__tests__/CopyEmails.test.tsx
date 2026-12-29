import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyEmails } from "../CopyEmails";

afterEach(() => {
  vi.restoreAllMocks();
});

const button = () => screen.getByRole("button", { name: "Copier les e-mails" });

describe("CopyEmails", () => {
  it("copies the addresses separated by « ; » and says how many", async () => {
    const user = userEvent.setup();
    render(<CopyEmails emails={["anne@exemple.test", "paul@exemple.test"]} />);
    await user.click(button());
    expect(await screen.findByText("2 e-mails copiés.")).toBeVisible();
    expect(await navigator.clipboard.readText()).toBe("anne@exemple.test;paul@exemple.test");
  });

  it("forgets the confirmation when the addresses change", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<CopyEmails emails={["anne@exemple.test"]} />);
    await user.click(button());
    expect(await screen.findByText("1 e-mail copié.")).toBeVisible();
    rerender(<CopyEmails emails={["paul@exemple.test"]} />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("says that the browser refuses the copy", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("refused"));
    render(<CopyEmails emails={["anne@exemple.test"]} />);
    await user.click(button());
    expect(await screen.findByText(/La copie est bloquée ici/)).toBeVisible();
  });

  it("is off without any address", () => {
    render(<CopyEmails emails={[]} />);
    expect(button()).toBeDisabled();
  });
});
