import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { JournalCard } from "../JournalCard";

const { addCommentAction, archiveCommentAction } = vi.hoisted(() => ({
  addCommentAction: vi.fn(),
  archiveCommentAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}));
vi.mock("../journalActions", () => ({ addCommentAction, archiveCommentAction }));

const entry = {
  id: "c1",
  author: "Sofia Lambert",
  at: new Date("2026-01-14T10:00:00.000Z"),
  body: "Première ligne\n<b>Deuxième</b>",
};
const field = () => screen.getByRole("textbox", { name: /Ajouter un commentaire/ });
const add = () => screen.getByRole("button", { name: "Ajouter" });

beforeEach(() => {
  vi.clearAllMocks();
});

it("shows the note apart, then who wrote what and when, as plain text", () => {
  render(<JournalCard personId="p1" note="Note fictive" entries={[entry]} total={1} />);
  expect(screen.getByRole("heading", { name: "Note de la fiche" })).toBeInTheDocument();
  expect(screen.getByText("Note fictive")).toBeInTheDocument();
  const line = within(screen.getByRole("listitem"));
  expect(line.getByText("Sofia Lambert, 14 janvier 2026")).toBeInTheDocument();
  expect(line.getByText(/<b>Deuxième<\/b>/)).toHaveClass("whitespace-pre-line");
});

it("nothing yet, and what must not be written", () => {
  render(<JournalCard personId="p1" note={null} entries={[]} total={0} />);
  expect(screen.getByText("Aucun commentaire pour l'instant.")).toBeInTheDocument();
  expect(screen.queryByText("Note de la fiche")).toBeNull();
  expect(field()).toHaveAccessibleDescription(
    /Pas d'information de santé ni de casier judiciaire\. N'écris pas le nom d'une autre personne\./,
  );
});

it("says when older comments are not shown", () => {
  render(<JournalCard personId="p1" note={null} entries={[entry]} total={3} />);
  expect(screen.getByText("Le dernier sur 3 commentaires.")).toBeInTheDocument();
});

it("« Voir plus » only when some are missing; the focus goes to the first one added", () => {
  const card = (entries: (typeof entry)[]) => (
    <JournalCard personId="p1" note={null} entries={entries} total={2} moreHref="/tout" />
  );
  const { rerender } = render(card([entry]));
  const more = screen.getByRole("link", { name: "Voir plus" });
  expect(more).toHaveAttribute("href", "/tout");
  more.addEventListener("click", (event) => {
    event.preventDefault();
  });
  fireEvent.click(more);
  rerender(card([entry, { ...entry, id: "c0", body: "Le plus ancien" }]));
  expect(screen.queryByRole("link", { name: "Voir plus" })).toBeNull();
  expect(screen.getAllByRole("listitem")[1]?.firstElementChild).toHaveFocus();
});

it("the line between two comments is straight: the rounded focus target is inside", () => {
  render(<JournalCard personId="p1" note={null} entries={[entry]} total={1} />);
  const line = screen.getByRole("listitem");
  expect(line).not.toHaveClass("rounded-inner");
  expect(line).not.toHaveAttribute("tabindex");
  expect(line.firstElementChild).toHaveClass("rounded-inner", "focus-ring");
  expect(line.firstElementChild).toHaveAttribute("tabindex", "-1");
});

it("the reports of the follow-up points are elsewhere", () => {
  render(<JournalCard personId="p1" note={null} entries={[]} total={0} followUpHref="/suivi" />);
  expect(screen.getByRole("link", { name: "Voir les points de suivi" })).toHaveAttribute(
    "href",
    "/suivi",
  );
});

it("a double click sends the comment once", async () => {
  let answer: (value: unknown) => void = () => undefined;
  addCommentAction.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  render(<JournalCard personId="p1" note={null} entries={[]} total={0} />);
  await userEvent.type(field(), "Une fois");
  await userEvent.dblClick(add());
  expect(addCommentAction).toHaveBeenCalledOnce();
  answer({ ok: true, data: { id: "c2" } });
  await waitFor(() => {
    expect(field()).toHaveValue("");
  });
});

it("adds a comment, then empties the field", async () => {
  addCommentAction.mockResolvedValue({ ok: true, data: { id: "c2" } });
  render(<JournalCard personId="p1" note={null} entries={[]} total={0} />);
  await userEvent.type(field(), "Très motivée");
  await userEvent.click(add());
  expect(addCommentAction).toHaveBeenCalledWith({ personId: "p1", body: "Très motivée" });
  await waitFor(() => {
    expect(field()).toHaveValue("");
  });
});

it("after a refusal, the text stays and the field has the focus", async () => {
  addCommentAction.mockResolvedValue({
    ok: false,
    error: "Certaines valeurs sont invalides.",
    fieldErrors: { body: ["2 000 caractères au plus."] },
  });
  render(<JournalCard personId="p1" note={null} entries={[]} total={0} />);
  await userEvent.type(field(), "Trop long");
  await userEvent.click(add());
  expect(await screen.findByText("2 000 caractères au plus.")).toBeInTheDocument();
  expect(field()).toHaveValue("Trop long");
  await waitFor(() => {
    expect(field()).toHaveFocus();
  });
});

it("asks before taking a comment off", async () => {
  archiveCommentAction.mockResolvedValue({ ok: true, data: null });
  render(<JournalCard personId="p1" note={null} entries={[entry]} total={1} />);
  await userEvent.click(
    screen.getByRole("button", { name: "Retirer le commentaire du 14 janvier 2026" }),
  );
  const dialog = within(screen.getByRole("dialog", { name: "Retirer ce commentaire ?" }));
  expect(
    dialog.getByText(
      "Il disparaît du journal. Son texte reste dans l'export des données de la personne.",
    ),
  ).toBeInTheDocument();
  expect(archiveCommentAction).not.toHaveBeenCalled();
  await userEvent.click(dialog.getByRole("button", { name: "Retirer" }));
  expect(archiveCommentAction).toHaveBeenCalledWith({ commentId: "c1" });
});
