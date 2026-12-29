import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { CallBackPerson } from "@/server/services/callBacks";
import { CallBackList } from "../CallBackList";

const { planFollowUpAction, refresh } = vi.hoisted(() => ({
  planFollowUpAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("../../[ref]/followUpActions", () => ({ planFollowUpAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), unstable_rethrow: vi.fn() }));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const today = day("2026-11-06");
const noe: CallBackPerson = {
  id: "p1",
  ref: "P-00001",
  name: "Noé Garnier",
  phone: "0639980069",
  email: null,
  status: "ACTIVE",
  pauseUntil: null,
  lastMission: null,
  lastFollowUp: null,
  openPoint: null,
};
type Props = Partial<React.ComponentProps<typeof CallBackList>>;
const show = (props: Props = {}) => {
  const list = (more: Props) => (
    <CallBackList
      months={3}
      countingSince={day("2026-01-04")}
      startsOn={day("2026-04-04")}
      people={[noe]}
      today={today}
      canChange
      showAll={false}
      allHref="/tout"
      {...more}
    />
  );
  const view = render(list(props));
  return {
    update: (next: Props) => {
      view.rerender(list(next));
    },
  };
};
const open = async () => {
  await userEvent.click(
    screen.getByRole("button", { name: "Planifier un point avec Noé Garnier" }),
  );
  return within(screen.getByRole("dialog", { name: "Noé Garnier" }));
};

beforeEach(() => {
  vi.clearAllMocks();
  planFollowUpAction.mockResolvedValue({ ok: true, data: { id: "f1", moved: false } });
});

it("says why each person is there, and how to reach her", () => {
  show({
    people: [
      noe,
      { ...noe, id: "p2", name: "Alexanne Boyer", lastMission: day("2026-07-12") },
      { ...noe, id: "p3", name: "Tristan Vidal", status: "PAUSED", pauseUntil: day("2026-11-15") },
      { ...noe, id: "p4", name: "Anne Adam", status: "PAUSED", lastMission: day("2025-07-12") },
    ],
  });
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("Aucune mission depuis son arrivée");
  expect(rows[1]).toHaveTextContent("Dernière mission le 12 juillet");
  expect(rows[2]).toHaveTextContent("En pause, retour prévu le 15 novembre");
  expect(rows[3]).toHaveTextContent("En pause, sans date de retour");
  const first = within(screen.getAllByRole("listitem")[0] ?? document.body);
  expect(first.getByRole("link", { name: "Noé Garnier" })).toHaveAttribute(
    "href",
    "/benevoles/P-00001?onglet=activite#suivi",
  );
  expect(first.getByRole("button", { name: "Téléphone, Noé Garnier" })).toBeInTheDocument();
  expect(first.queryByRole("button", { name: /E-mail/ })).toBeNull();
});

it("« Planifier » shows the date first, in a week, and records nothing before", async () => {
  show();
  const dialog = await open();
  const date = dialog.getByLabelText(/Date du point/);
  expect(date).toHaveValue("2026-11-13");
  expect(date).toHaveAttribute("min", "2026-11-06");
  expect(date).toHaveAccessibleDescription("Vendredi 13 novembre");
  expect(planFollowUpAction).not.toHaveBeenCalled();
  await userEvent.click(dialog.getByRole("button", { name: "Planifier le point" }));
  expect(planFollowUpAction).toHaveBeenCalledExactlyOnceWith({
    personId: "p1",
    date: "2026-11-13",
    seenDate: "",
  });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Point prévu vendredi 13 novembre avec Noé Garnier",
  );
  expect(screen.getByRole("region", { name: "À relancer" })).toHaveFocus();
});

it("another date can be chosen; a point already planned far ahead is moved", async () => {
  show({ people: [{ ...noe, openPoint: day("2027-03-12") }] });
  const dialog = await open();
  expect(
    dialog.getByText("Un point est déjà prévu le 12 mars 2027. Il prendra cette date."),
  ).toBeInTheDocument();
  const date = dialog.getByLabelText(/Date du point/);
  await userEvent.clear(date);
  await userEvent.type(date, "2026-11-20");
  await userEvent.click(dialog.getByRole("button", { name: "Planifier le point" }));
  expect(planFollowUpAction).toHaveBeenCalledWith({
    personId: "p1",
    date: "2026-11-20",
    seenDate: "2027-03-12",
  });
});

it("a refusal keeps the date typed", async () => {
  const error = "Le point a changé. Recharge la page.";
  planFollowUpAction.mockResolvedValue({ ok: false, error });
  show();
  const dialog = await open();
  const date = dialog.getByLabelText(/Date du point/);
  await userEvent.clear(date);
  await userEvent.type(date, "2026-11-20");
  await userEvent.click(dialog.getByRole("button", { name: "Planifier le point" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(error);
  expect(date).toHaveValue("2026-11-20");
  expect(dialog.getByRole("button", { name: "Recharger" })).toBeInTheDocument();
});

it("« Recharger » and she is gone from the list: the date stays, nothing can be saved", async () => {
  const error = "Le point a changé. Recharge la page.";
  planFollowUpAction.mockResolvedValue({ ok: false, error });
  const { update } = show();
  const dialog = await open();
  const date = dialog.getByLabelText(/Date du point/);
  await userEvent.clear(date);
  await userEvent.type(date, "2026-11-20");
  await userEvent.click(dialog.getByRole("button", { name: "Planifier le point" }));
  await userEvent.click(await dialog.findByRole("button", { name: "Recharger" }));
  update({ people: [] });
  expect(dialog.getByLabelText(/Date du point/)).toHaveValue("2026-11-20");
  expect(dialog.getByRole("alert")).toHaveTextContent("Cette personne n'est plus à relancer.");
  expect(dialog.getByRole("button", { name: "Planifier le point" })).toBeDisabled();
  expect(dialog.getByRole("link", { name: /^Ouvrir sa fiche/ })).toHaveAttribute(
    "href",
    "/benevoles/P-00001?onglet=activite#suivi",
  );
});

it("closed while saving: the late answer leaves the dialog opened since", async () => {
  let answer: (result: unknown) => void = () => undefined;
  planFollowUpAction.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  show({ people: [noe, { ...noe, id: "p2", name: "Anne Adam" }] });
  await userEvent.click((await open()).getByRole("button", { name: "Planifier le point" }));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "Planifier un point avec Anne Adam" }));
  const second = within(screen.getByRole("dialog", { name: "Anne Adam" }));
  const date = second.getByLabelText(/Date du point/);
  await userEvent.clear(date);
  await userEvent.type(date, "2026-11-20");
  answer({ ok: true, data: { id: "f1", moved: false } });
  expect(await screen.findByText(/^Point prévu .* avec Noé Garnier$/)).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Anne Adam" })).toBeInTheDocument();
  expect(second.getByLabelText(/Date du point/)).toHaveValue("2026-11-20");
});

it("20 people, then « Voir tout »", () => {
  const people = Array.from({ length: 21 }, (_, i) => ({ ...noe, id: `p${i}`, name: `Noé ${i}` }));
  const { update } = show({ people });
  expect(screen.getAllByRole("listitem")).toHaveLength(20);
  expect(screen.getByRole("link", { name: "Voir tout (21)" })).toHaveAttribute("href", "/tout");
  update({ people, showAll: true });
  expect(screen.getAllByRole("listitem")).toHaveLength(21);
  expect(screen.queryByRole("link", { name: /^Voir tout/ })).toBeNull();
  update({ people: people.slice(1) });
  expect(screen.getAllByRole("listitem")).toHaveLength(20);
  expect(screen.queryByRole("link", { name: /^Voir tout/ })).toBeNull();
});

it("says the delay, and where to change it", () => {
  show({ months: 5 });
  expect(screen.getByText(/Sans mission ni point depuis 5 mois\./)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /^Changer/ })).toHaveAttribute(
    "href",
    "/admin/parametres#param-CALL_BACK_MONTHS",
  );
});

it("nobody: says so", () => {
  show({ people: [] });
  expect(screen.getByText("Personne à relancer.")).toBeInTheDocument();
});

it("before the list starts: from which day, never « Personne à relancer »", () => {
  show({ people: [], countingSince: day("2027-01-04"), startsOn: day("2027-04-04") });
  expect(
    screen.getByText(
      "Binivole compte les missions depuis le 04/01/2027. Les personnes à relancer apparaîtront ici à partir du 04/04/2027.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText("Personne à relancer.")).toBeNull();
});

it("no mission noted yet: what to do", () => {
  show({ people: [], countingSince: null, startsOn: null });
  expect(screen.getByText("Note une première mission pour commencer.")).toBeInTheDocument();
  expect(screen.queryByText("Personne à relancer.")).toBeNull();
});
