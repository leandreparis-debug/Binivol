import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import type { CandidacyStage, PersonStatus, Profile } from "@/generated/prisma/enums";
import { DEFAULT_INDICATORS } from "@/lib/indicators";
import { loadAlertPeople, loadAlertReferences } from "@/server/alerts/load";
import { statesOf } from "@/server/alerts/rules";
import { loadActor } from "@/server/auth/loadActor";
import { automationSettings } from "@/server/automationSettings";
import { ARRIVAL_PERIODS, cohortQuarters } from "@/server/dashboard/aggregates";
import {
  figureHref,
  parseFigureQuery,
  PEOPLE_FIGURES,
  type FigureQuery,
} from "@/server/dashboard/peopleFigures";
import { createDb, type DbOrTx } from "@/server/db";
import { dossiersToCountersign } from "@/server/dossier/store";
import { authorize, ForbiddenError } from "@/server/policy/can";
import { topicFunctionSql, type PersonTopic } from "@/server/policy/concern";
import type { Actor } from "@/server/policy/types";
import { isValidState } from "@/server/qualification";
import { alertsPage, parseAlertFilters } from "@/server/services/alerts";
import { candidacyBoard } from "@/server/services/candidacies";
import { dashboardFor } from "@/server/services/dashboard";
import { listDirectory, parseDirectoryQuery } from "@/server/services/directory";
import { dlusDashboard } from "@/server/services/dlusDashboard";
import { followUpBoard } from "@/server/services/followUps";
import { countFigures, figureContext, figurePeople } from "@/server/services/peopleFigures";
import { trainingDates } from "@/server/services/trainingDates";
import { loadTrainingNeeds } from "@/server/services/trainingNeeds";
import { coreCodesFor } from "@/server/trainees";
import type { NeedReason } from "@/server/trainingNeeds";
import { makePerson, makeReference, testNivol } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";
import { seedDemo, seedUserEmail, USERS } from "../../../../prisma/seed/index";

// The real policy, except in the test that makes it refuse (it allows every active account).
vi.mock(import("@/server/policy/can"), async (load) => {
  const real = await load();
  return { ...real, authorize: vi.fn(real.authorize) };
});

/** The figures of « Effectifs » and the people behind them, on fictional data. */
const db = getTestDb();
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");

const actors: Actor[] = [];
let actor: Actor;

beforeAll(async () => {
  await seedDemo(db, { today: TODAY });
  for (const { key } of USERS) {
    const user = await db.user.findUnique({ where: { email: seedUserEmail(key) } });
    const loaded = user && (await loadActor(db, user.id));
    if (loaded) actors.push(loaded);
  }
  const [first] = actors;
  if (!first) throw new Error("no account");
  actor = first;
}, 180_000);

type PersonData = Partial<Prisma.PersonUncheckedCreateInput>;
const volunteer = (data: PersonData = {}) =>
  makePerson(db, { status: "ACTIVE", nivol: testNivol(), entryDate: day("2020-01-01"), ...data });

const query = (voir: FigureQuery["voir"], rest: Partial<FigureQuery> = {}): FigureQuery => ({
  voir,
  periode: "12mois",
  mois: null,
  cle: null,
  ...rest,
});
const listed = async (voir: FigureQuery["voir"], rest: Partial<FigureQuery> = {}) =>
  (await figurePeople(db, actor, query(voir, rest), TODAY)).people.map((p) => p.ref);

const paramsOf = (href: string) =>
  Object.fromEntries(new URL(href, "http://localhost").searchParams);

/** Every `{ value, href }` of the dashboard, wherever it is. */
function figuresIn(node: unknown): { value: number; href: string }[] {
  if (node === null || typeof node !== "object") return [];
  const { value, href } = node as { value?: unknown; href?: unknown };
  const own = typeof value === "number" && typeof href === "string" ? [{ value, href }] : [];
  return [...own, ...Object.values(node).flatMap(figuresIn)];
}

/** The number of people on the page a figure opens. */
async function lengthOf(href: string, who: Actor): Promise<number> {
  const params = paramsOf(href);
  if (href.startsWith("/chiffres/liste?")) {
    return (await figurePeople(db, who, parseFigureQuery(params), TODAY)).people.length;
  }
  if (href.startsWith("/benevoles?")) {
    return (await listDirectory(db, who, parseDirectoryQuery(params), { day: TODAY })).total;
  }
  if (!href.startsWith("/candidats?")) throw new Error(href);
  const board = await candidacyBoard(
    db,
    who,
    {
      owner: params.responsable === "tous" ? "all" : "me",
      overdueOnly: params.retard === "1",
      source: null,
      showAbandoned: false,
    },
    TODAY,
  );
  return board.cards.filter((c) => !params.etape || c.stage === params.etape).length;
}

describe("the address of a figure", () => {
  it("reads back what it wrote", () => {
    const q = query("departs", { periode: "annee", mois: "2026-03", cle: "mutation" });
    expect(parseFigureQuery(paramsOf(figureHref(q)))).toEqual(q);
    expect(figureHref(query("anciennete"))).toBe("/chiffres/liste?voir=anciennete&periode=12mois");
  });

  it("falls back on the arrivals of 12 months, and drops what it cannot read", () => {
    expect(parseFigureQuery({})).toEqual(query("arrivees"));
    expect(
      parseFigureQuery({ voir: "naissances", periode: "toujours", mois: "2026-13", cle: "a b'" }),
    ).toEqual(query("arrivees"));
    expect(parseFigureQuery({ voir: ["departs", "expire"], mois: ["2026-02"] })).toEqual(
      query("departs", { mois: "2026-02" }),
    );
  });
});

/*
 * Removed with the old blocks: who each old figure counted, read the way the
 * block read it, and who its new place lists.
 */
describe("the old blocks", () => {
  interface Home {
    /** The figure of the old block that must equal `old`. */
    figure: number | undefined;
    old: string[];
    new: string[];
    /** Whom the block could show: its function follows them, with these statuses. */
    shown: Set<string>;
  }

  it("every list of the old blocks has a new home", async () => {
    const ctx = { day: TODAY, newVolunteerMonths: 12 };
    const holder = async (key: string) => {
      const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
      const found = actors.find((a) => a.userId === user.id);
      if (!found) throw new Error(key);
      return found;
    };
    const statsOf = async (key: string) => {
      const [block] = await dashboardFor(db, await holder(key), TODAY);
      return Object.fromEntries(block?.stats.map((s) => [s.label, s.value]) ?? []);
    };
    const followed = async (topic: PersonTopic, profile: Profile, statuses: PersonStatus[]) => {
      const rows = await db.$queryRaw<{ id: string; ref: string }[]>`
        SELECT p.id, p.ref FROM persons p
        WHERE ${topicFunctionSql(topic, profile, ctx)} AND p.archived_at IS NULL
          AND p.status::text = ANY(${statuses}::text[])`;
      return { ids: rows.map((r) => r.id), refs: new Set(rows.map((r) => r.ref)) };
    };
    const references = await loadAlertReferences(db);
    const statesFor = async (ids: string[]) => {
      const { people } = await loadAlertPeople(db, ids, TODAY);
      return people.flatMap((p) =>
        [...statesOf(p, TODAY, 60)].map(([id, state]) => ({
          ref: p.ref,
          code: references.get(id)?.code ?? "",
          state,
        })),
      );
    };
    const directory = async (address: string) => {
      const q = parseDirectoryQuery(paramsOf(`/benevoles?${address}`));
      return (await listDirectory(db, actor, q, { day: TODAY, pageSize: 1000 })).rows.map(
        (r) => r.ref,
      );
    };
    const dates = await trainingDates(db, actor, TODAY);
    /** Already on a date: she left « À inscrire » for « Dates à venir ». */
    const registered = dates.upcoming.flatMap((d) => d.people.map((p) => `${p.ref} ${d.code}`));
    const needs = (await loadTrainingNeeds(db, actor, TODAY)).flatMap((g) =>
      g.people.map((p) => ({ line: `${p.ref} ${g.code}`, kinds: p.reasons.map((r) => r.kind) })),
    );
    const needing = (codes: string[], ...kinds: NeedReason["kind"][]) =>
      needs
        .filter((n) => codes.includes(n.line.split(" ")[1] ?? ""))
        .filter((n) => n.kinds.some((k) => kinds.includes(k)))
        .map((n) => n.line);
    const homes: Record<string, Home> = {};

    // DIAMANT
    const joining = await followed("integration", "DIAMANT", [
      "CANDIDATE",
      "ACTIVE",
      "PAUSED",
      "SUSPENDED",
      "LEFT",
      "INACTIVE",
    ]);
    const diamant = await statsOf("diamant");
    const refsOf = async (where: Prisma.PersonWhereInput) =>
      (await db.person.findMany({ where, select: { ref: true } })).map((p) => p.ref);
    const candidates = (overdueOnly: boolean) =>
      candidacyBoard(
        db,
        actor,
        { owner: "all", overdueOnly, source: null, showAbandoned: false },
        TODAY,
      ).then((b) => b.cards);
    homes["Relances échues"] = {
      figure: diamant["Relances échues"],
      old: await refsOf({
        id: { in: joining.ids },
        candidacies: { some: { closedAt: null, followUpAt: { lt: TODAY } } },
      }),
      new: (await candidates(true)).map((c) => c.ref),
      shown: joining.refs,
    };
    const signed = await dossiersToCountersign(db);
    homes["Dossiers à contresigner"] = {
      figure: diamant["Dossiers à contresigner"],
      old: await refsOf({ id: { in: signed.filter((id) => joining.ids.includes(id)) } }),
      new: await listed("contresigner"),
      shown: joining.refs,
    };
    const points = (followedBy?: Profile) =>
      followUpBoard(db, actor, { owner: "all", ...(followedBy && { followedBy }) }, TODAY);
    const ofDiamant = await points("DIAMANT");
    homes["Points de suivi à venir"] = {
      figure: diamant["Points de suivi à venir"],
      old: ofDiamant.filter((f) => f.bucket !== "overdue").map((f) => f.ref),
      new: (await points()).filter((f) => f.bucket !== "overdue").map((f) => f.ref),
      shown: joining.refs,
    };
    homes["Points de suivi"] = {
      figure: ofDiamant.length,
      old: ofDiamant.map((f) => f.ref),
      new: (await points()).map((f) => f.ref),
      shown: joining.refs,
    };
    homes["Nouveaux bénévoles"] = {
      figure: diamant["Nouveaux bénévoles"],
      old: await refsOf({
        id: { in: joining.ids },
        status: "ACTIVE",
        entryDate: { gt: day("2025-11-06") },
      }),
      new: await listed("anciennete", { cle: "moins-1" }),
      shown: joining.refs,
    };
    const board = await candidates(false);
    const [old] = await dashboardFor(db, await holder("diamant"), TODAY);
    const { integration, retention } = await dlusDashboard(db, actor, { day: TODAY });
    for (const { stage, count } of old?.funnel ?? []) {
      const open = await refsOf({
        id: { in: joining.ids },
        candidacies: { some: { stage, closedAt: null } },
      });
      homes[`Entonnoir ${stage}`] = {
        figure: count,
        old: open,
        new: board.filter((c) => c.stage === stage).map((c) => c.ref),
        shown: joining.refs,
      };
      expect(integration.funnel.find((f) => f.stage === stage)?.value).toBeGreaterThanOrEqual(
        count,
      );
    }
    expect(retention.cohorts.map((c) => c.label)).toEqual(old?.cohorts?.map((c) => c.label));
    for (const [i, { start, end, key }] of cohortQuarters(TODAY).entries()) {
      homes[`Fidélisation ${key}`] = {
        figure: old?.cohorts?.[i]?.entered,
        old: await refsOf({ id: { in: joining.ids }, entryDate: { gte: start, lt: end } }),
        new: await listed("fidelisation", { cle: key }),
        shown: joining.refs,
      };
    }

    // ACTION, LASER, FORMAT GP
    const available: PersonStatus[] = ["ACTIVE", "PAUSED"];
    const action = await followed("training", "ACTION", available);
    const actionStates = await statesFor(action.ids);
    const actionStats = await statsOf("action");
    const valid = (states: typeof actionStates, code: string) =>
      states.filter((s) => s.code === code && isValidState(s.state.status)).map((s) => s.ref);
    homes["PSE valides"] = {
      figure: actionStats["PSE valides"],
      old: valid(actionStates, "PSE"),
      new: await directory("qualification=PSE"),
      shown: action.refs,
    };
    const expiring = (states: typeof actionStates, codes: string[]) =>
      states
        .filter((s) => codes.includes(s.code) && s.state.status === "EXPIRING")
        .map((s) => `${s.ref} ${s.code}`);
    homes["PSE qui expirent"] = {
      figure: actionStats["PSE qui expirent"],
      old: expiring(actionStates, ["PSE"]),
      new: needing(["PSE"], "EXPIRING"),
      shown: action.refs,
    };
    const { coreTrainingCodes } = await automationSettings(db);
    const { people: team } = await loadAlertPeople(db, action.ids, TODAY);
    const incomplete = await alertsPage(
      db,
      actor,
      parseAlertFilters({ pour: "tous", regle: "CORE_INCOMPLETE" }),
      TODAY,
    );
    homes["Tronc commun incomplet"] = {
      figure: actionStats["Tronc commun incomplet"],
      old: team
        .filter((p) =>
          coreCodesFor(coreTrainingCodes, p.trainee).some(
            (code) => !valid(actionStates, code).includes(p.ref),
          ),
        )
        .map((p) => p.ref),
      new: await refsOf({ id: { in: incomplete?.alerts.flatMap((a) => a.personId ?? []) ?? [] } }),
      shown: action.refs,
    };
    homes["Équipiers disponibles"] = {
      figure: actionStats["Équipiers disponibles"],
      old: [...(await followed("training", "ACTION", ["ACTIVE"])).refs],
      new: await directory("statut=ACTIVE&perimetre=ACTION"),
      shown: action.refs,
    };
    const laser = await followed("training", "LASER", available);
    const laserStates = await statesFor(laser.ids);
    const laserStats = await statsOf("laser");
    homes["TCAU valides"] = {
      figure: laserStats["TCAU valides"],
      old: valid(laserStates, "TCAU"),
      new: await directory("qualification=TCAU"),
      shown: laser.refs,
    };
    homes["CI et CI SDIS nommés"] = {
      figure: laserStats["CI et CI SDIS nommés"],
      old: (
        await db.appointment.findMany({
          where: {
            personId: { in: laser.ids },
            cancelledAt: null,
            reference: { code: { in: ["CI", "CI_SDIS"] } },
            OR: [{ startDate: null }, { startDate: { lte: TODAY } }],
            AND: [{ OR: [{ endDate: null }, { endDate: { gte: TODAY } }] }],
          },
          select: { person: { select: { ref: true } }, reference: { select: { code: true } } },
        })
      ).map((a) => `${a.person.ref} ${a.reference.code}`),
      new: (
        await Promise.all(
          ["CI", "CI_SDIS"].map(async (cle) =>
            (await listed("nomination", { cle })).map((ref) => `${ref} ${cle}`),
          ),
        )
      ).flat(),
      shown: laser.refs,
    };
    const laserCodes = (
      await db.referenceItem.findMany({ where: { perimeters: { has: "LASER" }, kind: "TRAINING" } })
    ).map((r) => r.code);
    homes["Expirations à venir"] = {
      figure: laserStats["Expirations à venir"],
      old: expiring(laserStates, laserCodes),
      new: needing(laserCodes, "EXPIRING"),
      shown: laser.refs,
    };
    const trainers = await followed("training", "FORMAT_GP", available);
    const trainerStates = await statesFor(trainers.ids);
    const trainerStats = await statsOf("format-gp");
    homes["Formateurs et assistants actifs"] = {
      figure: trainerStats["Formateurs et assistants actifs"],
      old: [...(await followed("training", "FORMAT_GP", ["ACTIVE"])).refs],
      new: await directory("statut=ACTIVE&perimetre=FORMAT_GP"),
      shown: trainers.refs,
    };
    homes["Recyclages à faire"] = {
      figure: trainerStats["Recyclages à faire"],
      old: trainerStates
        .filter((s) => ["FCPSE", "FCCI"].includes(s.code))
        .filter((s) => s.state.status === "EXPIRING" || s.state.status === "EXPIRED")
        .map((s) => `${s.ref} ${s.code}`),
      new: needing(["FCPSE", "FCCI"], "EXPIRING", "EXPIRED"),
      shown: trainers.refs,
    };

    // FORMAT
    const everybody = await followed("training", "FORMAT", ["ACTIVE", "PAUSED", "SUSPENDED"]);
    const format = await statsOf("format");
    const upcoming = await db.trainingSession.findMany({
      where: { cancelledAt: null, startDate: { gte: TODAY } },
      select: { id: true },
    });
    homes["Dates à venir"] = {
      figure: format["Dates à venir"],
      old: upcoming.map((s) => s.id),
      new: dates.upcoming.flatMap((d) => d.sessionId ?? []),
      shown: new Set(),
    };
    homes["Résultats à reporter"] = {
      figure: format["Résultats à reporter"],
      old: (await statesFor(everybody.ids))
        .filter((s) => s.state.pendingResult)
        .map((s) => `${s.ref} ${s.code}`),
      new: dates.toEnter.flatMap((d) =>
        d.people.flatMap((p) => (p.result === "REGISTERED" ? `${p.ref} ${d.code}` : [])),
      ),
      shown: everybody.refs,
    };
    homes["Demandes enregistrées"] = {
      figure: format["Demandes enregistrées"],
      old: (
        await db.trainingWish.findMany({
          where: { personId: { in: everybody.ids }, status: { in: ["OPEN", "WAITLISTED"] } },
          select: { person: { select: { ref: true } }, reference: { select: { code: true } } },
        })
      ).map((w) => `${w.person.ref} ${w.reference.code}`),
      new: needing(
        [...references.values()].map((r) => r.code),
        "WISH",
      ),
      shown: everybody.refs,
    };

    const sorted = (list: string[]) => [...new Set(list)].sort();
    // An undated PSE whose known expiry is over: the block took it as valid, every list says expired.
    const expired = ["PSE valides P-00049"];
    const report = Object.entries(homes).map(([label, h]) => ({
      label,
      figure: h.figure,
      old: h.old.length,
      new: sorted(h.new).length,
      lost: sorted(h.old)
        .filter((x) => !h.new.includes(x) && !registered.includes(x))
        .filter((x) => !expired.includes(`${label} ${x}`)),
      // Somebody the block could have shown, and did not.
      unexplained: sorted(h.new)
        .filter((x) => !h.old.includes(x))
        .filter((x) => h.shown.size === 0 || h.shown.has(x.split(" ")[0] ?? "")),
    }));
    for (const r of report) {
      expect(r).toMatchObject({ figure: r.old, lost: [], unexplained: [] });
    }
  }, 120_000);
});

describe("a figure and its list", () => {
  it("every figure equals the length of its list, for every key, month, band and quarter", async () => {
    const first = await dlusDashboard(db, actor, { day: TODAY });
    const figures = new Map<string, number>();
    const add = (dash: unknown) => {
      for (const { value, href } of figuresIn(dash)) {
        const known = figures.get(href);
        if (known !== undefined) expect(known, href).toBe(value);
        figures.set(href, value);
      }
    };
    for (const period of ARRIVAL_PERIODS) {
      const dash = await dlusDashboard(db, actor, { day: TODAY, period });
      add(dash);
      // The period of the page stays in every list it opens.
      const lists = figuresIn(dash).filter((f) => f.href.startsWith("/chiffres/liste?"));
      expect(new Set(lists.map((f) => paramsOf(f.href).periode))).toEqual(new Set([period]));
    }
    for (const { key } of first.evolution.choices) {
      add(await dlusDashboard(db, actor, { day: TODAY, evolution: key }));
    }
    const opened = new Set([...figures.keys()].map((href) => paramsOf(href).voir));
    for (const voir of PEOPLE_FIGURES) expect(opened).toContain(voir);
    for (const [href, value] of figures) expect(await lengthOf(href, actor), href).toBe(value);
    // The seed gives something to compare in each family.
    for (const voir of PEOPLE_FIGURES.filter((v) => v !== "entree-inconnue")) {
      const values = [...figures].filter(([href]) => paramsOf(href).voir === voir);
      expect(Math.max(...values.map(([, value]) => value)), voir).toBeGreaterThan(0);
    }
  }, 120_000);

  it("same figures and lists for every account", async () => {
    expect(actors.length).toBeGreaterThan(5);
    const reference = await dlusDashboard(db, actor, { day: TODAY });
    const lists = PEOPLE_FIGURES.map((voir) => query(voir));
    const people = await Promise.all(lists.map((q) => figurePeople(db, actor, q, TODAY)));
    const noFunction: Actor = { ...actor, profiles: new Set() };
    for (const other of [...actors, noFunction]) {
      expect(await dlusDashboard(db, other, { day: TODAY })).toEqual(reference);
      expect(await Promise.all(lists.map((q) => figurePeople(db, other, q, TODAY)))).toEqual(
        people,
      );
    }
  }, 120_000);

  it("an unknown key, or a month outside the period, lists nobody", async () => {
    for (const voir of PEOPLE_FIGURES.filter(
      (v) => v !== "contresigner" && v !== "entree-inconnue",
    ))
      expect(await listed(voir, { cle: "inconnu-au-bataillon" }), voir).toEqual([]);
    expect(await listed("arrivees", { mois: "2019-01" })).toEqual([]);
    expect(await listed("evolution", { mois: "2019-01" })).toEqual([]);
  });

  it("says that a key is unknown, or that a month is outside the period", async () => {
    const titleOf = async (voir: FigureQuery["voir"], rest: Partial<FigureQuery>) =>
      (await figurePeople(db, actor, query(voir, rest), TODAY)).title;
    for (const voir of PEOPLE_FIGURES.filter(
      (v) => v !== "contresigner" && v !== "entree-inconnue",
    ))
      for (const cle of ["inconnu-au-bataillon", "constructor", "toString"])
        expect(await titleOf(voir, { cle }), `${voir} ${cle}`).toBe("Liste inconnue");
    for (const voir of ["arrivees", "departs", "integration", "evolution"] as const) {
      expect(await titleOf(voir, { mois: "2019-01" }), voir).toBe("Hors de cette période");
    }
    expect(await titleOf("arrivees", { mois: "2026-03", cle: "secours" })).toBe(
      "Arrivées, Secours, mars 2026",
    );
    expect(await titleOf("fidelisation", { cle: "2025-T3-restes" })).toBe(
      "Restés un an, arrivées T3 2025",
    );
    expect(await titleOf("anciennete", {})).toBe("Ancienneté");
  });

  it("no question, no figure: a reference list without any function", async () => {
    const ctx = await figureContext(db, [], TODAY);
    expect(await countFigures(db, actor, [], ctx)).toEqual([]);
  });

  it("stops before reading anything when the policy refuses", async () => {
    const closed = createDb(resolveTestDatabaseUrl());
    await closed.$disconnect();
    const silent = new Proxy(closed, {
      get: () => {
        throw new Error("read before the authorisation");
      },
    }) as DbOrTx;
    vi.mocked(authorize).mockImplementationOnce(() => {
      throw new ForbiddenError("dashboard.dlus.read", "refused by the test");
    });
    await expect(figurePeople(silent, actor, query("arrivees"), TODAY)).rejects.toThrow(
      ForbiddenError,
    );
    expect(authorize).toHaveBeenLastCalledWith(actor, "dashboard.dlus.read");
  });
});

describe("valid trainings and the trend", () => {
  async function withPasses(passes: { date: string | null; expiresAt: string | null }[]) {
    const pse = await db.referenceItem.findUniqueOrThrow({ where: { code: "PSE" } });
    const person = await volunteer();
    for (const p of passes) {
      await db.trainingRecord.create({
        data: {
          personId: person.id,
          referenceId: pse.id,
          result: "PASSED",
          date: p.date && day(p.date),
          expiresAt: p.expiresAt && day(p.expiresAt),
        },
      });
    }
    return person.ref;
  }
  const at = (mois: string | null) => listed("evolution", { cle: "SECOURISTES", mois });

  it("an undated pass does not hide an expired one", async () => {
    const undated = { date: null, expiresAt: null };
    const expired = await withPasses([undated, { date: "2024-09-15", expiresAt: "2025-09-15" }]);
    const valid = await withPasses([undated, { date: "2026-09-15", expiresAt: "2027-09-15" }]);
    const onlyUndated = await withPasses([undated]);
    const now = await at(null);
    expect(now).not.toContain(expired);
    expect(now).toEqual(expect.arrayContaining([valid, onlyUndated]));
    // The same rule in the past: expired on 31/12/2025; the pass of 2026 was not known yet.
    const past = await at("2025-12");
    expect(past).not.toContain(expired);
    expect(past).toEqual(expect.arrayContaining([valid, onlyUndated]));
  });

  it("the most recent dated pass counts, and expires soon only when nothing lasts longer", async () => {
    const renewed = await withPasses([
      { date: "2024-11-20", expiresAt: "2026-11-20" },
      { date: "2026-10-01", expiresAt: "2027-10-01" },
    ]);
    const soon = await withPasses([
      { date: null, expiresAt: null },
      { date: "2025-11-20", expiresAt: "2026-11-20" },
    ]);
    const { title, people } = await figurePeople(
      db,
      actor,
      query("expire", { cle: "SECOURISTES" }),
      TODAY,
    );
    expect(title).toBe("Secouristes : expirent sous 60 jours");
    expect(people.map((p) => p.ref)).not.toContain(renewed);
    expect(people.find((p) => p.ref === soon)?.detail).toBe("Expire le 20/11/2026");
  });

  it("no variation for a registration indicator", async () => {
    const { indicators, evolution } = await dlusDashboard(db, actor, { day: TODAY });
    for (const def of DEFAULT_INDICATORS) {
      const figure = indicators.find((i) => i.key === def.key);
      expect(figure?.past !== null, def.key).toBe(def.kind === "valid");
      expect(figure?.expiring !== null, def.key).toBe(def.kind === "valid");
    }
    expect(evolution.choices.map((c) => c.key)).toEqual([
      ...DEFAULT_INDICATORS.filter((d) => d.kind === "valid").map((d) => d.key),
      "effectif",
    ]);
    expect(await listed("evolution", { cle: "STAGIAIRES_SECOURS" })).toEqual([]);
  });

  it("the last point of the trend is the card", async () => {
    const { indicators, evolution } = await dlusDashboard(db, actor, { day: TODAY });
    expect(evolution.key).toBe("SECOURISTES");
    for (const { key } of evolution.choices.filter((c) => c.key !== "effectif")) {
      const trend = (await dlusDashboard(db, actor, { day: TODAY, evolution: key })).evolution;
      expect(trend.months).toHaveLength(12);
      expect(trend.months.at(-1)).toMatchObject({ month: "2026-11", current: true });
      expect(trend.months.at(-1)?.value, key).toBe(indicators.find((i) => i.key === key)?.value);
    }
  });

  it("each point is the last day of its month; a year ago is the same day", async () => {
    const lastDay = await volunteer({ entryDate: day("2026-10-31") });
    const nextDay = await volunteer({ entryDate: day("2026-11-01") });
    const leftThen = await volunteer({ status: "LEFT", leftAt: day("2026-10-31") });
    const gone = await volunteer({
      status: "LEFT",
      leftAt: day("2026-11-02"),
      archivedAt: day("2026-11-03"),
    });
    const strength = (mois: string | null) => listed("evolution", { cle: "effectif", mois });
    const october = await strength("2026-10");
    expect(october).toEqual(expect.arrayContaining([lastDay.ref, gone.ref]));
    expect(october).not.toContain(nextDay.ref);
    expect(october).not.toContain(leftThen.ref);
    const now = await strength(null);
    expect(now).toEqual(expect.arrayContaining([lastDay.ref, nextDay.ref]));
    expect(now).not.toContain(gone.ref);

    const yearAgo = await volunteer({ entryDate: day("2025-11-06") });
    const dayAfter = await volunteer({ entryDate: day("2025-11-07") });
    const then = await figurePeople(
      db,
      actor,
      query("evolution", { cle: "effectif", mois: "2025-11" }),
      TODAY,
    );
    expect(then.title).toBe("Effectif le 06/11/2025");
    expect(then.people.map((p) => p.ref)).toContain(yearAgo.ref);
    expect(then.people.map((p) => p.ref)).not.toContain(dayAfter.ref);
  });

  it("a person paused today is in no point of the trend", async () => {
    const undated = { date: null, expiresAt: null };
    const away: string[] = [];
    for (const status of ["PAUSED", "SUSPENDED", "INACTIVE"] as const) {
      const ref = await withPasses([undated]);
      await db.person.update({ where: { ref }, data: { status } });
      away.push(ref);
    }
    // Archived since: she still counts until that day, whatever her status.
    const archived = await withPasses([undated]);
    await db.person.update({
      where: { ref: archived },
      data: { status: "INACTIVE", archivedAt: day("2026-06-15") },
    });
    const { evolution } = await dlusDashboard(db, actor, { day: TODAY });
    for (const cle of ["SECOURISTES", "effectif"]) {
      for (const mois of ["2025-11", ...evolution.months.map((m) => m.month)]) {
        const refs = await listed("evolution", { cle, mois });
        for (const ref of away) expect(refs, `${cle} ${mois}`).not.toContain(ref);
        expect(refs.includes(archived), `${cle} ${mois}`).toBe(mois < "2026-06");
      }
    }
  });

  it("without arrivals, departures or expiries the trend is flat", async () => {
    const read = async (evolution: string) => {
      const dash = await dlusDashboard(db, actor, { day: TODAY, evolution });
      const past = dash.indicators.find((i) => i.key === "SECOURISTES")?.past?.value ?? 0;
      return [past, ...dash.evolution.months.map((m) => m.value)];
    };
    const before = { SECOURISTES: await read("SECOURISTES"), effectif: await read("effectif") };
    // One more person in each status, all there for years, with a pass that does not expire.
    for (const status of ["ACTIVE", "PAUSED", "SUSPENDED", "INACTIVE"] as const) {
      const ref = await withPasses([{ date: "2021-03-01", expiresAt: null }]);
      await db.person.update({ where: { ref }, data: { status } });
    }
    for (const key of ["SECOURISTES", "effectif"] as const) {
      const added = (await read(key)).map((value, i) => value - (before[key][i] ?? 0));
      expect(added, key).toEqual(Array(13).fill(1));
    }
  });

  it("somebody without an entry date counts today, not in the past, and is counted apart", async () => {
    const before = (await dlusDashboard(db, actor, { day: TODAY })).withoutEntryDate.value;
    const undated = await withPasses([{ date: null, expiresAt: null }]);
    await db.person.update({ where: { ref: undated }, data: { entryDate: null } });
    expect(await at(null)).toContain(undated);
    expect(await at("2026-10")).not.toContain(undated);
    const { withoutEntryDate } = await dlusDashboard(db, actor, { day: TODAY });
    expect(withoutEntryDate.value).toBe(before + 1);
    expect(await listed("entree-inconnue")).toContain(undated);
  });
});

describe("arrivals and departures", () => {
  it("a person entered on the first day of the range counts, on the day after today does not", async () => {
    const first = await volunteer({ entryDate: day("2025-12-01") });
    const before = await volunteer({ entryDate: day("2025-11-30") });
    const today = await volunteer({ entryDate: TODAY });
    const tomorrow = await volunteer({ entryDate: day("2026-11-07") });
    const refs = await listed("arrivees");
    expect(refs).toEqual(expect.arrayContaining([first.ref, today.ref]));
    expect(refs).not.toContain(before.ref);
    expect(refs).not.toContain(tomorrow.ref);
    expect(await listed("arrivees", { mois: "2026-11" })).not.toContain(tomorrow.ref);
    expect(await listed("arrivees", { periode: "precedente" })).toEqual(
      expect.arrayContaining([first.ref, before.ref]),
    );
  });

  it("the months add up to the figure, and so do the reasons and the activities", async () => {
    for (const period of ARRIVAL_PERIODS) {
      const { flows } = await dlusDashboard(db, actor, { day: TODAY, period });
      const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);
      expect(flows.months).toHaveLength(12);
      expect(sum(flows.months.map((m) => m.arrivals.value))).toBe(flows.arrivals.value);
      expect(sum(flows.months.map((m) => m.departures.value))).toBe(flows.departures.value);
      expect(sum(flows.byActivity.map((a) => a.value))).toBe(flows.arrivals.value);
      expect(sum(flows.reasons.map((r) => r.value))).toBe(flows.departures.value);
      expect(flows.balance).toBe(flows.arrivals.value - flows.departures.value);
    }
  });

  it("archived people stay in departures and cohorts; candidates never count", async () => {
    const archived = await volunteer({
      status: "LEFT",
      entryDate: day("2025-08-10"),
      leftAt: day("2026-10-15"),
      archivedAt: day("2026-10-20"),
    });
    const candidate = await makePerson(db, { entryDate: day("2025-08-10") });
    expect(await listed("departs")).toContain(archived.ref);
    expect(await listed("fidelisation", { cle: "2025-T3-restes" })).toContain(archived.ref);
    expect(await listed("fidelisation")).not.toContain(candidate.ref);
    const { people } = await figurePeople(db, actor, query("departs"), TODAY);
    expect(people.find((p) => p.ref === archived.ref)).toEqual({
      ref: archived.ref,
      name: `${archived.firstName} Fictif`,
      status: "LEFT",
      archived: true,
      detail: "Départ le 15/10/2026",
    });
  });

  it("exclusion and death are never named", async () => {
    const people = await Promise.all(
      (["EXCLUDED", "DECEASED", "OTHER", null] as const).map((leftReason) =>
        volunteer({
          status: "LEFT",
          leftAt: day("2026-10-15"),
          leftReason,
          leftComment: "Exclusion, décès : note fictive",
        }),
      ),
    );
    const other = await figurePeople(db, actor, query("departs", { cle: "autre" }), TODAY);
    expect(other.title).toBe("Départs, Autre ou non renseigné, 12 mois glissants");
    expect(other.people.map((p) => p.ref)).toEqual(
      expect.arrayContaining(people.map((p) => p.ref)),
    );
    for (const cle of ["EXCLUDED", "DECEASED", "excluded", "deceased"]) {
      expect(await listed("departs", { cle })).toEqual([]);
    }
    const { flows } = await dlusDashboard(db, actor, { day: TODAY });
    expect(flows.reasons.map((r) => r.label)).toEqual([
      "Déménagement",
      "Disponibilité",
      "Raisons personnelles",
      "Mutation",
      "Autre ou non renseigné",
    ]);
    const all = await figurePeople(db, actor, query("departs"), TODAY);
    expect(JSON.stringify([flows, other, all])).not.toMatch(/exclu|décès|deceased/i);
  });
});

describe("retention and seniority", () => {
  it("left on the day of her first year: stayed", async () => {
    const entryDate = day("2025-05-10");
    const stayed = await volunteer({ status: "LEFT", entryDate, leftAt: day("2026-05-10") });
    const dayBefore = await volunteer({ status: "LEFT", entryDate, leftAt: day("2026-05-09") });
    const inactive = await volunteer({ status: "INACTIVE", entryDate });
    const refs = [stayed.ref, dayBefore.ref, inactive.ref];
    expect(await listed("fidelisation", { cle: "2025-T2" })).toEqual(expect.arrayContaining(refs));
    for (const cle of ["2025-T2-restes", "restes"]) {
      const kept = await listed("fidelisation", { cle });
      expect(kept).toEqual(expect.arrayContaining([stayed.ref, inactive.ref]));
      expect(kept).not.toContain(dayBefore.ref);
    }
  });

  it("the 8 last quarters whose 12 months are over, and their total", async () => {
    const { retention } = await dlusDashboard(db, actor, { day: TODAY });
    expect(retention.cohorts.map((c) => c.label)).toEqual([
      "T4 2023",
      "T1 2024",
      "T2 2024",
      "T3 2024",
      "T4 2024",
      "T1 2025",
      "T2 2025",
      "T3 2025",
    ]);
    const sum = (of: "entered" | "retained") =>
      retention.cohorts.reduce((s, c) => s + c[of].value, 0);
    expect(retention.total.entered.value).toBe(sum("entered"));
    expect(retention.total.retained.value).toBe(sum("retained"));
    // A quarter still running is not a cohort.
    expect(await listed("fidelisation", { cle: "2025-T4" })).toEqual([]);
  });

  it("each active person is in exactly one seniority band", async () => {
    const birthdays = await Promise.all(
      ["2025-11-06", "2023-11-06", "2021-11-06", "2016-11-06"].map((iso) =>
        volunteer({ entryDate: day(iso) }),
      ),
    );
    const eve = await volunteer({ entryDate: day("2025-11-07") });
    await volunteer({ entryDate: null });
    const { seniority } = await dlusDashboard(db, actor, { day: TODAY });
    expect(seniority.map((b) => b.label)).toEqual([
      "< 1 an",
      "1 à 3 ans",
      "3 à 5 ans",
      "5 à 10 ans",
      "10 ans et plus",
      "Date inconnue",
    ]);
    const bands = await Promise.all(seniority.map((b) => listed("anciennete", { cle: b.key })));
    const active = await db.person.findMany({
      where: { status: "ACTIVE", archivedAt: null },
      select: { ref: true },
    });
    expect(bands.flat().sort()).toEqual(active.map((p) => p.ref).sort());
    // The anniversary day opens the next band.
    for (const [i, p] of birthdays.entries()) {
      expect(bands[i + 1], String(i)).toContain(p.ref);
    }
    expect(bands[0]).toContain(eve.ref);
  });
});

describe("integration and appointments", () => {
  const closed = async (
    stage: CandidacyStage,
    closedAt: string,
    firstContactAt: string | null,
    person: PersonData = {},
  ) => {
    const { id, ref } = await volunteer(person);
    await db.candidacy.create({
      data: {
        personId: id,
        stage,
        abandonReason: stage === "ABANDONED" ? "OTHER" : null,
        closedAt: new Date(closedAt),
        firstContactAt: firstContactAt && new Date(firstContactAt),
        createdAt: new Date("2025-12-01T10:00:00Z"),
      },
    });
    return ref;
  };

  it("a candidacy closed at 00:30 in Paris on 1 January belongs to the new year", async () => {
    const ref = await closed("DONE", "2025-12-31T23:30:00Z", "2025-12-21T23:00:00Z");
    expect(await listed("integration", { periode: "annee" })).toContain(ref);
    expect(await listed("integration", { periode: "precedente" })).not.toContain(ref);
    const { people } = await figurePeople(db, actor, query("integration"), TODAY);
    expect(people.find((p) => p.ref === ref)?.detail).toBe("Intégration en 10 jours");
  });

  it("the duration is a median since the first contact, the success a share of the closed ones", async () => {
    // A period of its own: nothing of the seed is closed in 2031.
    const later = day("2031-03-10");
    const none = (await dlusDashboard(db, actor, { day: later, period: "annee" })).integration;
    expect(none).toMatchObject({ medianDays: null, successRate: null });
    await closed("DONE", "2031-02-01T09:00:00Z", "2031-01-22T09:00:00Z");
    await closed("DONE", "2031-02-01T09:00:00Z", "2031-01-02T09:00:00Z");
    await closed("DONE", "2031-02-20T09:00:00Z", "2031-01-31T09:00:00Z");
    const gaveUp = await closed("ABANDONED", "2031-02-02T09:00:00Z", null, {
      status: "CANDIDATE",
      entryDate: null,
    });
    const { integration } = await dlusDashboard(db, actor, { day: later, period: "annee" });
    expect(integration).toMatchObject({ medianDays: 20, successRate: 75 });
    expect(integration.done.value).toBe(3);
    expect(integration.closed.value).toBe(4);
    const all = await figurePeople(
      db,
      actor,
      parseFigureQuery(paramsOf(integration.closed.href)),
      later,
    );
    expect(all.people.find((p) => p.ref === gaveUp)?.detail).toBe(
      "Candidature abandonnée le 02/02/2031",
    );
  });

  it("somebody who gave up, then succeeded: both are beside her name", async () => {
    const later = day("2032-03-10");
    const ref = await closed("ABANDONED", "2032-01-15T09:00:00Z", null);
    const { id } = await db.person.findUniqueOrThrow({ where: { ref } });
    await db.candidacy.create({
      data: {
        personId: id,
        stage: "DONE",
        firstContactAt: new Date("2032-02-01T09:00:00Z"),
        closedAt: new Date("2032-02-13T09:00:00Z"),
      },
    });
    const { integration } = await dlusDashboard(db, actor, { day: later, period: "annee" });
    expect(integration).toMatchObject({ successRate: 50, medianDays: 12 });
    const detailIn = async (href: string) =>
      (await figurePeople(db, actor, parseFigureQuery(paramsOf(href)), later)).people.map(
        (p) => p.detail,
      );
    expect(await detailIn(integration.closed.href)).toEqual([
      "Candidature abandonnée le 15/01/2032, puis intégration en 12 jours",
    ]);
    // Only what the duration counts.
    expect(await detailIn(integration.done.href)).toEqual(["Intégration en 12 jours"]);
  });

  it("an appointment counts while it runs, for somebody active or paused", async () => {
    const reference = await makeReference(db, { kind: "FUNCTION", label: "Fonction fictive" });
    const appoint = async (
      data: Partial<Prisma.AppointmentUncheckedCreateInput>,
      person: PersonData = {},
    ) => {
      const { id, ref } = await volunteer(person);
      await db.appointment.create({ data: { personId: id, referenceId: reference.id, ...data } });
      return ref;
    };
    const running = [
      await appoint({ startDate: TODAY }),
      await appoint({ endDate: TODAY }),
      await appoint({}, { status: "PAUSED" }),
    ];
    await appoint({ startDate: day("2026-11-07") });
    await appoint({ endDate: day("2026-11-05") });
    await appoint({ cancelledAt: TODAY });
    await appoint({}, { status: "SUSPENDED" });
    await appoint({}, { archivedAt: TODAY });
    const { title, people } = await figurePeople(
      db,
      actor,
      query("nomination", { cle: reference.code }),
      TODAY,
    );
    expect(title).toBe("Nominations en cours, Fonction fictive");
    expect(people.map((p) => p.ref).sort()).toEqual(running.sort());
    expect(people.map((p) => p.detail)).toContain("Fonction fictive, depuis le 06/11/2026");
    const { appointments } = await dlusDashboard(db, actor, { day: TODAY });
    expect(appointments.find((a) => a.key === reference.code)).toMatchObject({
      label: "Fonction fictive",
      value: 3,
    });
  });

  it("every signed dossier waits for the countersignature, with an open candidacy or not", async () => {
    const signed = async (stage: CandidacyStage, archivedAt: Date | null = null) => {
      const { id, ref } = await makePerson(db, { archivedAt });
      const isClosed = stage === "ABANDONED";
      await db.candidacy.create({
        data: {
          personId: id,
          stage,
          closedAt: isClosed ? TODAY : null,
          abandonReason: isClosed ? "OTHER" : null,
        },
      });
      await db.dossierSubmission.create({ data: { personId: id, status: "SIGNED" } });
      return ref;
    };
    const waiting = await signed("FILE");
    const abandoned = await signed("ABANDONED");
    const archived = await signed("FILE", TODAY);
    // A volunteer who never had a candidacy here.
    const { id, ref: current } = await volunteer();
    await db.dossierSubmission.create({ data: { personId: id, status: "SIGNED" } });
    const refs = await listed("contresigner");
    expect(refs).toEqual(expect.arrayContaining([waiting, abandoned, current]));
    const { integration } = await dlusDashboard(db, actor, { day: TODAY });
    expect(integration.toCountersign.value).toBe(refs.length);
    expect(refs).not.toContain(archived);
  });
});

describe("what a list says", () => {
  it("no list carries a birth date, an address, a phone or a departure comment", async () => {
    const secrets = {
      phone: "+33699000123",
      email: "secret@binivol.test",
      leftComment: "Commentaire fictif secret",
    };
    const person = await volunteer({
      ...secrets,
      status: "LEFT",
      entryDate: day("2025-08-11"),
      leftAt: day("2026-10-16"),
    });
    await db.personSensitive.create({
      data: {
        personId: person.id,
        birthDate: day("1987-06-05"),
        street: "12 rue Fictive",
        city: "Villefictive",
      },
    });
    const { evolution, seniority, retention } = await dlusDashboard(db, actor, { day: TODAY });
    const keys: (string | null)[] = [
      null,
      "autre",
      "restes",
      "closes",
      ...evolution.choices.map((c) => c.key),
      ...seniority.map((b) => b.key),
      ...retention.cohorts.map((c) => c.key),
    ];
    let seen = false;
    for (const voir of PEOPLE_FIGURES) {
      for (const cle of keys) {
        const { people } = await figurePeople(db, actor, query(voir, { cle }), TODAY);
        for (const p of people) {
          expect(Object.keys(p).sort()).toEqual(["archived", "detail", "name", "ref", "status"]);
          seen ||= p.ref === person.ref;
        }
        const text = JSON.stringify(people);
        for (const secret of [...Object.values(secrets), "1987", "rue Fictive"])
          expect(text).not.toContain(secret);
        expect(text).not.toContain("Villefictive");
      }
    }
    expect(seen).toBe(true);
  }, 60_000);
});
