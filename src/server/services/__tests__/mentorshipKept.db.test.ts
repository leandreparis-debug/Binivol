import { beforeAll, describe, expect, it } from "vitest";
import { statusChangeSchema } from "@/lib/personForms";
import { withAudit } from "@/server/audit";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { gdprExport } from "@/server/services/gdprExport";
import { changePersonStatus } from "@/server/services/personWrites";
import { purgePeople } from "@/server/services/purge";
import { memoryStorage } from "@/server/storage/memory";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";
import { unzip } from "@/test/unzip";

/**
 * No screen speaks of mentors any more, and nothing starts a mentorship. The
 * rows stay in the database: what they still go through is held here.
 */
const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
let actor: Actor;

beforeAll(async () => {
  const user = await makeUser(db);
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("actor");
  actor = loaded;
});

async function volunteer(lastName: string, leftAt?: Date) {
  return makePerson(db, {
    lastName,
    nivol: testNivol(),
    status: leftAt ? "LEFT" : "ACTIVE",
    ...(leftAt && { leftAt, leftReason: "MOVED", purgeEligibleAt: d("2025-01-01") }),
  });
}

/** A mentorship written as the former screen did, with its line of the journal. */
const mentorship = (menteeId: string, mentorId: string, endDate: Date | null = null) =>
  withAudit(db, { userId: actor.userId, label: actor.name }, async (tx, audit) => {
    const row = await tx.mentorship.create({
      data: { menteeId, mentorId, startDate: d("2026-02-01"), endDate },
    });
    audit.created("Mentorship", row.id, row);
    return row;
  });

describe("the mentorships kept without a screen", () => {
  it("a departure still closes a mentorship", async () => {
    const [mentee, mentor, other] = await Promise.all([
      volunteer("Filleul"),
      volunteer("Parrain"),
      volunteer("Autre"),
    ]);
    const asMentee = await mentorship(mentee.id, mentor.id);
    const asMentor = await mentorship(other.id, mentee.id);
    const ended = await mentorship(mentee.id, other.id, d("2026-05-01"));
    const elsewhere = await mentorship(other.id, mentor.id);
    // Exactly what the form sends: no `endMentorships`.
    const result = await changePersonStatus(
      db,
      actor,
      statusChangeSchema.parse({
        personId: mentee.id,
        status: "LEFT",
        leftAt: "2026-11-05",
        leftReason: "MOVED",
        endAppointments: false,
      }),
      day,
    );
    expect(result.endedMentorships).toBe(2);
    const endOf = async (id: string) =>
      (await db.mentorship.findUniqueOrThrow({ where: { id } })).endDate;
    expect(await endOf(asMentee.id)).toEqual(d("2026-11-05"));
    expect(await endOf(asMentor.id)).toEqual(d("2026-11-05"));
    expect(await endOf(ended.id)).toEqual(d("2026-05-01"));
    expect(await endOf(elsewhere.id)).toBeNull();
    // Told in the journal.
    expect(
      await db.auditLog.count({
        where: { entity: "Mentorship", entityId: asMentee.id, action: "UPDATE" },
      }),
    ).toBeGreaterThan(0);
  });

  it("the GDPR export still lists it, on both sides", async () => {
    const [mentee, mentor] = await Promise.all([volunteer("Exporté"), volunteer("Exportateur")]);
    await mentorship(mentee.id, mentor.id, d("2026-05-01"));
    const listed = async (personId: string) => {
      const { zip } = await gdprExport(db, null, actor, personId);
      const json = unzip(zip).get("donnees.json")?.toString("utf8") ?? "{}";
      return (JSON.parse(json) as { parrainages: unknown }).parrainages;
    };
    const period = { debut: "2026-02-01", fin: "2026-05-01", note: null };
    expect(await listed(mentee.id)).toEqual([
      { role: "filleul", avec: `${mentor.firstName} Exportateur`, ...period },
    ]);
    expect(await listed(mentor.id)).toEqual([
      { role: "parrain", avec: `${mentee.firstName} Exporté`, ...period },
    ]);
  });

  it.each(["mentee", "mentor"] as const)(
    "the purge treats it as before: the %s goes, the other person stays",
    async (side) => {
      const gone = await volunteer("Partie", d("2020-01-01"));
      const kept = await volunteer("Restée");
      const row = await (side === "mentee"
        ? mentorship(gone.id, kept.id, d("2026-05-01"))
        : mentorship(kept.id, gone.id, d("2026-05-01")));
      const outcome = await purgePeople(db, memoryStorage(), actor, { personIds: [gone.id] }, day);
      expect(outcome).toEqual({ purged: 1, orphans: 0 });
      expect(await db.mentorship.count({ where: { id: row.id } })).toBe(0);
      expect(await db.person.findUniqueOrThrow({ where: { id: kept.id } })).toEqual(kept);
      // The line of the journal stays, and no longer says which mentorship it was.
      expect(await db.auditLog.count({ where: { entityId: row.id } })).toBe(0);
    },
  );
});
