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
