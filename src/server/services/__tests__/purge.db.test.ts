import { beforeAll, describe, expect, it, vi } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { DOSSIER_SCHEMA_VERSION } from "@/lib/dossierSchema";
import { documentFileName } from "@/lib/fileNames";
import { loadActor } from "@/server/auth/loadActor";
import { withAudit } from "@/server/audit";
import type { Actor } from "@/server/policy/types";
import { addComment, archiveComment } from "@/server/services/journal";
import {
  purgeCandidates,
  purgePeople,
  retryStorageOrphans,
  runPurge,
} from "@/server/services/purge";
import type { StorageService } from "@/server/storage/types";
import { makeComment, makeMission, makePerson, makeTrack, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};

function who(key: string): Actor {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
}

function storage(fail = false): StorageService & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    driver: "memory",
    deleted,
    put: () => Promise.resolve(),
    get: () => Promise.reject(new Error("absent")),
    delete: (key: string) => {
      if (fail) return Promise.reject(new Error("Stockage indisponible"));
      deleted.push(key);
      return Promise.resolve();
    },
  };
}

/** Rows that still name the person, in every table having a person column. */
async function remaining(personId: string): Promise<Record<string, number>> {
  const columns = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_name IN ('person_id', 'mentee_id', 'mentor_id', 'entity_id')`;
  const out: Record<string, number> = {};
  for (const c of columns) {
    const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM "${c.table_name}" WHERE "${c.column_name}" = $1`,
      personId,
    );
    const n = Number(rows[0]?.n ?? 0);
    if (n > 0) out[`${c.table_name}.${c.column_name}`] = n;
  }
  const persons = await db.person.count({ where: { id: personId } });
  if (persons > 0) out.persons = persons;
  return out;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "diamant"]) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (actor) actors[key] = actor;
  }
  // An abandoned candidacy closed 13 months ago: eligible.
  const abandoned = await db.candidacy.findFirstOrThrow({ where: { stage: "ABANDONED" } });
  await db.candidacy.update({
    where: { id: abandoned.id },
    data: { closedAt: new Date("2025-10-01T00:00:00.000Z") },
  });
}, 180_000);

describe("GDPR purge", () => {
  it("lists the same eligible people to every account; MANUAL mode purges nothing by itself", async () => {
    const list = await purgeCandidates(db, who("topaze"), day);
    expect(await purgeCandidates(db, who("diamant"), day)).toEqual(list);
    const noFunction: Actor = { ...who("diamant"), profiles: new Set() };
    expect(await purgeCandidates(db, noFunction, day)).toEqual(list);
    expect(list.map((c) => c.rule).sort()).toEqual(["ABANDONED", "RETENTION"]);
    const before = await db.person.count();
    const result = await runPurge(db, storage(), day);
    expect(result).toMatchObject({ mode: "MANUAL", eligible: 2, purged: 0 });
    expect(await db.person.count()).toBe(before);
    expect(
      await db.notification.count({ where: { dedupeKey: { startsWith: "PURGE_PENDING:" } } }),
    ).toBeGreaterThan(0);
  });

  it("refuses a person who is not eligible, whatever the account", async () => {
    const active = await db.person.findFirstOrThrow({ where: { status: "ACTIVE" } });
    for (const key of ["topaze", "diamant"]) {
      await expect(
        purgePeople(db, storage(), who(key), { personIds: [active.id] }, day),
      ).rejects.toThrow(/pas éligible/);
    }
  });

  it("purges a person who left: nothing left in the database, logs anonymised, minimal trace", async () => {
    const [target] = (await purgeCandidates(db, who("topaze"), day)).filter(
      (c) => c.rule === "RETENTION",
    );
    if (!target) throw new Error("no retention candidate");
    // Logs about her exist before.
    await db.accessLog.create({
      data: {
        userId: who("topaze").userId,
        personId: target.id,
        scope: "SENSITIVE_VIEW",
        context: "fiche",
      },
    });
    const auditBefore = await db.auditLog.count();
    const store = storage();
    const outcome = await purgePeople(db, store, who("topaze"), { personIds: [target.id] }, day);
    expect(outcome).toEqual({ purged: 1, orphans: 0 });
    expect(await remaining(target.id)).toEqual({});
    // Logs kept (anonymised), plus one trace.
    expect(await db.auditLog.count()).toBe(auditBefore + 1);
    const trace = await db.auditLog.findFirstOrThrow({
      where: { action: "PURGE" },
      orderBy: { at: "desc" },
    });
    expect(trace).toMatchObject({
      actorId: who("topaze").userId,
      entity: "Person",
      field: "purge",
    });
    expect(trace.newValue).toMatchObject({ count: 1, rule: "RETENTION" });
    expect(JSON.stringify(trace)).not.toContain(target.name.split(" ")[1] ?? "§");
    const anonymised = await db.accessLog.findMany({ where: { personId: trace.entityId } });
    expect(anonymised.length).toBe(1);
    expect(anonymised[0]?.context).toBeNull();
  });

  it("purges an abandoned candidate; a file that cannot be deleted is kept for a new attempt", async () => {
    const [target] = await purgeCandidates(db, who("topaze"), day);
    if (!target) throw new Error("no candidate");
    expect(target.rule).toBe("ABANDONED");
    await db.storageOrphan.deleteMany();
    // Give her a stored document so that the storage is involved.
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO documents (id, person_id, kind, copy, storage_key, file_name, mime_type, size_bytes, sha256, created_at, updated_at)
        VALUES ('doc_purge_test', ${target.id}, 'OTHER', 'UL', 'purge/test-key', 'test.pdf', 'application/pdf', 10, ${"0".repeat(64)}, now(), now())`;
    });
    const outcome = await purgePeople(
      db,
      storage(true),
      who("topaze"),
      { personIds: [target.id] },
      day,
    );
    expect(outcome).toEqual({ purged: 1, orphans: 1 });
    expect(await remaining(target.id)).toEqual({});
    expect(await db.storageOrphan.count({ where: { storageKey: "purge/test-key" } })).toBe(1);
    // Retried later, it goes.
    expect(await retryStorageOrphans(db, storage(), who("topaze"))).toEqual({
      deleted: 1,
      remaining: 0,
    });
    expect(await db.storageOrphan.count()).toBe(0);
  });

  it("erases her mission lines and their logs; the missions and the other lines stay", async () => {
    const actor = who("topaze");
    const target = await makePerson(db, {
      status: "LEFT",
      leftAt: new Date("2021-01-15T00:00:00.000Z"),
      purgeEligibleAt: new Date("2026-01-15T00:00:00.000Z"),
    });
    const other = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const lines = await withAudit(db, actor, async (tx, audit) => {
      const add = async (missionId: string, personId: string, removed = false) => {
        const row = await tx.missionAttendance.create({ data: { missionId, personId } });
        audit.created("MissionAttendance", row.id, row);
        if (!removed) return row;
        const after = await tx.missionAttendance.update({
          where: { id: row.id },
          data: { removedAt: new Date(), removedById: actor.userId },
        });
        audit.updated("MissionAttendance", row.id, row, after);
        return after;
      };
      const present = await makeMission(tx);
      const left = await makeMission(tx);
      for (const m of [present, left]) audit.created("Mission", m.id, m);
      return {
        hers: [await add(present.id, target.id), await add(left.id, target.id, true)],
        others: [await add(present.id, other.id), await add(left.id, other.id)],
        missions: [present, left],
      };
    });
    const missionIds = lines.missions.map((m) => m.id);
    const hersIds = lines.hers.map((l) => l.id);
    /** Entries that hold the text anywhere: entity, old value or new value. */
    const naming = (id: string) => db.$queryRaw<{ id: string }[]>`
      SELECT id FROM audit_logs
      WHERE entity_id = ${id}
        OR strpos(coalesce(old_value::text, ''), ${id}) > 0
        OR strpos(coalesce(new_value::text, ''), ${id}) > 0`;
    const otherEntries = await naming(other.id);
    expect(await naming(target.id)).toHaveLength(2);
    expect(otherEntries).toHaveLength(2);
    const missionsBefore = await db.mission.findMany({ where: { id: { in: missionIds } } });

    const outcome = await purgePeople(db, storage(), actor, { personIds: [target.id] }, day);
    expect(outcome).toEqual({ purged: 1, orphans: 0 });

    expect(await remaining(target.id)).toEqual({});
    for (const id of [target.id, ...hersIds]) expect(await naming(id)).toEqual([]);
    expect(await db.missionAttendance.count({ where: { id: { in: hersIds } } })).toBe(0);
    expect(await db.mission.findMany({ where: { id: { in: missionIds } } })).toEqual(
      missionsBefore,
    );
    expect(
      await db.missionAttendance.findMany({
        where: { missionId: { in: missionIds } },
        orderBy: { id: "asc" },
      }),
    ).toEqual([...lines.others].sort((a, b) => (a.id < b.id ? -1 : 1)));
    expect(await naming(other.id)).toEqual(otherEntries);
    for (const id of missionIds)
      expect(await db.auditLog.count({ where: { entity: "Mission", entityId: id } })).toBe(1);
  });

  it("erases her comments, live and taken off, and their logs; those of others stay", async () => {
    const actor = who("topaze");
    const target = await makePerson(db, {
      status: "LEFT",
      leftAt: new Date("2021-01-15T00:00:00.000Z"),
      purgeEligibleAt: new Date("2026-01-15T00:00:00.000Z"),
    });
    const other = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const add = async (personId: string) =>
      (await addComment(db, actor, { personId, body: "Avis fictif" })).id;
    const live = await add(target.id);
    const takenOff = await add(target.id);
    await archiveComment(db, actor, { commentId: takenOff });
    const kept = [
      await add(other.id),
      (await makeComment(db, { personId: other.id, authorId: actor.userId })).id,
    ];
    const naming = (id: string) => db.$queryRaw<{ id: string }[]>`
      SELECT id FROM audit_logs WHERE strpos(audit_logs::text, ${id}) > 0 ORDER BY id`;
    // Two creations and one withdrawal: all three have to be anonymised.
    expect(await naming(target.id)).toHaveLength(2);
    expect(await naming(takenOff)).toHaveLength(2);
    const keptRows = await db.personComment.findMany({
      where: { id: { in: kept } },
      orderBy: { id: "asc" },
    });
    const keptEntries = await naming(other.id);
    expect(keptEntries).toHaveLength(1);

    const outcome = await purgePeople(db, storage(), actor, { personIds: [target.id] }, day);
    expect(outcome).toEqual({ purged: 1, orphans: 0 });

    expect(await remaining(target.id)).toEqual({});
    for (const id of [target.id, live, takenOff]) expect(await naming(id)).toEqual([]);
    expect(await db.personComment.count({ where: { id: { in: [live, takenOff] } } })).toBe(0);
    expect(
      await db.personComment.findMany({ where: { id: { in: kept } }, orderBy: { id: "asc" } }),
    ).toEqual(keptRows);
    expect(keptRows).toHaveLength(2);
    expect(await naming(other.id)).toEqual(keptEntries);
  });

  it("purged person leaves no track, and the entries about her tracks are anonymised", async () => {
    const actor = who("topaze");
    const target = await makePerson(db, {
      status: "LEFT",
      leftAt: new Date("2021-01-15T00:00:00.000Z"),
      purgeEligibleAt: new Date("2026-01-15T00:00:00.000Z"),
    });
    const other = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const [ended, open, kept] = await withAudit(db, actor, async (tx, audit) => {
      const rows = [
        await makeTrack(tx, {
          personId: target.id,
          endedOn: day,
          endReason: "LEFT",
          startedOn: day,
        }),
        await makeTrack(tx, { personId: target.id }),
        await makeTrack(tx, { personId: other.id }),
      ] as const;
      for (const row of rows) audit.created("TraineeTrack", row.id, row);
      return rows;
    });
    await purgePeople(db, storage(), actor, { personIds: [target.id] }, day);

    expect(await remaining(target.id)).toEqual({});
    expect(await db.traineeTrack.findMany({ where: { id: { in: [ended.id, open.id] } } })).toEqual(
      [],
    );
    expect(await db.traineeTrack.findUnique({ where: { id: kept.id } })).toEqual(kept);
    const naming = (id: string) => db.$queryRaw<{ id: string }[]>`
      SELECT id FROM audit_logs WHERE strpos(audit_logs::text, ${id}) > 0`;
    for (const id of [target.id, ended.id, open.id]) expect(await naming(id)).toEqual([]);
    expect(await naming(kept.id)).toHaveLength(1);
  });

  describe("the logged e-mails", () => {
    /** Purges somebody who left, with a dossier signed by a parent; what is left of the mails. */
    async function purgeAfterMails(options: {
      mails: string[];
      sibling?: "code" | "answers" | "contact";
      /** Signed by the link, as today: no address on the signature, only in the answers. */
      byLink?: boolean;
      herFiles?: boolean;
      nameOnPage?: string;
    }) {
      const parent = `parent.${String(Math.random()).slice(2)}@exemple.test`;
      const hers = `enfant.${String(Math.random()).slice(2)}@exemple.test`;
      const signedAt = new Date("2020-01-10T00:00:00.000Z");
      const { id } = await makePerson(db, {
        email: hers,
        lastName: options.nameOnPage ?? "Fictive-Purge",
        firstName: "Élodie",
        status: "LEFT",
        leftAt: new Date("2020-02-01T00:00:00.000Z"),
        purgeEligibleAt: new Date("2023-02-01T00:00:00.000Z"),
      });
      await db.dossierSubmission.create({
        data: {
          personId: id,
          status: "COMPLETE",
          ...(options.byLink && {
            schemaVersion: DOSSIER_SCHEMA_VERSION,
            data: {
              identity: { firstName: "Élodie", lastName: "Fictive-Purge" },
              guardian: { email: parent },
            },
          }),
          signatures: {
            create: {
              signerRole: "PARENT",
              signerName: "Parent Fictif",
              imageKey: `purge/${id}`,
              method: options.byLink ? "DOSSIER_LINK" : "OTP_EMAIL",
              verifiedEmail: options.byLink ? null : parent,
              signedAt,
            },
          },
        },
      });
      if (options.sibling) {
        const sibling = await makePerson(db);
        if (options.sibling === "contact")
          await db.emergencyContact.create({
            data: { personId: sibling.id, lastName: "Fictif", email: parent.toUpperCase() },
          });
        else
          await db.dossierSubmission.create({
            data: {
              personId: sibling.id,
              ...(options.sibling === "answers" && {
                data: { guardian: { email: ` ${parent.toUpperCase()}` } },
              }),
              ...(options.sibling === "code" && {
                otpChallenges: {
                  create: { codeHash: "c".repeat(64), email: parent.toUpperCase(), expiresAt: day },
                },
              }),
            },
          });
      }
      const sent: string[] = [];
      for (const to of options.mails) {
        const mail = await db.outboundMail.create({
          data: {
            to: to.replace("PARENT", parent).replace("HERS", hers),
            subject: "Bonjour",
            payload: "chiffre",
            attachments: [
              ...(options.herFiles === false
                ? []
                : [{ filename: documentFileName("Fictive-Purge", "Élodie", "FI"), size: 1 }]),
              { filename: "Charte.pdf", size: 1 },
            ],
          },
        });
        sent.push(mail.id);
      }
      await purgePeople(db, storage(), who("topaze"), { personIds: [id] }, day);
      const left = await db.outboundMail.findMany({
        where: { id: { in: sent } },
        orderBy: { createdAt: "asc" },
      });
      return left.map((m) => ({
        to: m.to.replace(parent, "PARENT").replace(hers, "HERS"),
        files: (m.attachments as { filename: string }[]).map((a) => a.filename),
      }));
    }

    it("deletes a mail when every recipient is hers alone", async () => {
      expect(await purgeAfterMails({ mails: ["HERS", "PARENT", "HERS, PARENT"] })).toEqual([]);
    });

    it.each(["code", "answers", "contact"] as const)(
      "keeps a mail without her files to a parent shared with a sibling who has not signed (%s)",
      async (sibling) => {
        const left = await purgeAfterMails({ mails: ["PARENT"], sibling, herFiles: false });
        expect(left.map((m) => m.to)).toEqual(["PARENT"]);
      },
    );

    it.each(["code", "answers", "contact"] as const)(
      "deletes the mail of her own files, even to a parent shared with a sibling (%s)",
      async (sibling) => {
        const mails = ["PARENT", "HERS, PARENT", "HERS"];
        expect(await purgeAfterMails({ mails, sibling })).toEqual([]);
      },
    );

    it("keeps « a@, b@ » when b@ is not hers, and masks only what is certainly hers", async () => {
      const files = ["effacé_FI.pdf", "Charte.pdf"];
      expect(await purgeAfterMails({ mails: ["HERS, autre.fictif@exemple.test"] })).toEqual([
        { to: "effacé, autre.fictif@exemple.test", files },
      ]);
      // Whoever the address is shared with, her files no longer name her.
      const mails = [
        "HERS, PARENT, autre.fictif@exemple.test",
        "PARENT, autre.fictif@exemple.test",
      ];
      expect(await purgeAfterMails({ mails, sibling: "answers" })).toEqual([
        { to: "effacé, PARENT, autre.fictif@exemple.test", files },
        { to: "PARENT, autre.fictif@exemple.test", files },
      ]);
      expect(
        await purgeAfterMails({ mails: ["HERS, PARENT"], sibling: "answers", herFiles: false }),
      ).toEqual([{ to: "effacé, PARENT", files: ["Charte.pdf"] }]);
    });

    it("signed by the link: the parent's address is only in the answers, the mail goes", async () => {
      const mails = ["HERS, PARENT", "PARENT"];
      expect(await purgeAfterMails({ mails, byLink: true })).toEqual([]);
      expect(await purgeAfterMails({ mails, byLink: true, herFiles: false })).toEqual([]);
      expect(await purgeAfterMails({ mails, byLink: true, sibling: "answers" })).toEqual([]);
    });

    it("finds her files by the name typed in the dossier, when her page says another one", async () => {
      expect(
        await purgeAfterMails({
          mails: ["HERS, PARENT"],
          byLink: true,
          sibling: "answers",
          nameOnPage: "Autre-Nom",
        }),
      ).toEqual([]);
    });

    it("two siblings, « Marie » and « Marie Anne »: each purge takes only her own mails", async () => {
      const parent = "parent.fratrie@exemple.test";
      for (const [purged, kept] of [
        ["Marie", "Marie Anne"],
        ["Marie Anne", "Marie"],
      ] as const) {
        const ids: Record<string, string> = {};
        const mails: Record<string, string[]> = {};
        for (const firstName of [purged, kept]) {
          const email = `${firstName.replace(" ", ".")}@exemple.test`.toLowerCase();
          const { id } = await makePerson(db, {
            email,
            firstName,
            lastName: "Fratrie",
            status: "LEFT",
            leftAt: new Date("2020-02-01T00:00:00.000Z"),
            purgeEligibleAt: new Date("2023-02-01T00:00:00.000Z"),
          });
          ids[firstName] = id;
          await db.dossierSubmission.create({
            data: {
              personId: id,
              status: "COMPLETE",
              schemaVersion: DOSSIER_SCHEMA_VERSION,
              data: {
                identity: { firstName, lastName: "Fratrie" },
                contact: { email },
                guardian: { email: parent },
              },
            },
          });
          mails[firstName] = [];
          for (const to of [`${email}, ${parent}`, parent]) {
            const mail = await db.outboundMail.create({
              data: {
                to,
                subject: "Bonjour",
                payload: "chiffre",
                attachments: [
                  { filename: documentFileName("Fratrie", firstName, "FI"), size: 1 },
                  { filename: "Charte.pdf", size: 1 },
                ],
              },
            });
            mails[firstName].push(mail.id);
          }
        }
        const all = { id: { in: Object.values(mails).flat() } };
        const others = { id: { in: mails[kept] ?? [] } };
        const before = await db.outboundMail.findMany({ where: others, orderBy: { id: "asc" } });
        await purgePeople(db, storage(), who("topaze"), { personIds: [ids[purged] ?? ""] }, day);
        expect(await db.outboundMail.findMany({ where: all, orderBy: { id: "asc" } })).toEqual(
          before,
        );
        // The last of the family: nothing is left.
        await purgePeople(db, storage(), who("topaze"), { personIds: [ids[kept] ?? ""] }, day);
        expect(await db.outboundMail.count({ where: all })).toBe(0);
      }
    });
  });

  it("waits for a line being added to her, then anonymises its entry too", async () => {
    const actor = who("topaze");
    const target = await makePerson(db, {
      status: "LEFT",
      leftAt: new Date("2021-01-15T00:00:00.000Z"),
      purgeEligibleAt: new Date("2026-01-15T00:00:00.000Z"),
    });
    const mission = await makeMission(db);
    const blocked = async () => {
      const [row] = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
      return row?.n ?? 0;
    };

    let purge: ReturnType<typeof purgePeople> | undefined;
    await withAudit(db, actor, async (tx, audit) => {
      const row = await tx.missionAttendance.create({
        data: { missionId: mission.id, personId: target.id },
      });
      audit.created("MissionAttendance", row.id, row);
      // The purge starts while this line is not committed yet, and has to wait for it.
      purge = purgePeople(db, storage(), actor, { personIds: [target.id] }, day);
      await vi.waitFor(
        async () => {
          expect(await blocked()).toBe(1);
        },
        { timeout: 4_000 },
      );
    });
    expect(await purge).toEqual({ purged: 1, orphans: 0 });

    expect(await remaining(target.id)).toEqual({});
    const entries = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM audit_logs WHERE strpos(coalesce(new_value::text, ''), ${target.id}) > 0`;
    expect(entries).toEqual([]);
  });
});
