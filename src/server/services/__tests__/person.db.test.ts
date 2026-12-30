import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import {
  identitySchema,
  nivolCorrectionSchema,
  personListItemSchema,
  statusChangeSchema,
  type StatusChangeInput,
} from "@/lib/personForms";
import { loadActor } from "@/server/auth/loadActor";
import { createDb } from "@/server/db";
import { can } from "@/server/policy/can";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { readPersonSensitive } from "@/server/sensitive";
import {
  lookupPerson,
  openFollowUp,
  personAppointments,
  personHeader,
  personOverview,
  personReducedHeader,
  personTrainings,
} from "@/server/services/personProfile";
import {
  archivePersonListItem,
  changePersonStatus,
  correctPersonNivol,
  savePersonListItem,
  updatePersonIdentity,
} from "@/server/services/personWrites";
import { timelineOf } from "@/server/timeline";
import { makePerson } from "@/test/db/factories";
import { getTestDb, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-04T00:00:00.000Z");
const actors: Record<string, Actor> = {};

function who(key: string): Actor {
  const actor = actors[key];
  if (!actor) throw new Error(key);
  return actor;
}

async function facts(personId: string) {
  const f = await loadPersonFacts(db, personId, day);
  if (!f) throw new Error(personId);
  return f;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "action", "laser", "format", "format-gp", "diamant"]) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (!actor) throw new Error(key);
    actors[key] = actor;
  }
}, 180_000);

describe("lookupPerson", () => {
  it("is notFound for an unknown or malformed ref", async () => {
    expect(await lookupPerson(db, who("topaze"), "P-99999")).toEqual({ status: "notFound" });
    expect(await lookupPerson(db, who("topaze"), "../etc")).toEqual({ status: "notFound" });
  });

  it("opens the full page of anybody, for every account even without a function", async () => {
    const people = await db.person.findMany({ select: { id: true, ref: true } });
    expect(people).toHaveLength(62);
    const noFunction: Actor = { ...who("action"), profiles: new Set() };
    for (const actor of [who("format"), who("format-gp"), noFunction]) {
      for (const p of people) {
        expect(await lookupPerson(db, actor, p.ref)).toMatchObject({
          status: "ok",
          personId: p.id,
          access: "full",
        });
      }
    }
    const [first] = people;
    if (!first) throw new Error("nobody");
    expect((await lookupPerson(db, noFunction, first.ref.toLowerCase())).status).toBe("ok");
  });
});

describe("reduced header", () => {
  it("is limited to the directory fields", async () => {
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE" },
      orderBy: { ref: "asc" },
    });
    const reduced = await personReducedHeader(db, who("format"), person.id, await facts(person.id));
    expect(Object.keys(reduced.person).sort()).toEqual(
      [
        "email",
        "firstName",
        "id",
        "isTrainer",
        "lastName",
        "nivol",
        "phone",
        "ref",
        "status",
        "usageName",
        "view",
      ].sort(),
    );
  });
});

describe("person page reads", () => {
  it("projects the header without any sensitive field, with the age and permissions", async () => {
    const minor = await db.personSensitive.findFirstOrThrow({
      where: { birthDate: { gt: new Date("2008-11-04T00:00:00.000Z") } },
    });
    const header = await personHeader(
      db,
      who("topaze"),
      minor.personId,
      await facts(minor.personId),
      day,
    );
    expect(header.minor).toBe(true);
    expect(header.age).toBeLessThan(18);
    expect(Object.keys(header.person)).not.toContain("birthDate");
    expect(JSON.stringify(header)).not.toMatch(/street|postalCode|b3Status/);
    expect(header.permissions).toMatchObject({ changeStatus: true, correctNivol: true });
  });

  it("gives every tab and every permission to every account, for a volunteer and a candidate", async () => {
    const noFunction: Actor = { ...who("format"), profiles: new Set() };
    for (const status of ["ACTIVE", "CANDIDATE"] as const) {
      const { id } = await db.person.findFirstOrThrow({ where: { status } });
      const f = await facts(id);
      const reference = await personHeader(db, who("topaze"), id, f, day);
      expect(Object.values(reference.permissions).every(Boolean)).toBe(true);
      const tabs = (actor: Actor) =>
        Promise.all([
          personHeader(db, actor, id, f, day),
          personOverview(db, actor, id, f, 60, day),
          personAppointments(db, actor, id, f, day),
          personTrainings(db, actor, id, f, 60, day),
        ]);
      const expected = await tabs(who("topaze"));
      for (const key of ["action", "laser", "format", "format-gp", "diamant"])
        expect(await tabs(who(key)), key).toEqual(expected);
      expect(await tabs(noFunction)).toEqual(expected);
    }
  });

  it("groups trainings by category and splits appointments", async () => {
    const record = await db.trainingRecord.findFirstOrThrow({ where: { result: "PASSED" } });
    const f = await facts(record.personId);
    const trainings = await personTrainings(db, who("topaze"), record.personId, f, 60, day);
    expect(trainings.groups.length).toBeGreaterThan(0);
    expect(trainings.groups.flatMap((g) => g.lines).some((l) => l.id === record.id)).toBe(true);
    const total = Object.values(trainings.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(trainings.qualifications.length);

    const appointment = await db.appointment.findFirstOrThrow();
    const split = await personAppointments(
      db,
      who("topaze"),
      appointment.personId,
      await facts(appointment.personId),
      day,
    );
    const all = [...split.active, ...split.past, ...split.cancelled];
    expect(all.map((a) => a.id)).toContain(appointment.id);
  });

  it("reads the overview: lists without archived items, null yes/no stay null", async () => {
    const person = await db.person.findFirstOrThrow({ where: { status: "ACTIVE" } });
    await db.person.update({ where: { id: person.id }, data: { isMember: null } });
    const overview = await personOverview(
      db,
      who("topaze"),
      person.id,
      await facts(person.id),
      60,
      day,
    );
    expect(Array.isArray(overview.skills)).toBe(true);
    const header = await personHeader(db, who("topaze"), person.id, await facts(person.id), day);
    expect(header.person.isMember).toBeNull();
  });

  it("readPersonSensitive from the page writes an access log", async () => {
    const person = await db.person.findFirstOrThrow({ where: { status: "ACTIVE" } });
    const before = await db.accessLog.count({
      where: { personId: person.id, scope: "SENSITIVE_VIEW" },
    });
    await readPersonSensitive(db, who("topaze"), person.id, "fiche");
    expect(
      await db.accessLog.count({
        where: { personId: person.id, scope: "SENSITIVE_VIEW", context: "fiche" },
      }),
    ).toBe(before + 1);
  });

  it("bounds the number of queries of the person page (header + overview)", async () => {
    const queries: string[] = [];
    const counted = createDb(resolveTestDatabaseUrl(), { onQuery: (q) => queries.push(q) });
    try {
      const person = await db.person.findFirstOrThrow({
        where: { status: "ACTIVE" },
        orderBy: { ref: "asc" },
      });
      const lookup = await lookupPerson(counted, who("topaze"), person.ref);
      if (lookup.status !== "ok") throw new Error("lookup");
      const header = await personHeader(counted, who("topaze"), lookup.personId, lookup.facts, day);
      await personOverview(
        counted,
        who("topaze"),
        lookup.personId,
        lookup.facts,
        header.alertDays,
        day,
      );
      expect(queries.length).toBeLessThanOrEqual(20);
      const first = queries.length;
      queries.length = 0;
      // The same page for a person with more trainings costs the same.
      const busy = await db.trainingRecord.groupBy({
        by: ["personId"],
        _count: true,
        orderBy: { _count: { personId: "desc" } },
        take: 1,
      });
      const busyPerson = await db.person.findUniqueOrThrow({
        where: { id: busy[0]?.personId ?? "" },
      });
      const l2 = await lookupPerson(counted, who("topaze"), busyPerson.ref);
      if (l2.status !== "ok") throw new Error("lookup");
      const h2 = await personHeader(counted, who("topaze"), l2.personId, l2.facts, day);
      await personOverview(counted, who("topaze"), l2.personId, l2.facts, h2.alertDays, day);
      expect(queries.length).toBe(first);
    } finally {
      await counted.$disconnect();
    }
  });
});

describe("status change", () => {
  it("LEFT computes purgeEligibleAt, a return clears the departure, both audited", async () => {
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", nivol: { not: null } },
      orderBy: { ref: "desc" },
    });
    await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({
        personId: person.id,
        status: "LEFT",
        leftAt: "2026-10-31",
        leftReason: "MOVED",
        leftComment: "Déménagement (fictif)",
      }),
    );
    const left = await db.person.findUniqueOrThrow({ where: { id: person.id } });
    expect(left).toMatchObject({ status: "LEFT", leftReason: "MOVED" });
    expect(left.purgeEligibleAt?.toISOString().slice(0, 10)).toBe("2031-10-31");

    await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({
        personId: person.id,
        status: "ACTIVE",
        reason: "Retour (fictif)",
      }),
    );
    const back = await db.person.findUniqueOrThrow({ where: { id: person.id } });
    expect(back).toMatchObject({
      status: "ACTIVE",
      leftAt: null,
      leftReason: null,
      purgeEligibleAt: null,
    });

    const statusAudit = await db.auditLog.findMany({
      where: { entity: "Person", entityId: person.id, field: "status" },
      orderBy: { at: "asc" },
    });
    expect(statusAudit.map((a) => [a.oldValue, a.newValue])).toEqual([
      ["ACTIVE", "LEFT"],
      ["LEFT", "ACTIVE"],
    ]);
    const timeline = await timelineOf(db, who("topaze"), person.id, await facts(person.id));
    // Step 11: the return of a former volunteer carries its reason.
    expect(
      timeline
        .filter((e) => e.type === "status" && !e.id.startsWith("check-"))
        .map((e) => e.title)
        .sort(),
    ).toEqual(
      [
        "Retour d'un ancien bénévole",
        "Statut : de « Actif » à « Parti(e) »",
        "Statut : de « Parti(e) » à « Actif »",
      ].sort(),
    );
  });

  it("refuses LEFT without date and reason (schema), and ACTIVE without NIVOL", async () => {
    const parsed = statusChangeSchema.safeParse({ personId: "x", status: "LEFT" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path.join("."))).toEqual(["leftAt", "leftReason"]);

    const created = await db.person.create({
      data: {
        firstName: "Sans",
        lastName: "Nivol (fictif)",
        status: "INACTIVE",
        notes: "Donnée fictive (seed)",
      },
    });
    await expect(
      changePersonStatus(
        db,
        who("topaze"),
        statusChangeSchema.parse({ personId: created.id, status: "ACTIVE" }),
      ),
    ).rejects.toMatchObject({ code: "NIVOL_REQUIRED" });
    expect((await db.person.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      "INACTIVE",
    );
    // An imported person may become active without NIVOL.
    await db.person.update({ where: { id: created.id }, data: { legacyImport: true } });
    await changePersonStatus(
      db,
      who("topaze"),
      statusChangeSchema.parse({ personId: created.id, status: "ACTIVE" }),
    );
    expect((await db.person.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      "ACTIVE",
    );
  });

  describe("a pause already begun: only its end moves", () => {
    const today = new Date("2026-11-06T00:00:00.000Z");
    const paused = (nivol: string) =>
      db.person.create({
        data: {
          firstName: "Pause",
          lastName: "Longue (fictif)",
          status: "PAUSED",
          nivol,
          pausedAt: new Date("2026-09-01T00:00:00.000Z"),
          pauseUntil: new Date("2026-11-05T00:00:00.000Z"),
          pauseReason: "Études (fictif)",
        },
      });
    const extend = (personId: string, over: Partial<StatusChangeInput>) =>
      changePersonStatus(
        db,
        who("topaze"),
        statusChangeSchema.parse({ personId, status: "PAUSED", ...over }),
        today,
      );

    it("moves the end, keeps the start and why, and writes the reason down", async () => {
      const before = await paused("00055500001A");
      await extend(before.id, {
        // What the window sends for a new pause: the start stays that of this one.
        pausedAt: "2026-11-06",
        pauseUntil: "2026-11-07",
        reason: "Un mois de plus (fictif)",
      });
      const after = await db.person.findUniqueOrThrow({ where: { id: before.id } });
      expect(after).toEqual({
        ...before,
        pauseUntil: new Date("2026-11-07T00:00:00.000Z"),
        updatedAt: after.updatedAt,
        updatedById: who("topaze").userId,
      });
      const audit = await db.auditLog.findMany({
        where: { entity: "Person", entityId: before.id },
        orderBy: { field: "asc" },
        select: { field: true, newValue: true, actorId: true },
      });
      expect(audit.map((a) => a.field)).toEqual(["pauseUntil", "statusReason"]);
      expect(audit.every((a) => a.actorId === who("topaze").userId)).toBe(true);
      expect(audit[1]?.newValue).toEqual({ kind: "extend", reason: "Un mois de plus (fictif)" });
      // Why she pauses changes only when it is said.
      await extend(before.id, { pauseUntil: "2026-12-01", pauseReason: "Travail (fictif)" });
      expect(await db.person.findUniqueOrThrow({ where: { id: before.id } })).toMatchObject({
        pauseReason: "Travail (fictif)",
        pausedAt: before.pausedAt,
      });
    });

    it("the life of the person says it once, with or without a reason", async () => {
      const { id } = await paused("00055500009A");
      const told = async () =>
        (await timelineOf(db, who("topaze"), id, await facts(id)))
          .filter((e) => e.type === "status")
          .map((e) => [e.title, e.detail]);
      await extend(id, { pauseUntil: "2026-12-01" });
      expect(await told()).toEqual([["Pause prolongée", "Reprise prévue le 01/12/2026"]]);
      await extend(id, { pauseUntil: "2026-11-20", reason: "Rentre plus tôt (fictif)" });
      expect((await told()).sort()).toEqual([
        ["Pause prolongée", "Reprise prévue le 01/12/2026"],
        ["Pause raccourcie", "Reprise prévue le 20/11/2026. Rentre plus tôt (fictif)"],
      ]);
      // A pause that starts, or ends, is a change of status only.
      const other = await makePerson(db, { status: "ACTIVE", nivol: "00055500010A" });
      await extend(other.id, { pausedAt: "2026-11-06", pauseUntil: "2026-12-01" });
      const events = await timelineOf(db, who("topaze"), other.id, await facts(other.id));
      expect(events.filter((e) => e.type === "status").map((e) => e.title)).toEqual([
        "Statut : de « Actif » à « En pause »",
      ]);
    });

    it("refuses without a new date, and before tomorrow", async () => {
      const before = await paused("00055500002B");
      await db.person.update({
        where: { id: before.id },
        data: { pauseUntil: new Date("2026-11-20T00:00:00.000Z") },
      });
      const refused = async (over: Partial<StatusChangeInput>, message: string) => {
        await expect(extend(before.id, over)).rejects.toMatchObject({
          code: "INVALID_DATA",
          message,
        });
      };
      const same = "C'est déjà son statut. Choisis une autre date de reprise.";
      await refused({}, same);
      await refused({ pauseUntil: "2026-11-20", reason: "Rien de neuf (fictif)" }, same);
      for (const pauseUntil of ["2026-11-05", "2026-11-06"])
        await refused({ pauseUntil }, "Choisis une date à partir de demain.");
      expect(await db.auditLog.count({ where: { entityId: before.id } })).toBe(0);
    });

    describe("with what the window showed", () => {
      const stale = { message: "Son statut a changé entre-temps. Recharge la page." };
      const read = (id: string) => db.person.findUniqueOrThrow({ where: { id } });
      const pauseFrom = (
        personId: string,
        seen: { status: "ACTIVE" | "PAUSED"; pauseUntil: string },
        over: Partial<StatusChangeInput> = {},
      ) => extend(personId, { pauseUntil: "2026-12-15", ...over, seen });
      const PAUSE = { status: "PAUSED", pauseUntil: "2026-11-05" } as const;

      it("never overwrites the end that a colleague has just set, and takes the same save twice", async () => {
        const { id } = await paused("00055500004D");
        await extend(id, { pauseUntil: "2026-12-01" });
        await expect(pauseFrom(id, PAUSE)).rejects.toMatchObject(stale);
        expect((await read(id)).pauseUntil).toEqual(new Date("2026-12-01T00:00:00.000Z"));
        await pauseFrom(id, { ...PAUSE, pauseUntil: "2026-12-01" });
        const saved = await read(id);
        expect(saved.pauseUntil).toEqual(new Date("2026-12-15T00:00:00.000Z"));
        await pauseFrom(id, { ...PAUSE, pauseUntil: "2026-12-01" });
        expect(await read(id)).toEqual(saved);
        // The same end with another reason is not the same save.
        await expect(
          pauseFrom(id, { ...PAUSE, pauseUntil: "2026-12-01" }, { pauseReason: "Autre (fictif)" }),
        ).rejects.toMatchObject(stale);
      });

      it("a window opened while she was active does not replace the pause begun since", async () => {
        const { id } = await paused("00055500005E");
        await expect(pauseFrom(id, { status: "ACTIVE", pauseUntil: "" })).rejects.toMatchObject(
          stale,
        );
        expect((await read(id)).pauseUntil).toEqual(new Date("2026-11-05T00:00:00.000Z"));
      });

      it("a new pause sent twice is taken once", async () => {
        const { id } = await paused("00055500006F");
        await db.person.update({
          where: { id },
          data: { status: "ACTIVE", pausedAt: null, pauseUntil: null, pauseReason: null },
        });
        await pauseFrom(id, { status: "ACTIVE", pauseUntil: "" });
        const saved = await read(id);
        expect(saved).toMatchObject({ status: "PAUSED", pausedAt: today });
        await pauseFrom(id, { status: "ACTIVE", pauseUntil: "" });
        expect(await read(id)).toEqual(saved);
      });

      it("back meanwhile, she is not paused again", async () => {
        const { id } = await paused("00055500007G");
        const active = { status: "ACTIVE", pausedAt: null, pauseUntil: null } as const;
        await db.person.update({ where: { id }, data: active });
        await expect(pauseFrom(id, PAUSE)).rejects.toMatchObject(stale);
        expect(await read(id)).toMatchObject(active);
      });

      it("another change than a pause is saved as before", async () => {
        const { id } = await paused("00055500008H");
        await extend(id, { pauseUntil: "2026-12-01" });
        await changePersonStatus(
          db,
          who("topaze"),
          statusChangeSchema.parse({ personId: id, status: "ACTIVE", seen: PAUSE }),
          today,
        );
        expect((await read(id)).status).toBe("ACTIVE");
      });
    });

    it("refuses an end before the start of a pause to come", async () => {
      const { id } = await paused("00055500003C");
      await db.person.update({
        where: { id },
        data: { pausedAt: new Date("2026-12-01T00:00:00.000Z"), pauseUntil: null },
      });
      await expect(extend(id, { pauseUntil: "2026-11-30" })).rejects.toMatchObject({
        message: "La reprise prévue est avant le début de la pause.",
      });
    });
  });

  it("refuses to change a candidate here", async () => {
    const candidate = await db.person.findFirstOrThrow({ where: { status: "CANDIDATE" } });
    await expect(
      changePersonStatus(
        db,
        who("topaze"),
        statusChangeSchema.parse({ personId: candidate.id, status: "PAUSED" }),
      ),
    ).rejects.toThrow(/intégration/);
  });
});

describe("identity, NIVOL and lists", () => {
  it("updates identity with a normalised phone, audited field by field", async () => {
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE" },
      orderBy: { ref: "asc" },
    });
    await updatePersonIdentity(
      db,
      who("topaze"),
      identitySchema.parse({
        personId: person.id,
        firstName: person.firstName,
        lastName: person.lastName,
        phone: "+33 6 39 98 77 66",
        email: "Nouvelle.Adresse@Exemple.TEST",
      }),
    );
    const after = await db.person.findUniqueOrThrow({ where: { id: person.id } });
    expect(after).toMatchObject({ phone: "0639987766", email: "nouvelle.adresse@exemple.test" });
    expect(
      await db.auditLog.count({
        where: { entity: "Person", entityId: person.id, field: "phone", action: "UPDATE" },
      }),
    ).toBe(1);
  });

  it("corrects the NIVOL with a duplicate check and the reason in the audit", async () => {
    const [a, b] = await db.person.findMany({
      where: { nivol: { not: null } },
      orderBy: { ref: "asc" },
      take: 2,
    });
    if (!a || !b) throw new Error("seed");
    await expect(
      correctPersonNivol(
        db,
        who("topaze"),
        nivolCorrectionSchema.parse({ personId: a.id, nivol: b.nivol, reason: "x" }),
      ),
    ).rejects.toMatchObject({ code: "NIVOL_TAKEN" });
    await correctPersonNivol(
      db,
      who("topaze"),
      nivolCorrectionSchema.parse({
        personId: a.id,
        nivol: "000 9988 7766 z",
        reason: "Erreur de saisie (fictif)",
      }),
    );
    expect((await db.person.findUniqueOrThrow({ where: { id: a.id } })).nivol).toBe("00099887766Z");
    const entry = await db.auditLog.findFirstOrThrow({
      where: { entity: "Person", entityId: a.id, field: "nivol" },
      orderBy: { at: "desc" },
    });
    expect(entry.newValue).toEqual({ value: "00099887766Z", reason: "Erreur de saisie (fictif)" });
    expect(
      nivolCorrectionSchema.safeParse({ personId: a.id, nivol: "12345", reason: "x" }).success,
    ).toBe(false);
  });

  it("adds, edits and archives annexes, skills, languages and licences (never deleted)", async () => {
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE" },
      orderBy: { ref: "asc" },
    });
    const save = (input: unknown) =>
      savePersonListItem(db, who("topaze"), personListItemSchema.parse(input));
    await save({
      list: "annex",
      personId: person.id,
      code: "vpsp chauffeur",
      label: "Chauffeur VPSP",
      validUntil: "2027-06-30",
    });
    const annex = await db.personAnnex.findFirstOrThrow({
      where: { personId: person.id, code: "VPSP_CHAUFFEUR" },
    });
    await save({
      list: "annex",
      personId: person.id,
      id: annex.id,
      code: "VPSP_CHAUFFEUR",
      label: "Chauffeur VPSP",
      validUntil: "",
    });
    expect(
      (await db.personAnnex.findUniqueOrThrow({ where: { id: annex.id } })).validUntil,
    ).toBeNull();
    await archivePersonListItem(db, who("topaze"), {
      personId: person.id,
      list: "annex",
      id: annex.id,
    });
    expect(
      (await db.personAnnex.findUniqueOrThrow({ where: { id: annex.id } })).archivedAt,
    ).not.toBeNull();
    const overview = await personOverview(
      db,
      who("topaze"),
      person.id,
      await facts(person.id),
      60,
      day,
    );
    expect(overview.annexes.map((a) => a.id)).not.toContain(annex.id);

    await save({ list: "license", personId: person.id, category: "c1" });
    await expect(save({ list: "license", personId: person.id, category: "C1" })).rejects.toThrow(
      /déjà indiqué/,
    );
    const license = await db.personLicense.findFirstOrThrow({
      where: { personId: person.id, category: "C1" },
    });
    await archivePersonListItem(db, who("topaze"), {
      personId: person.id,
      list: "license",
      id: license.id,
    });
    await save({ list: "license", personId: person.id, category: "C1" });
    expect(
      (await db.personLicense.findUniqueOrThrow({ where: { id: license.id } })).archivedAt,
    ).toBeNull();

    await save({
      list: "skill",
      personId: person.id,
      label: "Logistique (fictif)",
      level: "EXPERT",
    });
    await save({ list: "language", personId: person.id, label: "Anglais", level: "FLUENT" });
    expect(
      await db.auditLog.count({ where: { entity: "PersonAnnex", entityId: annex.id } }),
    ).toBeGreaterThanOrEqual(3);
    await expect(
      archivePersonListItem(db, who("topaze"), { personId: person.id, list: "skill", id: "nope" }),
    ).rejects.toThrow(/introuvable/);
  });

  it("editing the item declares its level", async () => {
    const { id: personId } = await makePerson(db);
    const undeclared = { personId, levelDeclared: false };
    const skill = await db.personSkill.create({
      data: { ...undeclared, label: "Cuisine", level: "BEGINNER" },
    });
    const language = await db.personLanguage.create({
      data: { ...undeclared, label: "Anglais", level: "NOTIONS" },
    });
    const levels = async () => {
      const o = await personOverview(db, who("topaze"), personId, await facts(personId), 60, day);
      return [...o.skills, ...o.languages].map((x) => x.level);
    };
    expect(await levels()).toEqual([null, null]);

    // The very level stored by default: chosen this time, so it is shown.
    for (const input of [
      { list: "skill", personId, id: skill.id, label: "Cuisine", level: "BEGINNER" },
      { list: "language", personId, id: language.id, label: "Anglais", level: "NOTIONS" },
    ]) {
      await savePersonListItem(db, who("topaze"), personListItemSchema.parse(input));
    }
    expect(await levels()).toEqual(["BEGINNER", "NOTIONS"]);
    expect(
      await db.auditLog.count({
        where: { entityId: { in: [skill.id, language.id] }, field: "levelDeclared" },
      }),
    ).toBe(2);
  });
});

describe("timelineOf", () => {
  it("shows each kind of event only with the matching right", async () => {
    const record = await db.trainingRecord.findFirstOrThrow({
      where: { person: { status: "ACTIVE" } },
    });
    const f = await facts(record.personId);
    const topaze = await timelineOf(db, who("topaze"), record.personId, f);
    expect(topaze.some((e) => e.type === "training")).toBe(true);
    // FORMAT_GP or LASER without full.read cannot get the timeline at all.
    for (const key of ["action", "laser", "format-gp", "diamant"]) {
      const actor = who(key);
      if (!can(actor, "person.full.read", { person: f }).allowed) {
        await expect(timelineOf(db, actor, record.personId, f)).rejects.toThrow();
        continue;
      }
      const events = await timelineOf(db, actor, record.personId, f);
      const types = new Set(events.map((e) => e.type));
      if (!can(actor, "training.read", { person: f }).allowed)
        expect(types.has("training")).toBe(false);
      if (!can(actor, "followUp.manage", { person: f }).allowed)
        expect(types.has("followUp")).toBe(false);
      if (!can(actor, "document.read", { person: f }).allowed)
        expect(types.has("document")).toBe(false);
      if (!can(actor, "candidacy.manage", { person: f }).allowed)
        expect(types.has("candidacy")).toBe(false);
    }
  });

  it("says nothing of the mentorships, whose data stays", async () => {
    const mentorship = await db.mentorship.findFirstOrThrow();
    for (const id of [mentorship.menteeId, mentorship.mentorId]) {
      const events = await timelineOf(db, who("topaze"), id, await facts(id));
      expect(events.length).toBeGreaterThan(0);
      expect(events.filter((e) => /parrain/i.test(e.title))).toEqual([]);
      expect(events.filter((e) => /[·→]/.test(e.title))).toEqual([]);
    }
  });

  it("puts events without date last", async () => {
    const appointment = await db.appointment.findFirstOrThrow();
    await db.appointment.update({ where: { id: appointment.id }, data: { startDate: null } });
    const events = await timelineOf(
      db,
      who("topaze"),
      appointment.personId,
      await facts(appointment.personId),
    );
    const undated = events.findIndex((e) => e.date === null);
    expect(undated).toBeGreaterThanOrEqual(0);
    expect(events.slice(undated).every((e) => e.date === null)).toBe(true);
  });
});

describe("openFollowUp", () => {
  it("gives the earliest open point, neither done nor cancelled, or null", async () => {
    const person = await makePerson(db, { status: "ACTIVE", legacyImport: true });
    const read = async () => openFollowUp(db, who("topaze"), person.id, await facts(person.id));
    expect(await read()).toBeNull();
    const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
    const base = { personId: person.id, kind: "ANNUAL" as const };
    await db.followUp.createMany({
      data: [
        { ...base, scheduledAt: d("2026-01-01"), doneAt: d("2026-01-02") },
        {
          ...base,
          scheduledAt: d("2026-02-01"),
          cancelledAt: d("2026-02-02"),
          cancelReason: "Fictif",
        },
      ],
    });
    expect(await read()).toBeNull();
    const undated = await db.followUp.create({ data: { ...base, scheduledAt: null } });
    expect(await read()).toEqual({ id: undated.id, kind: "ANNUAL", scheduledAt: null });
    await db.followUp.createMany({
      data: [
        { ...base, scheduledAt: d("2027-05-01") },
        { ...base, scheduledAt: d("2027-03-01") },
      ],
    });
    const next = await db.followUp.findFirstOrThrow({
      where: { personId: person.id, scheduledAt: d("2027-03-01") },
    });
    expect(await read()).toEqual({
      id: next.id,
      kind: "ANNUAL",
      scheduledAt: d("2027-03-01"),
    });
  });
});
