import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { rewriteAcceptedWarnings } from "@/server/services/acceptedWarningsCleanup";
import { makePerson, makeReference, makeUser } from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/** The SQL written in docs/mise-en-service.md is run by hand on real data: it is tested here. */
const db = getTestDb();
const blocks = [
  ...readFileSync("docs/mise-en-service.md", "utf8").matchAll(/```sql\n([\s\S]*?)```/g),
].map((m) => m[1] ?? "");
const block = (marker: string) => {
  const found = blocks.filter((b) => b.includes(marker));
  if (found.length !== 1) throw new Error(`${marker}: ${String(found.length)} blocks`);
  return found[0] ?? "";
};
const count = async () =>
  (
    await db.$queryRawUnsafe<{ auteur_actif: bigint; auteur_desactive: bigint }[]>(
      block("auteur_desactive"),
    )
  ).map((r) => [Number(r.auteur_actif), Number(r.auteur_desactive)])[0];

beforeEach(async () => {
  await resetDatabase(db);
});

describe("docs/mise-en-service.md, « Passage au lot 2 »", () => {
  it("every counting query runs and only reads", async () => {
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    for (const sql of blocks) {
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        await tx.$queryRawUnsafe(sql);
      });
    }
  });

  it("counts the open tasks in nobody's list, by active and inactive author", async () => {
    const author = await makeUser(db);
    const gone = await makeUser(db, { active: false });
    const project = await db.todoProject.create({
      data: { name: "Projet fictif", ownerId: author.id },
    });
    const task = (
      title: string,
      data: Partial<Prisma.TodoUncheckedCreateInput> = {},
      assignees: Prisma.TodoAssigneeUncheckedCreateWithoutTodoInput[] = [],
    ) =>
      db.todo.create({
        data: { title, ownerId: author.id, ...data, assignees: { create: assignees } },
      });
    const removed = { userId: author.id, removedAt: new Date() };
    await task("Perdue 1", {}, [removed]);
    await task("Perdue 2");
    await task("À l'auteur désactivé", { ownerId: gone.id });
    await task("Dans sa liste", {}, [{ userId: author.id, position: 3 }]);
    await task("Dans un projet", { projectId: project.id });
    await task("Faite", { completedAt: new Date(), completedById: author.id });
    await task("Archivée", { archivedAt: new Date() });
    expect(await count()).toEqual([2, 1]);
  });
});

describe("docs/mise-en-service.md, « Passage au lot 4 »", () => {
  const value = async (tx: Pick<typeof db, "$queryRawUnsafe">, column: string) => {
    const rows = await tx.$queryRawUnsafe<Record<string, bigint>[]>(block(`AS ${column}`));
    expect(rows).toHaveLength(1);
    return Number(rows[0]?.[column]);
  };
  /** The figure once `change` is done, then everything is undone. */
  const after = async (column: string, ...change: string[]) => {
    let found: number | undefined;
    const undo = new Error("undo");
    await db
      .$transaction(async (tx) => {
        for (const sql of change) await tx.$executeRawUnsafe(sql);
        found = await value(tx, column);
        throw undo;
      })
      .catch((error: unknown) => {
        if (error !== undo) throw error;
      });
    return found;
  };

  it("gives the expected figures on a healthy database", async () => {
    expect(await value(db, "droits_par_defaut")).toBe(0);
    expect(await value(db, "purge_automatique")).toBe(0);
    expect(await value(db, "migration_passee")).toBe(1);
    // « Passage au lot 10 »
    expect(await value(db, "migration_lot10_passee")).toBe(1);
    expect(await value(db, "roles_en_trop")).toBe(0);
  });

  it("sees rights given in advance, and what they open to Binitenue", async () => {
    const grant =
      "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO binivol_share_reader";
    expect(await after("droits_par_defaut", grant)).toBe(1);
    expect(await after("roles_en_trop", "GRANT SELECT ON missions TO binivol_share_reader")).toBe(
      1,
    );
    expect(
      await after("roles_en_trop", "GRANT UPDATE ON mission_attendances TO binivol_share_reader"),
    ).toBe(1);
  });

  it("sees the automatic purge, not the manual one", async () => {
    const setting = await db.setting.create({ data: { key: "PURGE_MODE", value: "MANUAL" } });
    expect(await value(db, "purge_automatique")).toBe(0);
    await db.setting.update({ where: { id: setting.id }, data: { value: "AUTOMATIC" } });
    expect(await value(db, "purge_automatique")).toBe(1);
  });

  it("sees a transaction open for more than ten seconds, and only that", async () => {
    // The threshold is shortened here: the test does not wait ten seconds.
    const sql = block("AS transactions_longues");
    const short = sql.replace("10 seconds", "50 milliseconds");
    expect(short).not.toBe(sql);
    const count = async (query: string) =>
      Number(
        (await db.$queryRawUnsafe<{ transactions_longues: bigint }[]>(query))[0]
          ?.transactions_longues,
      );
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1`;
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await count(sql)).toBe(0);
      expect(await count(short)).toBe(1);
    });
  });
});

describe("docs/mise-en-service.md, « Passage au lot 3 »", () => {
  const value = async (column: string) => {
    const rows = await db.$queryRawUnsafe<Record<string, bigint>[]>(block(`AS ${column}`));
    expect(rows).toHaveLength(1);
    return Number(rows[0]?.[column]);
  };
  const day = new Date("2026-12-12T00:00:00.000Z");
  const at = new Date("2026-12-01T10:00:00.000Z");
  const later = new Date("2026-12-01T10:00:00.001Z");
  const lines = async () => {
    const reference = await makeReference(db);
    const session = (cancelledAt: Date | null) =>
      db.trainingSession.create({
        data: { referenceId: reference.id, startDate: day, cancelledAt },
      });
    const line = async (data: Partial<Prisma.TrainingRecordUncheckedCreateInput>) =>
      db.trainingRecord.create({
        data: {
          personId: (await makePerson(db)).id,
          referenceId: reference.id,
          result: "REGISTERED",
          date: day,
          ...data,
        },
      });
    return { cancelled: await session(at), live: await session(null), line };
  };

  it("counts the registrations cancelled at another moment than their date", async () => {
    expect(await value("annulees_a_part")).toBe(0);
    const { cancelled, live, line } = await lines();
    await line({ sessionId: cancelled.id, cancelledAt: at }); // With the date: comes back.
    await line({ sessionId: cancelled.id }); // Left live by the old version: comes back.
    await line({ sessionId: live.id, cancelledAt: at });
    await line({ sessionId: cancelled.id, cancelledAt: later, result: "PASSED" });
    expect(await value("annulees_a_part")).toBe(0);
    await line({ sessionId: cancelled.id, cancelledAt: later });
    expect(await value("annulees_a_part")).toBe(1);
  });

  it("counts the lines of a date without a day of their own", async () => {
    const { live, line } = await lines();
    await line({ sessionId: live.id });
    await line({ date: null });
    await line({ sessionId: live.id, date: null, cancelledAt: at });
    expect(await value("lignes_sans_jour")).toBe(0);
    await line({ sessionId: live.id, date: null });
    expect(await value("lignes_sans_jour")).toBe(1);
  });

  it("counts the old texts of the audit, as many as the command rewrites", async () => {
    const entry = (data: Partial<Prisma.AuditLogUncheckedCreateInput>) =>
      db.auditLog.create({
        data: { action: "CREATE", entity: "TrainingRecord", field: "acceptedWarnings", ...data },
      });
    await entry({ newValue: ["Anne Exemple n'est pas présent(e) (statut : parti)."] });
    await entry({ newValue: ["La date de réussite (12/01/2027) est dans le futur."] });
    await entry({ newValue: { codes: ["NOT_PRESENT"] } });
    await entry({ entityId: "line1", newValue: { personId: "p1", codes: ["NOT_PRESENT"] } });
    await entry({ entity: "Appointment", entityId: "a1", newValue: ["Une phrase"] });
    await entry({});
    expect(await value("avertissements_en_texte")).toBe(2);
    const cli = { userId: null, label: "CLI" };
    expect((await rewriteAcceptedWarnings(db, cli)).entries).toBe(2);
    await rewriteAcceptedWarnings(db, cli, { write: true });
    expect(await value("avertissements_en_texte")).toBe(0);
  });
});
