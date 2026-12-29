import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { makeUser } from "./factories";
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
