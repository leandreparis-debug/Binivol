import { describe, expect, it } from "vitest";
import type { LoadedAlert } from "@/server/alerts/load";
import { ALERT_PRIORITIES, ALERT_RULES, type AlertCode } from "@/server/alerts/rules";
import {
  arrivalReason,
  candidateStep,
  buildLines,
  corrections as correctionsOn,
  matchingCorrections,
  type ArrivalFacts,
  type CorrectionGroup,
  type GearFact,
  type MissionFact,
  type PauseFact,
  type PointFact,
  type ResultFact,
  type TodayFacts,
  type TodayLine,
  type TodoFact,
  type TraineeStep,
} from "@/server/today";
import { traineeSteps, type TraineeInput, type TraineePost } from "@/server/trainees";

/** A Thursday: Sunday is the 8th. */
const TODAY = "2026-11-05";
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const NOTHING: TodayFacts = {
  todos: [],
  points: [],
  arrivals: [],
  results: [],
  missions: [],
  pauses: [],
  gears: [],
};
const lines = (facts: Partial<TodayFacts>, today = TODAY) =>
  buildLines({ ...NOTHING, ...facts }, today);
const only = (facts: Partial<TodayFacts>, today = TODAY): TodayLine => {
  const [line, ...others] = lines(facts, today);
  if (!line || others.length > 0) throw new Error("one line expected");
  return line;
};

const person = { personId: "p1", ref: "P-00001", name: "Anne Fictif" };
const todo = (over: Partial<TodoFact> = {}): TodoFact => ({
  id: "t1",
  title: "Appeler la mairie",
  dueDate: TODAY,
  position: 0,
  assignedBy: null,
  project: null,
  person: null,
  ...over,
});
const point = (over: Partial<PointFact> = {}): PointFact => ({
  ...person,
  id: "f1",
  kind: "ANNUAL",
  scheduledAt: d(TODAY),
  owner: null,
  phone: null,
  email: null,
  otherOpenAt: null,
  ...over,
});
const arrival = (over: Partial<ArrivalFacts> = {}): ArrivalFacts => ({
  ...person,
  phone: "0600000000",
  email: null,
  signedOn: null,
  candidacy: {
    id: "c1",
    stage: "MEETING",
    nextAction: "Proposer une date",
    followUpAt: TODAY,
    lastActionOn: "2026-11-04",
  },
  linkSentAt: null,
  delays: { unsigned: 5, idle: 7 },
  ...over,
});
const candidacy = (
  over: Partial<NonNullable<ArrivalFacts["candidacy"]>>,
  rest: Partial<ArrivalFacts> = {},
) => {
  const base = arrival(rest);
  if (!base.candidacy) throw new Error("candidacy");
  return { ...base, candidacy: { ...base.candidacy, ...over } };
};
const waiting = (n: number): ResultFact["people"] =>
  Array.from({ length: n }, (_, i) => ({
    recordId: `r${String(i + 1)}`,
    personId: `p${String(i + 1)}`,
    ref: `P-0000${String(i + 1)}`,
    name: `Personne ${String(i + 1)}`,
    comesBack: false,
  }));
const result = (over: Partial<ResultFact> = {}): ResultFact => ({
  sessionId: "s1",
  referenceId: "ref_psc",
  code: "PSC",
  start: "2026-11-03",
  lastDay: "2026-11-04",
  people: waiting(8),
  ...over,
});
const mission = (over: Partial<MissionFact> = {}): MissionFact => ({
  id: "m1",
  name: "Poste du parc",
  date: "2026-11-04",
  registered: 3,
  ...over,
});
const pause = (over: Partial<PauseFact> = {}): PauseFact => ({
  ...person,
  until: "2026-11-03",
  nivol: null,
  legacyImport: true,
  ...over,
});
const gear = (over: Partial<GearFact> = {}): GearFact => ({
  ...person,
  plannedOn: "2026-11-06",
  ...over,
});

describe("groups", () => {
  it("yesterday is late, today is today, Sunday is this week, next Monday is not listed", () => {
    const days = ["2026-11-04", TODAY, "2026-11-08", "2026-11-09"];
    const built = lines({ todos: days.map((dueDate) => todo({ id: dueDate, dueDate })) });
    expect(built.map((l) => [l.day, l.group])).toEqual([
      ["2026-11-04", "overdue"],
      [TODAY, "today"],
      ["2026-11-08", "week"],
    ]);
  });

  it("the same days for every kind", () => {
    for (const day of ["2026-11-04", TODAY, "2026-11-08"]) {
      const group = day < TODAY ? "overdue" : day === TODAY ? "today" : "week";
      expect(only({ points: [point({ scheduledAt: d(day) })] })).toMatchObject({ day, group });
      expect(only({ arrivals: [candidacy({ followUpAt: day })] })).toMatchObject({ day, group });
      expect(only({ pauses: [pause({ until: day })] })).toMatchObject({ day, group });
      expect(only({ gears: [gear({ plannedOn: day })] })).toMatchObject({ day, group });
    }
    const monday = "2026-11-09";
    expect(
      lines({
        points: [point({ scheduledAt: d(monday) })],
        arrivals: [candidacy({ followUpAt: monday })],
        pauses: [pause({ until: monday })],
        gears: [gear({ plannedOn: monday })],
      }),
    ).toEqual([]);
  });

  it("on Sunday the week is empty", () => {
    const sunday = "2026-11-08";
    const built = lines(
      { todos: [sunday, "2026-11-09"].map((dueDate) => todo({ id: dueDate, dueDate })) },
      sunday,
    );
    expect(built.map((l) => l.group)).toEqual(["today"]);
  });

  it("oldest first; same day: tasks in my own order, then the others by name", () => {
    const built = lines({
      todos: [
        todo({ id: "b", position: 2, title: "A second" }),
        todo({ id: "a", position: 1, title: "Z first" }),
      ],
      points: [point({ name: "Zoé Fictif" })],
      pauses: [pause({ until: TODAY, name: "Élise Fictif", personId: "p2" })],
      missions: [mission({ date: "2026-11-01" })],
    });
    expect(built.map((l) => l.title)).toEqual([
      "Poste du parc",
      "Z first",
      "A second",
      "Élise Fictif",
      "Zoé Fictif",
    ]);
  });
});

describe("each kind: its text, its button, its day", () => {
  it("a task", () => {
    expect(
      only({
        todos: [todo({ assignedBy: "Maé Démo", project: "Forum", person: { name: "Léa Test" } })],
      }),
    ).toEqual({
      key: "todo:t1",
      kind: "TODO",
      day: TODAY,
      group: "today",
      title: "Appeler la mairie",
      reason: "Confiée par Maé Démo, Forum, Léa Test",
      href: "/?tache=t1",
      action: { type: "todo", label: "Terminer", todoId: "t1" },
      tells: [],
    });
    expect(only({ todos: [todo()] }).reason).toBe("");
  });

  it("a point", () => {
    const fact = point({ owner: "toi" });
    expect(only({ points: [fact] })).toMatchObject({
      key: "point:p1",
      kind: "POINT",
      title: "Anne Fictif",
      reason: "Point annuel, avec toi",
      href: "/benevoles/P-00001?onglet=activite#suivi",
      action: { type: "point", label: "Noter", point: fact },
      tells: [{ personId: "p1", code: "FOLLOW_UP_OVERDUE", referenceId: null }],
    });
    expect(only({ points: [point()] }).reason).toBe("Point annuel");
  });

  it("a candidate to call, or to chase at the stage of the file", () => {
    expect(only({ arrivals: [arrival()] })).toMatchObject({
      key: "arrival:p1",
      kind: "ARRIVAL",
      title: "Anne Fictif",
      reason: "Proposer une date",
      href: "/benevoles/P-00001?onglet=dossier&voir=arrivee#arrivee",
      action: {
        type: "arrival",
        label: "Appeler",
        candidacyId: "c1",
        ref: "P-00001",
        name: "Anne Fictif",
        stage: "MEETING",
        phone: "0600000000",
        email: null,
        nextAction: "Proposer une date",
        followUpAt: TODAY,
      },
      tells: [{ personId: "p1", code: "CANDIDACY_FOLLOW_UP_LATE", referenceId: null }],
    });
    for (const [stage, label] of [
      ["FIRST_CONTACT", "Appeler"],
      ["CONFIRMED", "Appeler"],
      ["FILE", "Relancer"],
    ] as const)
      expect(only({ arrivals: [candidacy({ stage })] }).action).toMatchObject({ label });
  });

  it("Gaia asks for the NIVOL", () => {
    expect(only({ arrivals: [candidacy({ stage: "GAIA" })] }).action).toEqual({
      type: "link",
      label: "Ajouter le NIVOL",
      href: "/benevoles/P-00001?onglet=dossier&voir=arrivee#arrivee",
    });
  });

  it("a closed candidacy with a signed dossier still asks to countersign", () => {
    expect(
      only({ arrivals: [arrival({ candidacy: null, signedOn: "2026-11-02" })] }),
    ).toMatchObject({
      day: "2026-11-02",
      group: "overdue",
      reason: "Dossier signé, à contresigner",
      href: "/benevoles/P-00001/dossier/contresigner",
      action: {
        type: "link",
        label: "Contresigner",
        href: "/benevoles/P-00001/dossier/contresigner",
      },
    });
  });

  it("one person waiting gives Valider, two give Saisir", () => {
    const one = result({ code: "PSE", referenceId: "ref_pse", people: waiting(1) });
    expect(only({ results: [one] })).toMatchObject({
      key: "result:s1",
      kind: "RESULT",
      day: "2026-11-04",
      title: "Personne 1",
      reason: "PSE, résultat à saisir",
      href: "/formations/sessions/s1",
      action: {
        type: "result",
        label: "Valider",
        recordId: "r1",
        code: "PSE",
        name: "Personne 1",
        start: "2026-11-03",
        day: "2026-11-04",
        comesBack: false,
      },
    });
    expect(only({ results: [result({ people: waiting(2) })] })).toMatchObject({
      title: "Résultats PSC",
      reason: "2 inscrits",
      action: { type: "link", label: "Saisir", href: "/formations/sessions/s1" },
    });
  });

  it("a date that is not opened yet leads to the list of the dates", () => {
    expect(only({ results: [result({ sessionId: null })] })).toMatchObject({
      key: "result:ref_psc|2026-11-03",
      href: "/formations?date=ref_psc_2026-11-03",
      action: {
        type: "link",
        label: "Saisir",
        href: "/formations?date=ref_psc_2026-11-03",
      },
    });
  });

  it("a result tells what waits for it, for each person", () => {
    const codes = ["RESULT_PENDING", "TRAINING_EXPIRED", "TRAINING_EXPIRING"];
    expect(only({ results: [result({ people: waiting(2) })] }).tells).toEqual(
      ["p1", "p2"].flatMap((personId) =>
        codes.map((code) => ({ personId, code, referenceId: "ref_psc" })),
      ),
    );
  });

  it("a date before its last day gives no line; on its last day, it does", () => {
    expect(lines({ results: [result({ lastDay: "2026-11-06" })] })).toEqual([]);
    expect(only({ results: [result({ lastDay: TODAY })] }).group).toBe("today");
  });

  it("a mission", () => {
    expect(only({ missions: [mission()] })).toEqual({
      key: "mission:m1",
      kind: "ATTENDANCE",
      day: "2026-11-04",
      group: "overdue",
      title: "Poste du parc",
      reason: "3 présences à confirmer",
      href: "/benevoles/missions/m1",
      action: { type: "link", label: "Confirmer", href: "/benevoles/missions/m1" },
      tells: [],
    });
    expect(only({ missions: [mission({ registered: 1 })] }).reason).toBe("1 présence à confirmer");
    expect(lines({ missions: [mission({ date: "2026-11-06" })] })).toEqual([]);
  });

  it("a pause that ends", () => {
    expect(only({ pauses: [pause()] })).toMatchObject({
      key: "pause:p1",
      kind: "PAUSE",
      reason: "Retour de pause prévu mardi 3 novembre",
      href: "/benevoles/P-00001?onglet=apercu",
      action: {
        type: "pause",
        label: "Changer le statut",
        person: { id: "p1", status: "PAUSED", nivol: null, legacyImport: true },
      },
      tells: [{ personId: "p1", code: "PAUSE_RETURN_PASSED", referenceId: null }],
    });
  });

  it("the gear of a trainee", () => {
    expect(only({ gears: [gear()] })).toMatchObject({
      key: "gear:p1",
      kind: "GEAR",
      reason: "Découverte du matériel",
      href: "/parcours/stagiaires/P-00001",
      action: { type: "gear", label: "Valider", ...person, plannedOn: "2026-11-06" },
      tells: [],
    });
  });
});

describe("arrivalReason", () => {
  const reason = (facts: ArrivalFacts) => arrivalReason(facts, TODAY);

  it("countersigning comes first", () => {
    expect(reason(candidacy({ followUpAt: "2026-11-04" }, { signedOn: "2026-11-05" }))).toEqual({
      kind: "COUNTERSIGN",
      day: "2026-11-04",
      text: "Dossier signé, à contresigner",
    });
  });

  it("the next step, or the usual one of the stage", () => {
    expect(reason(candidacy({ nextAction: null }))).toMatchObject({
      kind: "FOLLOW_UP",
      text: "Faire le point après la rencontre",
    });
  });

  it("the file sent and not signed after the delay, then the idle candidacy", () => {
    const quiet = { followUpAt: null, lastActionOn: "2026-10-20" };
    const sent = { linkSentAt: new Date("2026-10-28T09:00:00.000Z") };
    // The first day the reminder fires: five whole days after.
    expect(reason(candidacy({ ...quiet, stage: "FILE" }, sent))).toEqual({
      kind: "UNSIGNED",
      day: "2026-10-27",
      text: "Dossier envoyé le 28 octobre, pas encore signé",
    });
    expect(reason(candidacy({ followUpAt: null, stage: "FILE" }, sent))?.day).toBe("2026-11-03");
    expect(reason(candidacy(quiet))).toEqual({
      kind: "IDLE",
      day: "2026-10-27",
      text: "Rien depuis le 20 octobre",
    });
  });

  it("not before the delay", () => {
    const facts = candidacy(
      { followUpAt: null, lastActionOn: "2026-10-30" },
      { linkSentAt: new Date("2026-10-31T09:00:00.000Z") },
    );
    expect(reason(facts)).toBeNull();
    expect(arrivalReason(facts, "2026-11-06")).toMatchObject({
      kind: "UNSIGNED",
      day: "2026-11-06",
    });
  });

  it("a coming reminder silences the unsigned dossier and the idle candidacy", () => {
    const old = { lastActionOn: "2026-10-01" };
    const sent = { linkSentAt: new Date("2026-10-02T09:00:00.000Z") };
    expect(reason(candidacy({ ...old, followUpAt: "2026-11-20" }, sent))).toBeNull();
    expect(reason(candidacy({ ...old, followUpAt: TODAY }, sent))).toMatchObject({
      kind: "FOLLOW_UP",
      day: TODAY,
    });
  });

  it("an inactive reminder rule gives no reason", () => {
    const facts = candidacy(
      { followUpAt: null, lastActionOn: "2026-10-01" },
      { linkSentAt: new Date("2026-10-02T09:00:00.000Z") },
    );
    const none = { unsigned: null, idle: null };
    expect(reason({ ...facts, delays: none })).toBeNull();
    expect(reason({ ...facts, delays: { ...none, idle: 7 } })?.kind).toBe("IDLE");
  });

  it("two reasons give one line, with the earliest day", () => {
    const facts = candidacy({ followUpAt: "2026-11-04", lastActionOn: "2026-10-20" });
    expect(reason(facts)).toMatchObject({ kind: "FOLLOW_UP", day: "2026-10-27" });
    expect(lines({ arrivals: [facts] })).toHaveLength(1);
  });

  it("nothing to do without a reason", () => {
    expect(reason(arrival({ candidacy: null }))).toBeNull();
  });
});

const alert = (
  code: AlertCode,
  over: Partial<Pick<LoadedAlert, "personId" | "referenceId" | "subject" | "nivol">> = {},
): LoadedAlert => ({
  code,
  priority: ALERT_RULES[code].priority,
  topic: ALERT_RULES[code].topic,
  personId: "p1",
  referenceId: null,
  subject: "Anne Fictif",
  message: "…",
  href: "/benevoles/P-00001?onglet=apercu",
  ownerId: null,
  nivol: null,
  ...over,
});
const corrections = (
  alerts: LoadedAlert[],
  built: TodayLine[],
  trainees: TraineeStep[],
): CorrectionGroup[] => correctionsOn(alerts, built, trainees, TODAY);
const codes = (groups: CorrectionGroup[]) => groups.flatMap((g) => g.rows.map((r) => r.code));

const passed = (id: string) => ({
  id,
  result: "PASSED" as const,
  date: d("2026-01-10"),
  expiresAt: null,
  cancelledAt: null,
  session: null,
});
/** A trainee who has one module to do; the rest is up to the test. */
const trainee = (
  over: Partial<Omit<TraineeInput, "modules">> & {
    tcas?: TraineeInput["modules"][number]["records"];
  } = {},
): TraineeStep => {
  const { tcas = [], ...input } = over;
  const core = (code: string, records: TraineeInput["modules"][number]["records"]) => ({
    referenceId: `ref_${code.toLowerCase()}`,
    code,
    label: code,
    active: true,
    records,
  });
  return {
    ...person,
    ownerId: null,
    steps: traineeSteps(
      {
        modules: [core("CRB", [passed("a")]), core("TCAS", tcas)],
        gearPlannedOn: null,
        gearDoneOn: null,
        posts: [],
        pse: [],
        arrivalOpen: false,
        ...input,
      },
      d(TODAY),
    ),
  };
};
const registered = (iso: string, result: "REGISTERED" | "TO_CONFIRM" = "REGISTERED") => ({
  id: "x",
  result,
  date: d(iso),
  expiresAt: null,
  cancelledAt: null,
  session: { id: "s", startDate: d(iso), endDate: null, cancelledAt: null },
});

describe("candidateStep: the button of a row of « Candidats »", () => {
  const page = "/benevoles/P-00001?onglet=dossier&voir=arrivee#arrivee";
  const later = "2026-12-20";

  it("the same button as the line of « Aujourd'hui », when there is one", () => {
    for (const facts of [
      arrival(),
      candidacy({ stage: "CONFIRMED", nextAction: "Proposer un café" }),
      candidacy({ stage: "FILE", followUpAt: "2026-11-01" }),
      candidacy({ stage: "GAIA" }),
      candidacy({ stage: "CONFIRMED" }, { signedOn: "2026-11-02" }),
      arrival({ candidacy: null, signedOn: "2026-11-02" }),
    ]) {
      const line = only({ arrivals: [facts] });
      expect(candidateStep(facts, TODAY)).toEqual({
        action: line.action,
        reason: line.reason,
        due: true,
        signed: facts.signedOn !== null,
      });
    }
  });

  it("nothing due: the step that comes next", () => {
    const next = (stage: "FIRST_CONTACT" | "MEETING" | "CONFIRMED" | "FILE" | "GAIA") =>
      candidateStep(candidacy({ stage, followUpAt: later }), TODAY);
    expect(next("FIRST_CONTACT").action).toMatchObject({ type: "arrival", label: "Appeler" });
    expect(next("MEETING").action).toMatchObject({ type: "arrival", label: "Appeler" });
    expect(next("FILE").action).toMatchObject({ type: "arrival", label: "Relancer" });
    expect(next("GAIA").action).toEqual({ type: "link", label: "Ajouter le NIVOL", href: page });
    expect(next("MEETING")).toMatchObject({ due: false, signed: false });
  });

  it.each([
    ["Envoyer le dossier bénévole", true],
    [" envoyer le dossier", true],
    [null, true],
    ["Rappeler après les fêtes", false],
    ["Envoyer un message", false],
  ])("engaged, her row says « %s »: « Envoyer » is %s, due or not", (nextAction, sends) => {
    for (const followUpAt of [later, "2026-11-01", TODAY]) {
      const facts = candidacy({ stage: "CONFIRMED", nextAction, followUpAt });
      const { action, due } = candidateStep(facts, TODAY);
      expect(action).toEqual(
        sends
          ? { type: "link", label: "Envoyer", href: page }
          : expect.objectContaining({ type: "arrival", label: "Appeler" }),
      );
      expect(due).toBe(followUpAt !== later);
    }
    // « Aujourd'hui » keeps its own rule.
    const late = candidacy({ stage: "CONFIRMED", nextAction, followUpAt: "2026-11-01" });
    expect(only({ arrivals: [late] }).action).toMatchObject({ label: "Appeler" });
  });

  it("another stage never sends the dossier, whatever is written", () => {
    const facts = candidacy({ stage: "MEETING", nextAction: "Envoyer le dossier" });
    expect(candidateStep(facts, TODAY).action).toMatchObject({ label: "Appeler" });
  });

  it("the reason says the next step, or the usual one of the stage", () => {
    expect(candidateStep(candidacy({ followUpAt: later }), TODAY).reason).toBe("Proposer une date");
    expect(candidateStep(candidacy({ followUpAt: later, nextAction: null }), TODAY).reason).toBe(
      "Faire le point après la rencontre",
    );
  });

  it("a reminder later in the week is not due yet", () => {
    expect(candidateStep(candidacy({ followUpAt: "2026-11-07" }), TODAY).due).toBe(false);
  });
});

describe("corrections: one fact, told once", () => {
  it("a late point is not an alert as well", () => {
    const late = lines({ points: [point({ scheduledAt: d("2026-11-01") })] });
    expect(corrections([alert("FOLLOW_UP_OVERDUE")], late, [])).toEqual([]);
  });

  it("an expired PSE awaiting its result gives one line", () => {
    const waitingPse = lines({
      results: [result({ code: "PSE", referenceId: "ref_pse", people: waiting(1) })],
    });
    const left = corrections(
      [
        alert("TRAINING_EXPIRED", { referenceId: "ref_pse" }),
        alert("RESULT_PENDING", { referenceId: "ref_pse" }),
        // Another training, another person: other facts.
        alert("TRAINING_EXPIRED", { referenceId: "ref_psc" }),
        alert("TRAINING_EXPIRED", { referenceId: "ref_pse", personId: "p9" }),
      ],
      waitingPse,
      [],
    );
    expect(left.flatMap((g) => g.rows.map((r) => [r.personId, r.referenceId]))).toEqual([
      ["p1", "ref_psc"],
      ["p9", "ref_pse"],
    ]);
  });

  it("a told alert comes back when the line is not mine", () => {
    expect(
      codes(corrections([alert("PAUSE_RETURN_PASSED")], lines({ pauses: [pause()] }), [])),
    ).toEqual([]);
    expect(codes(corrections([alert("PAUSE_RETURN_PASSED")], [], []))).toEqual([
      "PAUSE_RETURN_PASSED",
    ]);
  });

  it("an alert without a line always stays, whatever its rule", () => {
    const all = Object.keys(ALERT_RULES) as AlertCode[];
    const groups = corrections(
      all.map((code) => alert(code)),
      lines({ missions: [mission()], gears: [gear()], todos: [todo()] }),
      [],
    );
    expect(codes(groups)).toEqual(all);
    // By rule, in the order of priority, and a button on each row.
    expect(groups.map((g) => g.priority)).toEqual(all.map((c) => ALERT_RULES[c].priority));
    expect(groups.every((g) => g.rows.every((r) => r.action.label !== ""))).toBe(true);
  });

  it("the button of a row", () => {
    const action = (code: AlertCode) => corrections([alert(code)], [], [])[0]?.rows[0]?.action;
    expect(action("TRAINING_EXPIRED")).toEqual({
      type: "link",
      label: "Inscrire",
      href: "/benevoles/P-00001?onglet=apercu",
    });
    expect(action("NIVOL_INVALID")).toEqual({ type: "nivol", label: "Corriger", nivol: null });
    const wrong = corrections([alert("NIVOL_INVALID", { nivol: "123" })], [], []);
    // The dialog starts from the wrong one.
    expect(wrong[0]?.rows[0]?.action).toMatchObject({ nivol: "123" });
    expect(action("B3_DUE")).toEqual({ type: "b3", label: "Vérifier" });
    expect(action("PROFILE_INCOMPLETE")).toMatchObject({ type: "link", label: "Compléter" });
    expect(action("ERASURE_PENDING")).toMatchObject({ type: "link", label: "Voir l'arrivée" });
    expect(action("PURGE_DUE")).toEqual({ type: "link", label: "Voir", href: "/admin/purge" });
  });
});

describe("corrections: trainees", () => {
  const core = alert("CORE_INCOMPLETE");
  const rows = (step: TraineeStep, built: TodayLine[] = [], alerts = [core]) =>
    corrections(alerts, built, [step]).flatMap((g) => g.rows);

  it("one row per trainee, no CORE_INCOMPLETE beside it", () => {
    expect(rows(trainee())).toMatchObject([
      {
        code: "TRAINEE",
        personId: "p1",
        subject: "Anne Fictif",
        message: "Manque : TCAS.",
        action: { type: "link", label: "Inscrire", href: "/parcours/stagiaires/P-00001" },
      },
    ]);
    // Somebody else keeps hers.
    expect(rows(trainee(), [], [core, alert("CORE_INCOMPLETE", { personId: "p9" })])).toHaveLength(
      2,
    );
  });

  it("the word of each step", () => {
    const done = { tcas: [passed("b")] };
    const post = {
      state: "PRESENT" as const,
      role: "TRAINEE" as const,
      removedAt: null,
      mission: {
        id: "m",
        type: "POSTE" as const,
        name: "Poste",
        date: d("2026-10-01"),
        cancelledAt: null,
      },
    };
    const label = (step: TraineeStep) => rows(step)[0]?.action.label;
    expect(label(trainee(done))).toBe("Fixer");
    expect(label(trainee({ ...done, gearDoneOn: d("2026-10-01") }))).toBe("Placer");
    expect(label(trainee({ ...done, gearDoneOn: d("2026-10-01"), posts: [post] }))).toBe(
      "Inscrire au PSE",
    );
  });

  it("a past post still « Inscrit » is a presence to confirm, not a post to find", () => {
    const at = (iso: string, over: Partial<TraineePost> = {}, cancelledAt: Date | null = null) => ({
      state: "REGISTERED" as const,
      role: "TRAINEE" as const,
      removedAt: null,
      mission: { id: "m", type: "POSTE" as const, name: "Poste", date: d(iso), cancelledAt },
      ...over,
    });
    const label = (post: ReturnType<typeof at>, over: Partial<TraineeInput> = {}) =>
      rows(
        trainee({ tcas: [passed("b")], gearDoneOn: d("2026-10-01"), posts: [post], ...over }),
        [],
        [],
      )[0]?.action.label;
    expect(label(at("2026-11-01"))).toBeUndefined();
    // What comes after it still counts.
    expect(label(at("2026-11-01"), { arrivalOpen: true })).toBe("Finir l'arrivée");
    // Not a registration that waits for anything.
    expect(label(at("2026-11-01", { state: "ABSENT" }))).toBe("Placer");
    expect(label(at("2026-11-01", { removedAt: d("2026-11-02") }))).toBe("Placer");
    expect(label(at("2026-11-01", { role: "VOLUNTEER" }))).toBe("Placer");
    expect(label(at("2026-11-01", {}, d("2026-10-30")))).toBe("Placer");
  });

  const arriving = trainee({
    tcas: [passed("b")],
    gearPlannedOn: d("2026-11-10"),
    arrivalOpen: true,
  });

  it("an arrival to finish has one row, or the line that tells it", () => {
    expect(rows(arriving, [], [])).toMatchObject([
      {
        code: "TRAINEE",
        message: "Arrivée à finir avant le PSE.",
        href: "/parcours/stagiaires/P-00001",
        action: {
          type: "link",
          label: "Finir l'arrivée",
          href: "/benevoles/P-00001?onglet=dossier&voir=arrivee#arrivee",
        },
      },
    ]);
    const line = lines({ arrivals: [arrival()] });
    expect(line).toHaveLength(1);
    expect(rows(arriving, line, [])).toEqual([]);
    // The line of somebody else says nothing of her.
    const other = lines({
      arrivals: [arrival({ personId: "p9" })],
    });
    expect(rows(arriving, other, [])).toHaveLength(1);
  });

  it("an arrival to finish and its late reminder are one row", () => {
    const late = alert("CANDIDACY_FOLLOW_UP_LATE");
    expect(rows(arriving, [], [late]).map((r) => r.code)).toEqual(["CANDIDACY_FOLLOW_UP_LATE"]);
    expect(codes(matchingCorrections([late], [arriving]))).toEqual(["CANDIDACY_FOLLOW_UP_LATE"]);
    expect(codes(matchingCorrections([], [arriving]))).toEqual(["TRAINEE"]);
  });

  it("another step to do is not hidden by the line of her arrival", () => {
    const line = lines({ arrivals: [arrival()] });
    expect(rows(trainee({ arrivalOpen: true }), line, [])[0]?.action.label).toBe("Inscrire");
  });

  it("every module dated, the rest planned: no row, and no alert", () => {
    expect(
      rows(trainee({ tcas: [registered("2026-11-20")], gearPlannedOn: d("2026-11-10") })),
    ).toEqual([]);
  });

  it("registered for the PSE with a missing module", () => {
    expect(rows(trainee({ pse: [registered("2026-11-25")] }))[0]?.message).toBe(
      "TCAS n'a plus de date. Son inscription au PSE est à vérifier.",
    );
  });

  it("a module whose result I enter from a line is not to register as well", () => {
    const declared = { ...registered("2026-09-01", "TO_CONFIRM"), session: null };
    const line = lines({
      results: [
        result({ sessionId: null, referenceId: "ref_tcas", code: "TCAS", people: waiting(1) }),
      ],
    });
    expect(rows(trainee({ tcas: [declared] }))[0]?.message).toBe("TCAS : diplôme à confirmer.");
    // The next step takes its place, or nothing.
    expect(rows(trainee({ tcas: [declared] }), line)[0]?.action.label).toBe("Fixer");
    expect(rows(trainee({ tcas: [declared], gearPlannedOn: d("2026-11-10") }), line)).toEqual([]);
  });

  it("a module past its date that no line tells keeps the alert", () => {
    // More than a year: no longer « résultat à saisir », and the module still counts as dated.
    const old = trainee({
      tcas: [registered("2025-06-01", "TO_CONFIRM")],
      gearPlannedOn: d("2026-11-10"),
    });
    expect(rows(old).map((r) => r.code)).toEqual(["CORE_INCOMPLETE"]);
    // Nor does a row about another step replace it.
    const gearToo = trainee({ tcas: [registered("2025-06-01", "TO_CONFIRM")] });
    expect(rows(gearToo).map((r) => [r.code, r.action.label])).toEqual([
      ["CORE_INCOMPLETE", "Inscrire"],
      ["TRAINEE", "Fixer"],
    ]);
  });

  it("an expired module gives its priority to the row, and the row says it", () => {
    const lost = { ...passed("b"), expiresAt: d("2026-10-31") };
    const expired = alert("TRAINING_EXPIRED", { referenceId: "ref_tcas" });
    const groupsOf = (alerts: LoadedAlert[], ...steps: TraineeStep[]) =>
      corrections(alerts, [], steps);
    const [group] = groupsOf([core, expired], trainee({ tcas: [lost] }));
    expect(group).toMatchObject({ code: "TRAINEE", priority: "HIGH" });
    expect(group?.rows).toMatchObject([{ priority: "HIGH", message: "Formation expirée : TCAS." }]);
    // Without a pass that expired: as « Tronc commun incomplet ».
    expect(groupsOf([core], trainee())[0]).toMatchObject({
      priority: "MEDIUM",
      rows: [{ priority: "MEDIUM", message: "Manque : TCAS." }],
    });
    // Registered for the PSE: both are said.
    expect(
      groupsOf([expired], trainee({ tcas: [lost], pse: [registered("2026-11-25")] }))[0]?.rows[0]
        ?.message,
    ).toBe("Formation expirée : TCAS. Son inscription au PSE est à vérifier.");
  });

  it("the trainees come with the priority of their most urgent row, that row first", () => {
    const lost = { ...passed("b"), expiresAt: d("2026-10-31") };
    const urgent = { ...trainee({ tcas: [lost] }), personId: "p2", ref: "P-00002" };
    const groups = corrections(
      [
        alert("TRAINING_EXPIRED", { personId: "p2", referenceId: "ref_tcas" }),
        alert("NIVOL_INVALID"),
        alert("PROFILE_INCOMPLETE"),
      ],
      [],
      [trainee(), urgent],
    );
    const order = groups.map((g) => ALERT_PRIORITIES.indexOf(g.priority));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(groups.find((g) => g.code === "TRAINEE")?.rows.map((r) => r.personId)).toEqual([
      "p2",
      "p1",
    ]);
  });

  it("an expired core module is told by her row; the other expired trainings stay", () => {
    const expired = (referenceId: string, personId = "p1") =>
      alert("TRAINING_EXPIRED", { referenceId, personId });
    const step = trainee({ tcas: [{ ...passed("b"), expiresAt: d("2026-10-31") }] });
    expect(
      rows(
        step,
        [],
        [core, expired("ref_tcas"), expired("ref_psc"), expired("ref_tcas", "p9")],
      ).map((r) => [r.code, r.personId, r.referenceId]),
    ).toEqual([
      ["TRAINING_EXPIRED", "p1", "ref_psc"],
      ["TRAINING_EXPIRED", "p9", "ref_tcas"],
      ["TRAINEE", "p1", null],
    ]);
    // Only a row that names it: here a new date is set, and the row is about the gear.
    const dated = trainee({
      tcas: [{ ...passed("b"), expiresAt: d("2026-10-31") }, registered("2026-11-20")],
    });
    expect(rows(dated, [], [expired("ref_tcas")]).map((r) => r.code)).toEqual([
      "TRAINING_EXPIRED",
      "TRAINEE",
    ]);
    // « Toutes »: the alert is there already.
    expect(codes(matchingCorrections([expired("ref_tcas")], [step]))).toEqual(["TRAINING_EXPIRED"]);
    expect(codes(matchingCorrections([expired("ref_psc")], [step]))).toEqual([
      "TRAINING_EXPIRED",
      "TRAINEE",
    ]);
  });
});

describe("matchingCorrections: « Toutes », or a view by rule or person", () => {
  it("every alert, those told by a line and the trainees included, each fact once", () => {
    const all = [alert("CORE_INCOMPLETE"), alert("FOLLOW_UP_OVERDUE")];
    expect(codes(matchingCorrections(all, [trainee()]))).toEqual([
      "CORE_INCOMPLETE",
      "FOLLOW_UP_OVERDUE",
    ]);
    // Nothing of the alerts says that the gear has no date.
    const step = trainee({ tcas: [passed("b")] });
    expect(codes(matchingCorrections([], [step]))).toEqual(["TRAINEE"]);
    expect(codes(matchingCorrections([alert("CORE_INCOMPLETE")], [step]))).toEqual([
      "CORE_INCOMPLETE",
      "TRAINEE",
    ]);
  });
});
