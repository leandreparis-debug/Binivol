import { describe, expect, it } from "vitest";
import type { MissingStep, ModuleStep, TraineeSteps } from "@/server/trainees";
import {
  commentsText,
  fieldText,
  gearText,
  modulesText,
  moduleText,
  nextAction,
  postText,
  pseChip,
  pseText,
  pseToCheck,
  withdrawnText,
} from "../traineeText";

const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = at("2026-11-04");
const PAST = at("2026-10-01");
const SOON = at("2026-11-20");
const NEXT_YEAR = at("2027-01-08");

const step = (
  code: string,
  state: ModuleStep["state"] = "DONE",
  on: Date | null = PAST,
  awaitsResult = false,
): ModuleStep => ({
  referenceId: `ref_${code}`,
  code,
  label: code,
  state,
  on,
  recordId: null,
  awaitsResult,
});
const missing = (code: string): MissingStep => ({
  kind: "MODULE",
  referenceId: `ref_${code}`,
  code,
  label: code,
});
/** Both tracks in order, not registered. */
const steps = (data: Partial<TraineeSteps> = {}): TraineeSteps => ({
  modules: [step("CRB"), step("GQS"), step("TCAU"), step("TCAS")],
  gear: { state: "DONE", on: PAST },
  post: { state: "DONE", on: PAST, missionId: "m1", name: "Cross" },
  pse: { state: "MISSING", on: null, recordId: null, sessionId: null, awaitsResult: false },
  missing: [],
  ready: true,
  next: "PSE",
  ...data,
});
/** On a post that is over, still « Inscrit ». */
const awaiting: TraineeSteps["post"] = {
  state: "MISSING",
  on: PAST,
  missionId: "m2",
  name: "Marché",
  awaitsPresence: true,
};
const registered = (data: Partial<TraineeSteps["pse"]> = {}): TraineeSteps["pse"] => ({
  state: "REGISTERED",
  on: SOON,
  recordId: "r1",
  sessionId: "s1",
  awaitsResult: false,
  ...data,
});
const noPost: TraineeSteps["post"] = { state: "MISSING", on: null, missionId: null, name: null };

describe("a step of the page", () => {
  it.each([
    [step("TCAS"), "Fait le 1er octobre"],
    [step("TCAS", "DONE", null), "Fait"],
    [step("TCAS", "PLANNED", SOON), "Prévu le 20 novembre"],
    [step("TCAS", "PLANNED", NEXT_YEAR), "Prévu le 8 janvier 2027"],
    [step("TCAS", "PLANNED", day), "Prévu le 4 novembre"],
    [step("TCAS", "PLANNED", PAST, true), "Prévu le 1er octobre, résultat attendu"],
    // Its last day is not over.
    [step("TCAS", "PLANNED", PAST), "Prévu le 1er octobre"],
    [step("TCAS", "TO_CONFIRM", null), "Diplôme à confirmer"],
    [step("TCAS", "MISSING", null), "À faire"],
  ])("module %#: « %s »", (module, text) => {
    expect(moduleText(module, day)).toBe(text);
  });

  it.each([
    [{ state: "DONE", on: PAST } as const, "Fait le 1er octobre"],
    [{ state: "PLANNED", on: SOON } as const, "Prévu le 20 novembre"],
    [{ state: "PLANNED", on: PAST } as const, "Prévu le 1er octobre, à valider"],
    [{ state: "MISSING", on: null } as const, "À faire"],
  ])("gear %#: « %s »", (gear, text) => {
    expect(gearText(gear, day)).toBe(text);
  });

  it("the post waits for the gear", () => {
    expect(postText(steps({ post: noPost }), day)).toBe("À faire");
    for (const state of ["MISSING", "PLANNED"] as const)
      expect(postText(steps({ post: noPost, gear: { state, on: SOON } }), day)).toBe(
        "Après la découverte du matériel",
      );
  });

  it("a past post still to confirm is not a post to find", () => {
    expect(postText(steps({ post: awaiting }), day)).toBe("Présence à confirmer");
    expect(nextAction(steps({ post: awaiting, next: "VIEW" }), "POST")).toEqual({
      kind: "VIEW",
      label: "Voir",
    });
  });

  it("a post done or planned is said, whatever the gear", () => {
    const gear = { state: "MISSING", on: null } as const;
    expect(postText(steps({ gear }), day)).toBe("Fait le 1er octobre");
    expect(postText(steps({ gear, post: { ...noPost, state: "PLANNED", on: SOON } }), day)).toBe(
      "Prévu le 20 novembre",
    );
  });
});

describe("the PSE on the page", () => {
  it("says what is left, or that everything is in order", () => {
    expect(
      pseText(
        steps({ ready: false, missing: [missing("TCAS"), { kind: "GEAR" }, { kind: "POST" }] }),
        day,
      ),
    ).toBe("Encore à régler : TCAS, matériel, poste de secours.");
    expect(pseText(steps(), day)).toBe("Les deux parcours sont en ordre.");
  });

  it("registered, then waiting for the result", () => {
    expect(pseText(steps({ pse: registered() }), day)).toBe(
      "Inscription prise pour le 20 novembre.",
    );
    expect(pseText(steps({ pse: registered({ on: PAST, awaitsResult: true }) }), day)).toBe(
      "PSE du 1er octobre, résultat à saisir.",
    );
  });

  it("registered while a step came undone: to check, with what is missing", () => {
    const undone = steps({ ready: false, missing: [missing("TCAS")] });
    expect(pseToCheck({ ...undone, pse: registered() })).toBe(
      "Inscription au PSE à vérifier. Il manque : TCAS.",
    );
    expect(pseToCheck(undone)).toBeNull();
    expect(pseToCheck(steps({ pse: registered() }))).toBeNull();
  });
});

describe("a row of the list", () => {
  it.each([
    [["DONE", "DONE"], "Terminé"],
    [["MISSING", "DONE"], "CRB à programmer"],
    [["MISSING", "MISSING"], "CRB et GQS à programmer"],
    [["MISSING", "PLANNED"], "CRB à programmer"],
    [["MISSING", "TO_CONFIRM"], "CRB à programmer, GQS à confirmer"],
    [["DONE", "PLANNED"], "GQS le 20 novembre"],
    [["PLANNED", "PLANNED"], "CRB et GQS le 20 novembre"],
  ] as const)("core modules %j: « %s »", (states, text) => {
    const modules = states.map((state, i) =>
      step(i === 0 ? "CRB" : "GQS", state, state === "PLANNED" ? SOON : PAST),
    );
    expect(modulesText(steps({ modules }), day)).toBe(text);
  });

  it("planned modules by date, the past ones wait for their result", () => {
    const modules = [step("GQS", "PLANNED", SOON), step("TCAS", "PLANNED", PAST, true)];
    expect(modulesText(steps({ modules }), day)).toBe(
      "Résultat attendu pour TCAS, GQS le 20 novembre",
    );
    expect(modulesText(steps({ modules: [step("TCAS", "PLANNED", PAST)] }), day)).toBe(
      "TCAS le 1er octobre",
    );
  });

  it.each([
    [{ gear: { state: "MISSING", on: null } } as const, "Matériel à découvrir"],
    [{ gear: { state: "PLANNED", on: SOON } } as const, "Matériel le 20 novembre"],
    [{ gear: { state: "PLANNED", on: PAST } } as const, "Matériel à valider"],
    [{ post: noPost }, "Poste à trouver"],
    [{ post: { ...noPost, state: "PLANNED", on: SOON } } as const, "Sur un poste le 20 novembre"],
    [{ post: awaiting }, "Présence à confirmer"],
    [{}, "Terminé"],
  ])("terrain %#: « %s »", (data, text) => {
    expect(fieldText(steps(data), day)).toBe(text);
  });

  it("the PSE, a word beside each colour", () => {
    const undone = { ready: false, missing: [missing("TCAS")] };
    expect(pseChip(steps(undone), day)).toEqual({ text: "Après les deux parcours", tone: null });
    const arrival = { ready: false, missing: [{ kind: "ARRIVAL" as const }] };
    expect(pseChip(steps(arrival), day)).toEqual({ text: "Après son arrivée", tone: null });
    expect(
      pseChip(steps({ ready: false, missing: [{ kind: "ARRIVAL" }, missing("TCAS")] }), day).text,
    ).toBe("Après les deux parcours");
    expect(pseChip(steps(), day)).toEqual({ text: "Peut s'inscrire", tone: "warn" });
    expect(pseChip(steps({ pse: registered() }), day)).toEqual({
      text: "Le 20 novembre",
      tone: "ok",
    });
    expect(pseChip(steps({ ...undone, pse: registered() }), day)).toEqual({
      text: "Le 20 novembre, à vérifier",
      tone: "danger",
    });
    expect(pseChip(steps({ pse: registered({ on: PAST, awaitsResult: true }) }), day)).toEqual({
      text: "Résultat à saisir",
      tone: "danger",
    });
  });
});

describe("the button of a row", () => {
  it.each([
    ["GEAR", "Fixer"],
    ["POST", "Placer"],
    ["ARRIVAL", "Finir l'arrivée"],
    ["PSE_RESULT", "Saisir"],
    ["PSE", "Inscrire au PSE"],
    ["VIEW", "Voir"],
  ] as const)("%s: « %s »", (next, label) => {
    expect(nextAction(steps({ next }))).toEqual({ kind: next, label });
  });

  it("registers for the first module without a date", () => {
    const modules = [step("CRB"), step("GQS", "TO_CONFIRM"), step("TCAU", "MISSING", null)];
    expect(nextAction(steps({ modules, next: "MODULE" }))).toEqual({
      kind: "MODULE",
      label: "Inscrire",
      module: modules[2],
    });
  });

  it("a declared diploma is checked on her page", () => {
    const modules = [step("CRB"), step("GQS", "TO_CONFIRM")];
    expect(nextAction(steps({ modules, next: "MODULE" }))).toEqual({ kind: "VIEW", label: "Voir" });
  });

  it("on the cards « Matériel » and « Poste », the step of the card", () => {
    const start = steps({
      next: "MODULE",
      modules: [step("CRB", "MISSING", null)],
      gear: { state: "MISSING", on: null },
      post: noPost,
    });
    expect(nextAction(start, "GEAR")).toEqual({ kind: "GEAR", label: "Fixer" });
    expect(nextAction({ ...start, gear: { state: "DONE", on: PAST } }, "POST")).toEqual({
      kind: "POST",
      label: "Placer",
    });
    expect(nextAction(start, "MODULES")).toMatchObject({ kind: "MODULE" });
  });
});

it("counts", () => {
  expect([0, 1, 2].map(commentsText)).toEqual(["Commenter", "1 commentaire", "2 commentaires"]);
  expect([1, 2].map(withdrawnText)).toEqual([
    "1 stagiaire suspendu ou inactif",
    "2 stagiaires suspendus ou inactifs",
  ]);
});
