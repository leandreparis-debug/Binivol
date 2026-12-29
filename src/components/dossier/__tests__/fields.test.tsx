import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AddressSuggestion } from "@/lib/geo";
import { AddressCombobox } from "../AddressCombobox";
import { STEP_FIELDS } from "../config";
import { AttachmentField, ChoiceGroup, DeclaredField, YesNo } from "../fields";

describe("ChoiceGroup", () => {
  it("shows the chosen answer in black on the action green, ringed in ink", () => {
    render(
      <ChoiceGroup
        legend="Un traitement ?"
        name="t"
        value="yes"
        options={[
          { value: "yes", label: "Oui" },
          { value: "no", label: "Non" },
        ]}
        onChange={vi.fn()}
        error="Choisis une réponse"
      />,
    );
    expect(screen.getByText("Oui")).toHaveClass("bg-action", "text-ink", "border-ink");
    expect(screen.getByText("Non")).toHaveClass("bg-band", "border-transparent");
    expect(screen.getByRole("radio", { name: "Oui" })).toBeChecked();
    expect(screen.getByText("Choisis une réponse")).toHaveClass("bg-danger-soft", "text-ink");
  });

  it("is announced as required, with its error, without interrupting", () => {
    render(
      <ChoiceGroup
        legend="Cette personne est"
        name="q"
        value={undefined}
        options={[{ value: "a", label: "Mère" }]}
        onChange={vi.fn()}
        required
        error="Choisis une réponse"
      />,
    );
    const group = screen.getByRole("radiogroup", { name: /Cette personne est/ });
    expect(group).toBeRequired();
    expect(group).toBeInvalid();
    expect(group).toHaveAccessibleDescription("Choisis une réponse");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

it.each(["Pays de naissance", "Pays de résidence"])(
  "%s: an empty field looks empty, the example is under it",
  (label) => {
    const def = Object.values(STEP_FIELDS)
      .flat()
      .find((f) => f.label === label);
    if (!def) throw new Error(label);
    render(<DeclaredField def={def} draft={{}} onChange={vi.fn()} today="2026-12-29" />);
    const field = screen.getByRole("textbox", { name: new RegExp(label) });
    expect(field).not.toHaveAttribute("placeholder");
    expect(field).toHaveAccessibleDescription("Par exemple : France.");
  },
);

describe("YesNo", () => {
  it("is marked as required unless told otherwise", () => {
    const { rerender } = render(
      <YesNo legend="Déjà ?" name="q" value={undefined} onChange={vi.fn()} />,
    );
    expect(screen.getByText("Déjà ?")).toHaveTextContent("Déjà ? *");
    rerender(
      <YesNo legend="Déjà ?" name="q" value={undefined} onChange={vi.fn()} required={false} />,
    );
    expect(screen.getByText("Déjà ?")).not.toHaveTextContent("*");
  });
});

describe("AttachmentField", () => {
  const file = { id: "a1", kind: "PARENTAL_AUTH", fileName: "autorisation.jpg", sizeBytes: 2048 };
  const show = (props: Partial<React.ComponentProps<typeof AttachmentField>> = {}) => {
    const onAdd = vi.fn();
    const onRemove = vi.fn(() => Promise.resolve<string | null>(null));
    render(
      <AttachmentField
        kind="PARENTAL_AUTH"
        required
        hint="Une photo suffit."
        enabled
        files={[]}
        onAdd={onAdd}
        onRemove={onRemove}
        {...props}
      />,
    );
    return { onAdd, onRemove };
  };
  const input = () => screen.getByLabelText<HTMLInputElement>("Fichier : Autorisation parentale");

  it("sends the file as soon as it is chosen", async () => {
    const { onAdd } = show();
    const photo = new File(["x"], "photo.jpg", { type: "image/jpeg" });
    await userEvent.upload(input(), photo);
    expect(onAdd).toHaveBeenCalledWith("PARENTAL_AUTH", photo);
  });

  it("says which file failed, and why", () => {
    show({ upload: { status: "failed", fileName: "photo.jpg", message: "Fichier trop lourd." } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "« photo.jpg » n'a pas été envoyé. Fichier trop lourd.",
    );
    expect(screen.getByRole("button", { name: /Ajouter/ })).toBeEnabled();
  });

  it("a missing file is described on its button, without an alert", () => {
    show({ error: "L'autorisation est obligatoire." });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ajouter/ })).toHaveAccessibleDescription(
      "L'autorisation est obligatoire.",
    );
  });

  it("removes a file", async () => {
    const { onRemove } = show({ files: [file] });
    await userEvent.click(screen.getByRole("button", { name: "Retirer autorisation.jpg" }));
    expect(onRemove).toHaveBeenCalledWith("a1");
  });

  it("says so when files cannot be sent", () => {
    show({ enabled: false });
    expect(screen.getByRole("status")).toHaveTextContent("n'est pas disponible");
    expect(screen.getByRole("button", { name: /Ajouter/ })).toBeDisabled();
  });
});

it("suggestions that arrive once the field is left do not cover the next one", async () => {
  const answers: ((items: AddressSuggestion[]) => void)[] = [];
  const suggest = vi.fn(
    () =>
      new Promise<AddressSuggestion[]>((resolve) => {
        answers.push(resolve);
      }),
  );
  function Fields() {
    const [value, setValue] = useState("");
    return (
      <>
        <AddressCombobox
          id="street"
          kind="address"
          value={value}
          maxLength={100}
          onChange={setValue}
          onPick={vi.fn()}
          suggest={suggest}
        />
        <input aria-label="Suivant" />
      </>
    );
  }
  render(<Fields />);
  const street = screen.getByRole("combobox");
  await userEvent.type(street, "1 rue");
  await vi.waitFor(() => {
    expect(suggest).toHaveBeenCalled();
  });
  await userEvent.click(screen.getByLabelText("Suivant"));
  await act(async () => {
    for (const answer of answers) {
      answer([
        {
          label: "1 rue des Exemples",
          street: "1 rue des Exemples",
          postalCode: "78000",
          city: "Versailles",
          country: "France",
        },
      ]);
    }
    await Promise.resolve();
  });
  expect(street).toHaveAttribute("aria-expanded", "false");
});
