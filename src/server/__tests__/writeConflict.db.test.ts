import { beforeEach, describe, expect, it } from "vitest";
import type { Tx } from "@/server/db";
import { DomainError, translateWriteConflict } from "@/server/errors";
import { makePerson } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";

/** The real shape of the errors of a deadlock, with this Prisma and this driver. */
const db = getTestDb();
const lock = (tx: Tx, id: string) =>
  tx.$queryRaw`SELECT id FROM persons WHERE id = ${id} FOR UPDATE`;
const update = (tx: Tx, id: string) =>
  tx.person.update({ where: { id }, data: { notes: "Note fictive" } });

beforeEach(() => resetDatabase(db));

describe("two transactions that wait for each other", () => {
  it.each([
    ["raw queries", lock],
    ["Prisma queries", update],
  ])("%s: the one that is stopped gets the message", async (_, take) => {
    const [a, b] = [await makePerson(db), await makePerson(db)];
    let ready = 0;
    let go: () => void = () => undefined;
    const both = new Promise<void>((resolve) => (go = resolve));
    const crossing = (first: string, second: string) =>
      db.$transaction(
        async (tx) => {
          await take(tx, first);
          ready += 1;
          if (ready === 2) go();
          await both;
          await take(tx, second);
        },
        { timeout: 20_000 },
      );
    const results = await Promise.allSettled([crossing(a.id, b.id), crossing(b.id, a.id)]);
    const stopped = results.filter((r) => r.status === "rejected");
    expect(stopped).toHaveLength(1);
    const error: unknown = translateWriteConflict(stopped[0]?.reason);
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: "WRITE_CONFLICT",
      message: "Quelqu'un modifiait la même fiche. Recommence.",
    });
  });
});
