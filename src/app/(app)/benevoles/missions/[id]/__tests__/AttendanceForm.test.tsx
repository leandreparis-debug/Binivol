import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as Navigation from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceLine } from "@/server/services/missions";
import { AttendanceDraftsProvider } from "../../AttendanceDrafts";
import { AttendanceForm } from "../AttendanceForm";

const actions = vi.hoisted(() => ({
  saveAttendanceAction: vi.fn(),
  removeFromMissionAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../actions", () => actions);
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof Navigation>()),
  useRouter: () => ({ refresh }),
}));

const line = (id: string, name: string, more: Partial<AttendanceLine> = {}): AttendanceLine => ({
  id,
  ref: `P-0000${id}`,
  name,
  personStatus: "ACTIVE",
  archived: false,
  canBePresent: true,
  state: "REGISTERED",
  role: "VOLUNTEER",
  precise: null,
  roles: [],
  startTime: null,
  endTime: null,
  minutes: null,
  ...more,
});
/** Own hours, with the commitment time the server computed. */
const own = (startTime: string, endTime: string, minutes: number) => ({
  startTime,
  endTime,
  minutes,
});
/** The same, as loaded with the page and sent back. */
const from = (startTime: string, endTime: string, minutes: number) => ({
  fromStartTime: startTime,
  fromEndTime: endTime,
  fromMinutes: minutes,
});
const three = () => [line("1", "Anne Démo"), line("2", "Basile Démo"), line("3", "Chloé Démo")];
/** A line sent by the form: loaded as registered, volunteer, without own hours. */
const change = (attendanceId: string, state: string, more = {}) => ({
  attendanceId,
  from: "REGISTERED",
  fromRole: "VOLUNTEER",
  fromRoleReferenceId: null,
  fromStartTime: null,
  fromEndTime: null,
  fromMinutes: null,
  state,
  role: "VOLUNTEER",
  roleReferenceId: null,
  startTime: null,
  endTime: null,
  ...more,
});

const MISSION = { startTime: "08:00", endTime: "16:00", durationMinutes: 480 };
const form = (
  lines: AttendanceLine[],
  confirmable = true,
  missionId = "m1",
  mission: { startTime: string | null; endTime: string | null; durationMinutes: number } = MISSION,
) => (
  <AttendanceDraftsProvider>
    <AttendanceForm
      key={missionId}
      missionId={missionId}
      hours={mission}
      confirmable={confirmable}
      lines={lines}
    />
  </AttendanceDraftsProvider>
);
/** Another page of the app, under the same layout. */
const elsewhere = (
  <AttendanceDraftsProvider>
    <p>Ajouter des personnes</p>
  </AttendanceDraftsProvider>
);
const CHECK = "La liste est à jour. Vérifie tes choix avant de confirmer.";
const row = (name: string) =>
  within(screen.getByRole("link", { name }).closest("li") as HTMLElement);
const attendance = (name: string) => within(screen.getByRole("radiogroup", { name }));
const choose = (name: string, state: "Présent" | "Absent") =>
  userEvent.click(attendance(name).getByRole("radio", { name: state }));
const toggleOptions = (name: string) =>
  userEvent.click(screen.getByRole("button", { name: `Heures ou rôle, ${name}` }));
const roleField = () => screen.getByRole("combobox", { name: "Rôle" });
const chooseRole = (name: string) => userEvent.selectOptions(roleField(), name);
const startField = () => screen.getByLabelText("Début");
const endField = () => screen.getByLabelText("Fin");
const setTime = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const confirmButton = () => screen.queryByRole("button", { name: /^Confirmer/ });
/** Once the button is free: it stays busy a little after an answer shows. */
const confirm = async () => {
  await waitFor(() => {
    expect(confirmButton()).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: /^Confirmer/ }));
};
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
    expect(await screen.findByRole("status")).toHaveTextContent("Présences enregistrées.");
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
    setTime(endField(), "10:00");
    await confirm();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "La liste a changé. Recharge la page.",
    );
    expect(attendance("Basile Démo").getByRole("radio", { name: "Absent" })).toBeChecked();
    expect(endField()).toHaveValue("10:00");
  });

  it.each([
    "La liste a changé. Recharge la page.",
    "Une personne de la liste ne peut pas être notée présente à cette date.",
    "Cette mission est annulée.",
    "Anne Démo, Basile Démo : ce rôle n'est plus possible à cette date. Recharge la page.",
  ])("« %s » offers to reload", async (error) => {
    actions.saveAttendanceAction.mockResolvedValue({ ok: false, error });
    render(form(three()));
    await confirm();
    expect(refresh).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Recharger" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reloading drops only the choices on lines changed meanwhile, and says to check", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "La liste a changé. Recharge la page.",
    });
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await choose("Basile Démo", "Absent");
    await toggleOptions("Chloé Démo");
    setTime(endField(), "10:00");
    await confirm();
    await userEvent.click(await screen.findByRole("button", { name: "Recharger" }));
    view.rerender(
      form([
        line("1", "Anne Démo"),
        line("2", "Basile Démo", { state: "PRESENT", ...own("08:00", "09:00", 60) }),
        line("3", "Chloé Démo"),
      ]),
    );
    expect(attendance("Anne Démo").getByRole("radio", { name: "Absent" })).toBeChecked();
    expect(attendance("Basile Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
    expect(endField()).toHaveValue("10:00");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "La liste a changé. Vérifie : Basile Démo.",
    );
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveFocus();
    });
    await confirm();
    expect(sent()).toEqual([
      change("1", "ABSENT"),
      change("3", "PRESENT", { startTime: "08:00", endTime: "10:00" }),
    ]);
  });

  it("« Recharger » pressed as soon as the refusal shows still leads to the message", async () => {
    let answer: (value: unknown) => void = () => undefined;
    actions.saveAttendanceAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const view = render(form(three()));
    await confirm();
    // The form is free on screen, its effects have not run yet: a person can already press.
    const observer = new MutationObserver(() => {
      if (confirmButton()?.matches(":disabled")) return;
      observer.disconnect();
      screen.getByRole("button", { name: "Recharger" }).click();
    });
    observer.observe(view.container, { subtree: true, childList: true, attributes: true });
    answer({ ok: false, error: "La liste a changé. Recharge la page." });
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledTimes(1);
    });
    view.rerender(form(three()));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveFocus();
    });
    expect(screen.getByRole("status")).toHaveTextContent(CHECK);
  });

  it("reloading drops « Présent » for somebody who can no longer be", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "Une personne de la liste ne peut pas être notée présente à cette date.",
    });
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await choose("Anne Démo", "Présent");
    await confirm();
    await userEvent.click(await screen.findByRole("button", { name: "Recharger" }));
    view.rerender(
      form([
        line("1", "Anne Démo", { personStatus: "LEFT", canBePresent: false }),
        ...three().slice(1),
      ]),
    );
    await confirm();
    expect(sent()).toEqual([change("2", "PRESENT"), change("3", "PRESENT")]);
  });

  it("reloading drops a role no longer offered, names her, and keeps her other choices", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "Anne Démo : ce rôle n'est plus possible à cette date. Recharge la page.",
    });
    const pse = { id: "ref-pse", label: "PSE" };
    const roles = [pse, { id: "ref-ci", label: "CI" }];
    const [, basile] = three();
    const both = (held: typeof roles) => [
      line("1", "Anne Démo", { roles: held }),
      { ...(basile ?? line("2", "Basile Démo")), roles: [pse] },
    ];
    const view = render(form(both(roles)));
    await toggleOptions("Anne Démo");
    await chooseRole("CI");
    setTime(endField(), "10:00");
    await toggleOptions("Anne Démo");
    await toggleOptions("Basile Démo");
    await chooseRole("PSE");
    await confirm();
    await userEvent.click(await screen.findByRole("button", { name: "Recharger" }));
    view.rerender(form(both([pse])));
    expect(screen.getByRole("alert")).toHaveTextContent("La liste a changé. Vérifie : Anne Démo.");
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", { startTime: "08:00", endTime: "10:00" }),
      change("2", "PRESENT", { roleReferenceId: "ref-pse" }),
    ]);
  });

  it("keeps the choices when leaving the page and coming back, by mission", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await choose("Basile Démo", "Absent");
    view.rerender(elsewhere);
    view.rerender(form(three(), true, "m2"));
    expect(attendance("Anne Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    view.rerender(elsewhere);

    // Meanwhile somebody was added, and somebody else confirmed Basile.
    view.rerender(
      form([
        line("1", "Anne Démo"),
        line("2", "Basile Démo", { state: "PRESENT" }),
        line("4", "Denis Démo"),
      ]),
    );
    expect(attendance("Anne Démo").getByRole("radio", { name: "Absent" })).toBeChecked();
    expect(attendance("Basile Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "La liste a changé. Vérifie : Basile Démo.",
    );
    await confirm();
    expect(sent()).toEqual([change("1", "ABSENT"), change("4", "PRESENT")]);
  });

  it("names everybody whose choice is lost, on return as after « Recharger »", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "La liste a changé. Recharge la page.",
    });
    const changed = [
      line("2", "Basile Démo", { state: "PRESENT" }),
      line("3", "Chloé Démo", { state: "PRESENT", ...own("08:00", "09:00", 60) }),
    ];
    const make = async () => {
      await choose("Anne Démo", "Absent");
      await choose("Basile Démo", "Absent");
      await toggleOptions("Chloé Démo");
      setTime(endField(), "10:00");
    };
    // Anne was taken off the list, Basile and Chloé were confirmed otherwise.
    const LOST = "La liste a changé. Vérifie : Basile Démo, Chloé Démo, Anne Démo.";
    const view = render(form(three()));
    await make();
    view.rerender(elsewhere);
    view.rerender(form(changed));
    expect(screen.getByRole("alert")).toHaveTextContent(LOST);
    view.unmount();

    const again = render(form(three()));
    await make();
    await confirm();
    await userEvent.click(await screen.findByRole("button", { name: "Recharger" }));
    again.rerender(form(changed));
    expect(screen.getByRole("alert")).toHaveTextContent(LOST);
  });

  it("names nobody when the page now shows what was chosen", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await toggleOptions("Basile Démo");
    setTime(endField(), "17:00");
    setTime(endField(), "16:00");
    view.rerender(elsewhere);
    // A colleague noted the same: these are the hours of the mission.
    view.rerender(
      form([
        line("1", "Anne Démo", { state: "ABSENT" }),
        line("2", "Basile Démo", { state: "PRESENT" }),
        line("3", "Chloé Démo"),
      ]),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("La liste est à jour.");
  });

  it("says to check when every choice is kept", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    view.rerender(elsewhere);
    view.rerender(form(three()));
    expect(screen.getByRole("status")).toHaveTextContent(CHECK);
  });

  it("does not name somebody the responsible took off the list", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await toggleOptions("Anne Démo");
    await userEvent.click(screen.getByRole("button", { name: "Retirer de la liste, Anne Démo" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer de la liste" }));
    await screen.findByText("Anne Démo n'est plus sur la liste.");
    view.rerender(elsewhere);
    view.rerender(form(three().slice(1)));
    expect(screen.queryByText(/La liste a changé/)).not.toBeInTheDocument();
  });

  it("forgets the choices once saved, and when the session ends", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await confirm();
    // Gone before the page is refreshed.
    view.rerender(elsewhere);
    view.rerender(form(three()));
    expect(attendance("Anne Démo").getByRole("radio", { name: "Présent" })).toBeChecked();

    // Signing out unmounts the layout of the app.
    await choose("Anne Démo", "Absent");
    view.unmount();
    render(form(three()));
    expect(attendance("Anne Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
  });

  it("Enter never saves the list", async () => {
    render(form(three()));
    await toggleOptions("Anne Démo");
    setTime(endField(), "10:00");
    await userEvent.type(endField(), "{Enter}");
    attendance("Basile Démo").getByRole("radio", { name: "Présent" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(actions.saveAttendanceAction).not.toHaveBeenCalled();
    expect(endField()).toHaveValue("10:00");
  });

  it("a lost network keeps the choices and says to try again", async () => {
    actions.saveAttendanceAction.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(form(three()));
    await choose("Basile Démo", "Absent");
    await confirm();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Connexion perdue. On ne sait pas si c'est enregistré. Réessaie.",
    );
    await waitFor(() => {
      expect(alert).toHaveFocus();
    });
    await confirm();
    expect(sent()).toContainEqual(change("2", "ABSENT"));
    expect(await screen.findByRole("status")).toHaveTextContent("Présences enregistrées.");
  });

  it("says under the name what is not recorded yet", async () => {
    render(form([line("1", "Anne Démo"), line("2", "Basile Démo", { state: "PRESENT" })]));
    expect(row("Anne Démo").getByText("À confirmer")).toBeVisible();
    expect(row("Basile Démo").queryByText(/À confirmer|Pas encore/)).not.toBeInTheDocument();
    await choose("Anne Démo", "Absent");
    await choose("Basile Démo", "Absent");
    expect(row("Anne Démo").getByText("À confirmer")).toBeVisible();
    expect(row("Basile Démo").getByText("Pas encore enregistré")).toBeVisible();
    await choose("Basile Démo", "Présent");
    expect(row("Basile Démo").queryByText("Pas encore enregistré")).not.toBeInTheDocument();
  });

  it("correcting one hour clears the error of that person only", async () => {
    const wrong = ["Donne l'heure de fin."];
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: { "lines.0.endTime": wrong, "lines.2.endTime": wrong },
    });
    render(form(three()));
    await toggleOptions("Anne Démo");
    await toggleOptions("Chloé Démo");
    const [anne, chloe] = screen.getAllByLabelText("Fin");
    if (!anne || !chloe) throw new Error("champs");
    setTime(anne, "");
    setTime(chloe, "");
    await confirm();
    await waitFor(() => {
      expect(anne).toHaveFocus();
    });
    expect(anne).toBeInvalid();
    expect(chloe).toBeInvalid();
    setTime(anne, "12:00");
    expect(anne).not.toBeInvalid();
    expect(chloe).toBeInvalid();
    expect(screen.getByText("Certaines valeurs sont invalides.")).toBeVisible();
    setTime(chloe, "12:00");
    expect(chloe).not.toBeInvalid();
    expect(screen.queryByText("Certaines valeurs sont invalides.")).not.toBeInTheDocument();
  });

  it("another error offers no reload", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "Ta session a expiré. Reconnecte-toi.",
    });
    render(form(three()));
    await confirm();
    expect(await screen.findByRole("alert")).toHaveTextContent("Ta session a expiré.");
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
    setTime(endField(), "16:00");
    await confirm();
    await screen.findByText("Présences enregistrées.");
    // Until the page is refreshed, nothing can be changed on the old values.
    expect(attendance("Anne Démo").getByRole("radio", { name: "Absent" })).toBeDisabled();

    // The server stored no own hours: she has those of the mission.
    view.rerender(
      form([
        line("1", "Anne Démo", { state: "PRESENT" }),
        line("2", "Basile Démo", { state: "ABSENT" }),
        line("3", "Chloé Démo", { state: "PRESENT", ...own("08:00", "09:30", 90) }),
      ]),
    );
    expect(startField()).toHaveValue("08:00");
    expect(endField()).toHaveValue("16:00");
    expect(confirmButton()).toBeDisabled();
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveFocus();
    });

    await choose("Basile Démo", "Présent");
    await choose("Chloé Démo", "Absent");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await confirm();
    expect(sent()).toEqual([
      change("2", "PRESENT", { from: "ABSENT" }),
      change("3", "ABSENT", { from: "PRESENT", ...from("08:00", "09:30", 90) }),
    ]);
  });

  it("a page refreshed meanwhile drops the choice on a changed line, and says whose", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await choose("Basile Démo", "Absent");
    // Somebody else marked him present meanwhile: never written over, never silent.
    view.rerender(
      form([
        line("1", "Anne Démo"),
        line("2", "Basile Démo", {
          state: "PRESENT",
          role: "TRAINEE",
          ...own("08:00", "09:00", 60),
        }),
      ]),
    );
    expect(attendance("Anne Démo").getByRole("radio", { name: "Absent" })).toBeChecked();
    expect(attendance("Basile Démo").getByRole("radio", { name: "Présent" })).toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "La liste a changé. Vérifie : Basile Démo.",
    );
    await confirm();
    expect(sent()).toEqual([change("1", "ABSENT")]);
  });

  it("after taking somebody off, still says whose choice was dropped, but not hers", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await choose("Basile Démo", "Absent");
    await toggleOptions("Anne Démo");
    let finish: (value: unknown) => void = () => undefined;
    actions.removeFromMissionAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Retirer de la liste, Anne Démo" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer de la liste" }));
    // The fresh list can come before the answer of the action.
    view.rerender(form([line("2", "Basile Démo", { state: "PRESENT" }), line("3", "Chloé Démo")]));
    await act(async () => {
      finish({ ok: true, data: null });
      await Promise.resolve();
    });
    expect(screen.getByRole("status")).toHaveTextContent("Anne Démo n'est plus sur la liste.");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "La liste a changé. Vérifie : Basile Démo.",
    );
  });

  it("keeps each name until that person is dealt with, even on another page", async () => {
    const view = render(form(three()));
    await choose("Anne Démo", "Absent");
    await choose("Basile Démo", "Absent");
    const changed = [
      line("1", "Anne Démo", { state: "PRESENT" }),
      line("2", "Basile Démo", { state: "PRESENT" }),
      line("3", "Chloé Démo"),
    ];
    view.rerender(form(changed));
    const names = () => screen.getByRole("alert").textContent;
    expect(names()).toBe("La liste a changé. Vérifie : Anne Démo, Basile Démo.");
    await choose("Chloé Démo", "Absent");
    expect(names()).toBe("La liste a changé. Vérifie : Anne Démo, Basile Démo.");
    await choose("Anne Démo", "Absent");
    expect(names()).toBe("La liste a changé. Vérifie : Basile Démo.");
    view.rerender(elsewhere);
    view.rerender(form(changed));
    expect(names()).toBe("La liste a changé. Vérifie : Basile Démo.");
    await choose("Basile Démo", "Absent");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("forgets the names once the list is saved, not when the save is refused", async () => {
    const view = render(form(three()));
    await choose("Basile Démo", "Absent");
    view.rerender(form([line("1", "Anne Démo"), line("2", "Basile Démo", { state: "PRESENT" })]));
    actions.saveAttendanceAction.mockResolvedValueOnce({ ok: false, error: "Refus fictif." });
    await confirm();
    expect(await screen.findByText("Refus fictif.")).toBeVisible();
    expect(screen.getByText("La liste a changé. Vérifie : Basile Démo.")).toBeVisible();
    await confirm();
    await waitFor(() => {
      expect(screen.queryByText(/La liste a changé/)).not.toBeInTheDocument();
    });
  });

  it("does not send again a confirmed line nobody touched", async () => {
    render(
      form([
        line("1", "Anne Démo", { state: "PRESENT", ...own("08:00", "09:30", 90) }),
        line("2", "Basile Démo"),
      ]),
    );
    await confirm();
    expect(sent()).toEqual([change("2", "PRESENT")]);
  });

  it("changes the role alone and sends her own hours back as loaded", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT", ...own("08:00", "09:30", 90) })]));
    expect(screen.getByText("08:00 à 09:30, 1 h 30")).toBeVisible();
    expect(confirmButton()).toBeDisabled();
    await toggleOptions("Anne Démo");
    expect(endField()).toHaveValue("09:30");
    await chooseRole("Stagiaire");
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", {
        from: "PRESENT",
        ...from("08:00", "09:30", 90),
        role: "TRAINEE",
        startTime: "08:00",
        endTime: "09:30",
      }),
    ]);
  });

  it("offers her roles after « Bénévole » and « Stagiaire », and sends the one chosen", async () => {
    const roles = [
      { id: "ref-pse", label: "PSE" },
      { id: "ref-ci", label: "CI" },
    ];
    render(form([line("1", "Anne Démo", { state: "PRESENT", roles })]));
    await toggleOptions("Anne Démo");
    expect(
      within(roleField())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Bénévole", "Stagiaire", "PSE", "CI"]);
    expect(roleField()).toHaveDisplayValue("Bénévole");
    await chooseRole("CI");
    expect(screen.getByText("CI", { selector: "p" })).toBeVisible();
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", { from: "PRESENT", roleReferenceId: "ref-ci" }),
    ]);
  });

  it("a role already noted goes when she becomes a trainee, or a plain volunteer", async () => {
    const ci = { id: "ref-ci", label: "CI" };
    render(form([line("1", "Anne Démo", { state: "PRESENT", precise: ci, roles: [ci] })]));
    expect(screen.getByText("CI", { selector: "p" })).toBeVisible();
    await toggleOptions("Anne Démo");
    expect(roleField()).toHaveDisplayValue("CI");
    await chooseRole("Bénévole");
    expect(confirmButton()).toBeEnabled();
    await chooseRole("Stagiaire");
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", {
        from: "PRESENT",
        fromRoleReferenceId: "ref-ci",
        role: "TRAINEE",
      }),
    ]);
  });

  it("proposes the hours of the mission, and computes hers as they change", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT" })]));
    await toggleOptions("Anne Démo");
    expect(startField()).toHaveValue("08:00");
    expect(endField()).toHaveValue("16:00");
    expect(endField()).toHaveAccessibleDescription("8 h d'engagement");
    expect(confirmButton()).toBeDisabled();
    setTime(startField(), "14:00");
    setTime(endField(), "02:00");
    expect(endField()).toHaveAccessibleDescription("12 h d'engagement, fin le lendemain");
    expect(screen.getByText("14:00 à 02:00 le lendemain, 12 h")).toBeVisible();
    await confirm();
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer quand même" }));
    expect(sent()).toEqual([
      change("1", "PRESENT", { from: "PRESENT", startTime: "14:00", endTime: "02:00" }),
    ]);
  });

  describe("own hours far from those of the mission", () => {
    const anyway = () => screen.queryByRole("button", { name: "Enregistrer quand même" });
    const type = async (start: string, end: string) => {
      render(form(three()));
      await toggleOptions("Basile Démo");
      setTime(startField(), start);
      setTime(endField(), end);
      await confirm();
    };

    it("are asked about before the save, by name, and saved if she insists", async () => {
      await type("20:00", "18:00");
      expect(actions.saveAttendanceAction).not.toHaveBeenCalled();
      const box = screen.getByRole("alert");
      expect(box).toHaveTextContent("Basile Démo : 20:00 à 18:00 le lendemain, 22 h.");
      expect(box).toHaveTextContent("La mission est de 08:00 à 16:00.");
      expect(box).toHaveFocus();
      expect(confirmButton()).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Enregistrer quand même" }));
      expect(sent()?.[1]).toMatchObject({ startTime: "20:00", endTime: "18:00" });
      expect(await screen.findByRole("status")).toHaveTextContent("Présences enregistrées.");
      expect(anyway()).not.toBeInTheDocument();
    });

    it("once corrected, are no longer asked about", async () => {
      await type("20:00", "18:00");
      setTime(startField(), "08:00");
      setTime(endField(), "17:00");
      expect(anyway()).not.toBeInTheDocument();
      await confirm();
      expect(actions.saveAttendanceAction).toHaveBeenCalledTimes(1);
    });

    it("are not asked about up to an hour around, nor once saved", async () => {
      await type("07:00", "17:00");
      expect(actions.saveAttendanceAction).toHaveBeenCalledTimes(1);
    });

    it("already saved and left alone, are not asked about", async () => {
      const saved = line("1", "Anne Démo", { state: "PRESENT", ...own("20:00", "18:00", 1320) });
      render(form([saved, line("2", "Basile Démo")]));
      await confirm();
      expect(actions.saveAttendanceAction).toHaveBeenCalledTimes(1);
    });
  });

  it("back to the hours of the mission, or both emptied, there is nothing to save", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT" })]));
    await toggleOptions("Anne Démo");
    setTime(endField(), "12:00");
    expect(confirmButton()).toBeEnabled();
    setTime(endField(), "16:00");
    expect(confirmButton()).toBeDisabled();
    setTime(startField(), "");
    setTime(endField(), "");
    expect(confirmButton()).toBeDisabled();
    expect(endField()).toHaveAccessibleDescription(
      "Laisse vide pour les heures de la mission : 8 h d'engagement.",
    );
  });

  it("a length noted before is shown and kept, until her hours are given", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT", minutes: 180 })]));
    expect(screen.getByText("3 h")).toBeVisible();
    await toggleOptions("Anne Démo");
    expect(startField()).toHaveValue("");
    expect(endField()).toHaveValue("");
    expect(endField()).toHaveAccessibleDescription(
      "Temps noté avant : 3 h. Donne le début et la fin pour le remplacer.",
    );
    expect(confirmButton()).toBeDisabled();
    setTime(startField(), "08:00");
    setTime(endField(), "16:00");
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", {
        from: "PRESENT",
        fromMinutes: 180,
        startTime: "08:00",
        endTime: "16:00",
      }),
    ]);
  });

  it("a length noted before can be dropped for the time of the mission, and taken back", async () => {
    const old = { startTime: null, endTime: null, durationMinutes: 300 };
    const lines = [line("1", "Anne Démo", { state: "PRESENT", minutes: 180 })];
    render(form(lines, true, "m1", old));
    await toggleOptions("Anne Démo");
    const asMission = () =>
      screen.getByRole("checkbox", { name: "Compter le temps de la mission : 5 h" });
    await userEvent.click(asMission());
    expect(screen.queryByLabelText("Fin")).not.toBeInTheDocument();
    expect(screen.queryByText("3 h")).not.toBeInTheDocument();
    await userEvent.click(asMission());
    expect(screen.getByText("3 h")).toBeVisible();
    expect(confirmButton()).toBeDisabled();
    await userEvent.click(asMission());
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", { from: "PRESENT", fromMinutes: 180, asMission: true }),
    ]);
  });

  it("without a length noted before, there is no time to drop", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT", ...own("08:00", "09:30", 90) })]));
    await toggleOptions("Anne Démo");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("an old mission without its hours: hers can be given all the same", async () => {
    const old = { startTime: null, endTime: null, durationMinutes: 300 };
    render(form([line("1", "Anne Démo", { state: "PRESENT" })], true, "m1", old));
    await toggleOptions("Anne Démo");
    expect(endField()).toHaveValue("");
    expect(endField()).toHaveAccessibleDescription(
      "Laisse vide pour les heures de la mission : 5 h d'engagement.",
    );
    setTime(startField(), "09:00");
    await confirm();
    expect(sent()?.[0]).toMatchObject({ startTime: "09:00", endTime: null });
  });

  it("asks no hours for an absent person, and sends none", async () => {
    render(form([line("1", "Anne Démo", { state: "PRESENT", ...own("08:00", "09:30", 90) })]));
    await toggleOptions("Anne Démo");
    await choose("Anne Démo", "Absent");
    expect(screen.queryByLabelText("Fin")).not.toBeInTheDocument();
    await confirm();
    expect(sent()).toEqual([
      change("1", "ABSENT", { from: "PRESENT", ...from("08:00", "09:30", 90) }),
    ]);
  });

  it("shows wrong hours on the right person, even with her options closed", async () => {
    actions.saveAttendanceAction.mockResolvedValue({
      ok: false,
      error: "Certaines valeurs sont invalides.",
      fieldErrors: { "lines.0.endTime": ["Donne l'heure de fin."] },
    });
    // Anne is confirmed and not sent: line 0 of the save is Basile.
    render(form([line("1", "Anne Démo", { state: "PRESENT" }), line("2", "Basile Démo")]));
    await toggleOptions("Basile Démo");
    setTime(endField(), "");
    await toggleOptions("Basile Démo");
    expect(screen.queryByLabelText("Fin")).not.toBeInTheDocument();
    await confirm();
    const hours = await screen.findByLabelText("Fin");
    expect(hours).toHaveAccessibleDescription(/Donne l'heure de fin/);
    await waitFor(() => {
      expect(hours).toHaveFocus();
    });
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
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Anne Démo n'est plus sur la liste.",
    );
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
    expect(await screen.findByRole("status")).toHaveTextContent("Présences enregistrées.");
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
    setTime(endField(), "10:00");
    await chooseRole("Stagiaire");
    await confirm();
    expect(sent()).toEqual([
      change("1", "PRESENT", {
        from: "PRESENT",
        role: "TRAINEE",
        startTime: "08:00",
        endTime: "10:00",
      }),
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
    expect(screen.queryByLabelText("Fin")).not.toBeInTheDocument();
    await chooseRole("Stagiaire");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(sent()).toEqual([change("2", "REGISTERED", { role: "TRAINEE" })]);
    expect(await screen.findByRole("status")).toHaveTextContent("Changements enregistrés.");
  });

  it.each(["coming back", "staying on the page"])(
    "a mission moved to a later day: a state and hours kept block nothing (%s)",
    async (way) => {
      const view = render(form(three()));
      await choose("Anne Démo", "Absent");
      await toggleOptions("Basile Démo");
      setTime(endField(), "10:00");
      await chooseRole("Stagiaire");
      if (way === "coming back") view.rerender(elsewhere);
      view.rerender(form(three(), false));
      expect(screen.getByRole("alert")).toHaveTextContent(
        "La liste a changé. Vérifie : Anne Démo, Basile Démo.",
      );
      await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      expect(sent()).toEqual([change("2", "REGISTERED", { role: "TRAINEE" })]);
    },
  );
});
