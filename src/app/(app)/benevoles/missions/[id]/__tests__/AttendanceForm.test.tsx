import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceLine } from "@/server/services/missions";
import { AttendanceForm } from "../AttendanceForm";

const actions = vi.hoisted(() => ({
  saveAttendanceAction: vi.fn(),
  removeFromMissionAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const line = (id: string, name: string, more: Partial<AttendanceLine> = {}): AttendanceLine => ({
  id,
  ref: `P-0000${id}`,
  name,
  personStatus: "ACTIVE",
  archived: false,
  canBePresent: true,
  state: "REGISTERED",
  role: "VOLUNTEER",
  minutes: null,
  ...more,
});
const three = () => [line("1", "Anne Démo"), line("2", "Basile Démo"), line("3", "Chloé Démo")];
/** A line sent by the form: loaded as registered, volunteer, without own hours. */
const change = (attendanceId: string, state: string, more = {}) => ({
  attendanceId,
  from: "REGISTERED",
  fromRole: "VOLUNTEER",
  fromMinutes: null,
  state,
  role: "VOLUNTEER",
  minutes: null,
  ...more,
});

const form = (lines: AttendanceLine[], confirmable = true) => (
  <AttendanceForm missionId="m1" durationMinutes={480} confirmable={confirmable} lines={lines} />
);
const attendance = (name: string) => within(screen.getByRole("radiogroup", { name }));
const choose = (name: string, state: "Présent" | "Absent") =>
  userEvent.click(attendance(name).getByRole("radio", { name: state }));
const toggleOptions = (name: string) =>
  userEvent.click(screen.getByRole("button", { name: `Heures ou rôle, ${name}` }));
const confirmButton = () => screen.queryByRole("button", { name: /^Confirmer/ });
const confirm = () => userEvent.click(screen.getByRole("button", { name: /^Confirmer/ }));
const sent = () =>
  (actions.saveAttendanceAction.mock.lastCall?.[0] as { lines: unknown[] } | undefined)?.lines;

beforeEach(() => {
  vi.clearAllMocks();
  actions.saveAttendanceAction.mockResolvedValue({ ok: true, data: { saved: 3 } });
  actions.removeFromMissionAction.mockResolvedValue({ ok: true, data: null });
});

describe("from the day of the mission", () => {
  it("confirms a full list with one absent in two taps", async () => {
    render(form(three()));
    expect(attendance("Anne Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
    expect(actions.saveAttendanceAction).not.toHaveBeenCalled();
    await choose("Basile Démo", "Absent");
    await confirm();
    expect(actions.saveAttendanceAction).toHaveBeenCalledExactlyOnceWith({
      missionId: "m1",
      lines: [change("1", "PRESENT"), change("2", "ABSENT"), change("3", "PRESENT")],
    });
    expect(screen.getByRole("status")).toHaveTextContent("Présences enregistrées.");
  });

  it("counts on the button follow the choices", async () => {
    render(form(three()));
    expect(confirmButton()).toHaveAccessibleName("Confirmer : 3 présents");
    await choose("Anne Démo", "Absent");
    expect(confirmButton()).toHaveAccessibleName("Confirmer : 2 présents, 1 absent");
    await choose("Basile Démo", "Absent");
    expect(confirmButton()).toHaveAccessibleName("Confirmer : 1 présent, 2 absents");
    await choose("Chloé Démo", "Absent");
    expect(confirmButton()).toHaveAccessibleName("Confirmer : 3 absents");
  });

  it("an error keeps the choices", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "La liste a changé. Recharge la page.",
    });
    render(form(three()));
    await choose("Basile Démo", "Absent");
    await toggleOptions("Chloé Démo");
    await userEvent.type(screen.getByLabelText("Heures"), "2 h");
    await confirm();
    expect(screen.getByRole("alert")).toHaveTextContent("La liste a changé. Recharge la page.");
    expect(attendance("Basile Démo").getByRole("radio", { name: "Absent" })).toBeChecked();
    expect(screen.getByLabelText("Heures")).toHaveValue("2 h");
  });

  it("« La liste a changé » offers to reload, which shows the values of the server", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "La liste a changé. Recharge la page.",
    });
    const view = render(form(three()));
    await choose("Basile Démo", "Absent");
    await confirm();
    expect(refresh).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    view.rerender(form([line("1", "Anne Démo"), line("2", "Basile Démo", { state: "PRESENT" })]));
    expect(attendance("Basile Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
    expect(confirmButton()).toBeEnabled();
  });

  it("another error offers no reload", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "Cette mission est annulée.",
    });
    render(form(three()));
    await confirm();
    expect(screen.queryByRole("button", { name: "Recharger" })).not.toBeInTheDocument();
  });

  it("with nothing to save, says so and disables the button", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT" })]));
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByText("La liste est à jour.")).toBeVisible();
    await choose("Anne Démo", "Absent");
    expect(confirmButton()).toBeEnabled();
    expect(screen.queryByText("La liste est à jour.")).not.toBeInTheDocument();
    // Back to the value loaded: nothing to save again.
    await choose("Anne Démo", "Présent");
    expect(confirmButton()).toBeDisabled();
  });

  it("takes the new state, role and hours from the page after a save", async () => {
    const view = render(form(three()));
    await choose("Basile Démo", "Absent");
    await toggleOptions("Anne Démo");
    await userEvent.type(screen.getByLabelText("Heures"), "8 h");
    await confirm();
    // Until the page is refreshed, nothing can be changed on the old values.
    expect(attendance("Anne Démo").getByRole("radio", { name: "Absent" })).toBeDisabled();

    // The server stored no own hours: 8 h is the duration of the mission.
    view.rerender(
      form([
        line("1", "Anne Démo", { state: "PRESENT" }),
        line("2", "Basile Démo", { state: "ABSENT" }),
        line("3", "Chloé Démo", { state: "PRESENT", minutes: 90 }),
      ]),
    );
    expect(screen.getByLabelText("Heures")).toHaveValue("");
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByRole("status")).toHaveFocus();

    await choose("Basile Démo", "Présent");
    await choose("Chloé Démo", "Absent");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await confirm();
    expect(sent()).toEqual([
      change("2", "PRESENT", { from: "ABSENT" }),
      change("3", "ABSENT", { from: "PRESENT", fromMinutes: 90 }),
    ]);
  });

  it("sends the values loaded when the choice was made, even if the page was refreshed since", async () => {
    const view = render(form(three()));
    await choose("Basile Démo", "Absent");
    // Somebody else marked him present meanwhile: the server must refuse, not overwrite.
    view.rerender(
      form([
        line("1", "Anne Démo"),
        line("2", "Basile Démo", { state: "PRESENT", role: "TRAINEE", minutes: 60 }),
      ]),
    );
    expect(attendance("Basile Démo").getByRole("radio", { name: "Absent" })).toBeChecked();
    await confirm();
    expect(sent()).toContainEqual(
      expect.objectContaining({
        attendanceId: "2",
        from: "REGISTERED",
        fromRole: "VOLUNTEER",
        fromMinutes: null,
        state: "ABSENT",
      }),
    );
  });

  it("does not send again a confirmed line nobody touched", async () => {
    render(
      form([line("1", "Anne Démo", { state: "PRESENT", minutes: 90 }), line("2", "Basile Démo")]),
    );
    await confirm();
    expect(sent()).toEqual([change("2", "PRESENT")]);
  });

  it("changes the role alone and sends the hours loaded as a number", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT", minutes: 90 })]));
    expect(screen.getByText("1 h 30")).toBeVisible();
    expect(confirmButton()).toBeDisabled();
    await toggleOptions("Anne Démo");
    expect(screen.getByLabelText("Heures")).toHaveValue("1 h 30");
    await userEvent.click(screen.getByRole("radio", { name: "Stagiaire" }));
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", { from: "PRESENT", fromMinutes: 90, role: "TRAINEE", minutes: 90 }),
    ]);
  });

  it("sends hours as typed, and says how they are understood", async () => {
    render(form(three()));
    await toggleOptions("Anne Démo");
    const hours = screen.getByLabelText("Heures");
    expect(hours).toHaveAccessibleDescription("Laisse vide pour 8 h, la durée de la mission.");
    await userEvent.type(hours, "90");
    expect(hours).toHaveAccessibleDescription("Soit 90 h");
    await userEvent.type(hours, " min");
    expect(hours).toHaveAccessibleDescription("Soit 1 h 30");
    await confirm();
    expect(sent()?.[0]).toEqual(change("1", "PRESENT", { minutes: "90 min" }));
  });

  it("asks no hours for an absent person, and sends none", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT", minutes: 90 })]));
    await toggleOptions("Anne Démo");
    await choose("Anne Démo", "Absent");
    expect(screen.queryByLabelText("Heures")).not.toBeInTheDocument();
    await confirm();
    expect(sent()).toEqual([change("1", "ABSENT", { from: "PRESENT", fromMinutes: 90 })]);
  });

  it("shows wrong hours on the right person, even with her options closed", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: { "lines.0.minutes": ["Durée invalide. Exemple : 8 h ou 1 h 30."] },
    });
    // Anne is confirmed and not sent: line 0 of the save is Basile.
    render(form([line("1", "Anne Démo", { state: "PRESENT" }), line("2", "Basile Démo")]));
    await toggleOptions("Basile Démo");
    await userEvent.type(screen.getByLabelText("Heures"), "abc");
    await toggleOptions("Basile Démo");
    expect(screen.queryByLabelText("Heures")).not.toBeInTheDocument();
    await confirm();
    const hours = screen.getByLabelText("Heures");
    expect(hours).toHaveAccessibleDescription(/Durée invalide/);
    expect(hours).toHaveFocus();
    expect(screen.getByRole("group", { name: "Heures ou rôle, Basile Démo" })).toContainElement(
      hours,
    );
  });

  it("asks before taking a person off the list, and keeps the other choices", async () => {
    const view = render(form(three()));
    await choose("Basile Démo", "Absent");
    await toggleOptions("Anne Démo");
    const remove = screen.getByRole("button", { name: "Retirer de la liste, Anne Démo" });
    await userEvent.click(remove);
    expect(
      screen.getByRole("dialog", { name: "Retirer Anne Démo de cette mission ?" }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(actions.removeFromMissionAction).not.toHaveBeenCalled();
    await userEvent.click(remove);
    await userEvent.click(screen.getByRole("button", { name: "Retirer de la liste" }));
    expect(actions.removeFromMissionAction).toHaveBeenCalledExactlyOnceWith({
      missionId: "m1",
      attendanceId: "1",
    });
    view.rerender(form(three().slice(1)));
    expect(screen.getByRole("status")).toHaveTextContent("Anne Démo n'est plus sur la liste.");
    expect(confirmButton()).toHaveAccessibleName("Confirmer : 1 présent, 1 absent");
  });

  it("sends a double click once", async () => {
    let finish: (value: unknown) => void = () => undefined;
    actions.saveAttendanceAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(form(three()));
    await userEvent.dblClick(screen.getByRole("button", { name: /^Confirmer/ }));
    expect(actions.saveAttendanceAction).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish({ ok: true, data: { saved: 3 } });
      await Promise.resolve();
    });
  });

  it("keeps the line of a person who left later or is archived, with the status in words", () => {
    render(
      form([
        line("1", "Anne Démo", { personStatus: "LEFT" }),
        line("2", "Basile Démo", { archived: true }),
      ]),
    );
    expect(screen.getByText("Parti(e)")).toBeVisible();
    expect(screen.getByText("Fiche archivée")).toBeVisible();
    expect(screen.getByRole("link", { name: "Anne Démo" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001",
    );
  });
});

describe("somebody who cannot be present", () => {
  it.each([
    ["LEFT", "Cette personne n'était plus bénévole à cette date."],
    ["CANDIDATE", "Cette personne est de nouveau candidate."],
  ] as const)("%s: no « Présent », and the others are confirmed", async (personStatus, why) => {
    const view = render(
      form([line("1", "Anne Démo", { personStatus, canBePresent: false }), ...three().slice(1)]),
    );
    const anne = attendance("Anne Démo");
    expect(anne.queryByRole("radio", { name: "Présent" })).not.toBeInTheDocument();
    expect(anne.getByRole("radio", { name: "Absent" })).not.toBeChecked();
    expect(screen.getByText(why)).toBeVisible();
    expect(screen.getByRole("button", { name: "Retirer de la liste, Anne Démo" })).toBeVisible();
    expect(confirmButton()).toHaveAccessibleName("Confirmer : 2 présents");
    await confirm();
    expect(sent()).toEqual([change("2", "PRESENT"), change("3", "PRESENT")]);

    view.rerender(
      form([
        line("1", "Anne Démo", { personStatus, canBePresent: false }),
        line("2", "Basile Démo", { state: "PRESENT" }),
      ]),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Présences enregistrées.");
    expect(screen.getByText(/^Il reste 1 personne/)).toBeVisible();
  });

  it("can be marked absent", async () => {
    render(form([line("1", "Anne Démo", { personStatus: "LEFT", canBePresent: false })]));
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    expect(
      screen.getByText("Il reste 1 personne à marquer absente ou à retirer de la liste."),
    ).toBeVisible();
    await choose("Anne Démo", "Absent");
    await confirm();
    expect(sent()).toEqual([change("1", "ABSENT")]);
  });

  it("once absent, is still not offered « Présent »", () => {
    render(form([line("1", "Anne Démo", { canBePresent: false, state: "ABSENT" })]));
    const anne = attendance("Anne Démo");
    expect(anne.getByRole("radio", { name: "Absent" })).toBeChecked();
    expect(anne.queryByRole("radio", { name: "Présent" })).not.toBeInTheDocument();
  });

  it("keeps a presence already recorded, with its hours and role", async () => {
    render(
      form([
        line("1", "Anne Démo", { personStatus: "LEFT", canBePresent: false, state: "PRESENT" }),
      ]),
    );
    expect(attendance("Anne Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
    expect(screen.queryByText(/n'était plus bénévole/)).not.toBeInTheDocument();
    await toggleOptions("Anne Démo");
    await userEvent.type(screen.getByLabelText("Heures"), "2 h");
    await userEvent.click(screen.getByRole("radio", { name: "Stagiaire" }));
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", { from: "PRESENT", role: "TRAINEE", minutes: "2 h" }),
    ]);
  });
});

describe("before the day", () => {
  it("offers the role only, never a presence", async () => {
    render(form(three(), false));
    expect(screen.queryByText("Présent")).not.toBeInTheDocument();
    expect(confirmButton()).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Rôle, Basile Démo" }));
    expect(screen.queryByLabelText("Heures")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Stagiaire" }));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(sent()).toEqual([change("2", "REGISTERED", { role: "TRAINEE" })]);
    expect(screen.getByRole("status")).toHaveTextContent("Changements enregistrés.");
  });
});
