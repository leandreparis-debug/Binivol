import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { PersonNote } from "../PersonNote";

const { saveNoteAction, refresh } = vi.hoisted(() => ({
  saveNoteAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../journalActions", () => ({ saveNoteAction }));

const NOTE = "Appeler le soir\nPréfère les postes courts";
const change = { by: "Sofia Lambert", at: new Date("2026-01-14T10:00:00.000Z") };
const field = () => screen.getByRole("textbox", { name: "Note de la fiche" });
const edit = () => screen.getByRole("button", { name: "Modifier la note" });
const save = () => screen.getByRole("button", { name: "Enregistrer" });
const shown = () => screen.getByText(/Préfère les postes courts/);

beforeEach(() => {
  vi.clearAllMocks();
  saveNoteAction.mockImplementation(({ note }: { note: string }) =>
    Promise.resolve({ ok: true, data: { status: "saved", note: note.trim() || null } }),
  );
});

it("shows the note as plain text, who changed it last and when", () => {
  render(<PersonNote personId="p1" note={NOTE} change={change} />);
  expect(shown()).toHaveClass("whitespace-pre-line");
  expect(screen.getByText("Modifiée par Sofia Lambert le 14 janvier 2026")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("a note nobody changed here has no author", () => {
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  expect(screen.queryByText(/Modifiée/)).toBeNull();
});

it("empty: only « Ajouter une note », even when somebody removed the last one", async () => {
  render(<PersonNote personId="p1" note={null} change={change} />);
  expect(screen.queryByText(/Modifiée/)).toBeNull();
  expect(screen.queryByRole("heading")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Ajouter une note" }));
  expect(field()).toHaveFocus();
  expect(field()).toHaveAccessibleDescription(
    /Pas d'information de santé ni de casier judiciaire\. N'écris pas le nom d'une autre personne\./,
  );
});

it("a click on the text opens the field in place, but not a selection of the text", async () => {
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  const selection = vi
    .spyOn(window, "getSelection")
    .mockReturnValue({ isCollapsed: false } as Selection);
  fireEvent.click(shown());
  expect(screen.queryByRole("textbox")).toBeNull();
  selection.mockRestore();
  await userEvent.click(shown());
  expect(field()).toHaveValue(NOTE);
  expect(field()).toHaveFocus();
});

it("saves with what was on screen, then gives the focus back", async () => {
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  await userEvent.click(edit());
  await userEvent.clear(field());
  await userEvent.type(field(), "Nouvelle note");
  await userEvent.click(save());
  expect(saveNoteAction).toHaveBeenCalledExactlyOnceWith({
    personId: "p1",
    note: "Nouvelle note",
    seen: NOTE,
  });
  await waitFor(() => {
    expect(edit()).toHaveFocus();
  });
});

it.each(["{Control>}{Enter}{/Control}", "{Meta>}{Enter}{/Meta}"])("%s saves", async (keys) => {
  render(<PersonNote personId="p1" note={null} change={null} />);
  await userEvent.click(screen.getByRole("button", { name: "Ajouter une note" }));
  await userEvent.type(field(), `Au clavier${keys}`);
  expect(saveNoteAction).toHaveBeenCalledWith({ personId: "p1", note: "Au clavier", seen: null });
});

it.each([
  ["the first note", null, "Première note", "Modifier la note"],
  ["a removed note", NOTE, null, "Ajouter une note"],
])(
  "%s arrives after the field closed: the focus is on the new button",
  async (_, before, after, name) => {
    const { rerender } = render(<PersonNote personId="p1" note={before} change={null} />);
    await userEvent.click(screen.getByRole("button", { name: /^(Ajouter une|Modifier la) note$/ }));
    await userEvent.clear(field());
    if (after) await userEvent.type(field(), after);
    await userEvent.click(save());
    await waitFor(() => {
      expect(screen.queryByRole("textbox")).toBeNull();
    });
    rerender(<PersonNote personId="p1" note={after} change={change} />);
    expect(screen.getByRole("button", { name })).toHaveFocus();
    // Only once: a later change by somebody else never takes the focus.
    (document.activeElement as HTMLElement).blur();
    rerender(<PersonNote personId="p1" note={before} change={change} />);
    expect(document.body).toHaveFocus();
  },
);

const LEAVE = [
  ["Escape", () => userEvent.keyboard("{Escape}")],
  ["« Annuler »", () => userEvent.click(screen.getByRole("button", { name: "Annuler" }))],
] as const;
const question = () => screen.queryByRole("group", { name: "Ton texte n'est pas enregistré." });

it.each(LEAVE)("%s closes an unchanged note at once", async (_, leave) => {
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  await userEvent.click(edit());
  await leave();
  expect(edit()).toHaveFocus();
  expect(shown()).toBeInTheDocument();
});

it.each(LEAVE)("%s asks before dropping a changed text", async (_, leave) => {
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  await userEvent.click(edit());
  await userEvent.type(field(), " et plus");
  await leave();
  expect(question()).toBeInTheDocument();
  const goOn = screen.getByRole("button", { name: "Continuer à écrire" });
  expect(goOn).toHaveFocus();
  await userEvent.click(goOn);
  expect(question()).toBeNull();
  expect(field()).toHaveFocus();
  expect(field()).toHaveValue(`${NOTE} et plus`);
  await leave();
  // A second Escape is a slip, never an answer that drops the text.
  await userEvent.keyboard("{Escape}");
  expect(field()).toHaveValue(`${NOTE} et plus`);
  expect(question()).toBeNull();
  await leave();
  await userEvent.click(screen.getByRole("button", { name: "Effacer mon texte" }));
  expect(edit()).toHaveFocus();
  expect(shown()).toBeInTheDocument();
  await userEvent.click(edit());
  expect(field()).toHaveValue(NOTE);
  expect(saveNoteAction).not.toHaveBeenCalled();
});

it("what is typed during the saving stays in the field, and can be saved next", async () => {
  let answer: (result: unknown) => void = () => undefined;
  saveNoteAction.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  await userEvent.click(edit());
  await userEvent.clear(field());
  await userEvent.type(field(), "Début ");
  await userEvent.click(save());
  await userEvent.type(field(), "et suite");
  answer({ ok: true, data: { status: "saved", note: "Début" } });
  expect(await screen.findByText(/La fin de ton texte n'est pas encore enregistrée/)).toBeVisible();
  expect(field()).toHaveValue("Début et suite");
  await userEvent.click(save());
  // What the server holds, not what was typed.
  expect(saveNoteAction).toHaveBeenLastCalledWith({
    personId: "p1",
    note: "Début et suite",
    seen: "Début",
  });
  await waitFor(() => {
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

it("an unchanged note, even longer than the limit, is closed without being sent", async () => {
  render(<PersonNote personId="p1" note={"x".repeat(900)} change={null} />);
  await userEvent.click(edit());
  await userEvent.click(save());
  expect(saveNoteAction).not.toHaveBeenCalled();
  expect(edit()).toHaveFocus();
});

it("a refusal keeps the text", async () => {
  saveNoteAction.mockResolvedValue({
    ok: false,
    error: "Certaines valeurs sont invalides.",
    fieldErrors: { note: ["500 caractères au plus. Il y en a 612."] },
  });
  render(<PersonNote personId="p1" note={null} change={null} />);
  await userEvent.click(screen.getByRole("button", { name: "Ajouter une note" }));
  await userEvent.type(field(), "Trop long");
  await userEvent.click(save());
  expect(await screen.findByText("500 caractères au plus. Il y en a 612.")).toBeInTheDocument();
  expect(field()).toHaveValue("Trop long");
  await waitFor(() => {
    expect(field()).toHaveFocus();
  });
});

it("somebody else changed it: her note is shown, the text typed stays, saving again replaces it", async () => {
  saveNoteAction.mockResolvedValueOnce({
    ok: true,
    data: { status: "changed", note: "Note de Basile", by: "Basile Fictif" },
  });
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  await userEvent.click(edit());
  await userEvent.clear(field());
  await userEvent.type(field(), "La mienne");
  await userEvent.click(save());
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Basile Fictif a changé la note pendant que tu écrivais.");
  expect(alert).toHaveTextContent("Note de Basile");
  expect(field()).toHaveValue("La mienne");
  await userEvent.click(save());
  expect(saveNoteAction).toHaveBeenLastCalledWith({
    personId: "p1",
    note: "La mienne",
    seen: "Note de Basile",
  });
});

it("somebody else removed it", async () => {
  saveNoteAction.mockResolvedValueOnce({
    ok: true,
    data: { status: "changed", note: null, by: null },
  });
  render(<PersonNote personId="p1" note={NOTE} change={null} />);
  await userEvent.click(edit());
  await userEvent.type(field(), "!");
  await userEvent.click(save());
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "La note a été retirée pendant que tu écrivais.",
  );
});
