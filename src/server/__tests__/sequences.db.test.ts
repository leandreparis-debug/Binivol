import { describe, expect, it } from "vitest";
import { makePerson, makeReference } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const numbers = (refs: string[]) => refs.map((r) => Number(r.slice(2))).sort((a, b) => a - b);

describe("readable numbers", () => {
  it("gives distinct, increasing refs to 20 concurrent creations", async () => {
    const people = await Promise.all(Array.from({ length: 20 }, () => makePerson(db)));
    const refs = people.map((p) => p.ref);
    expect(new Set(refs).size).toBe(20);
    expect(refs.every((r) => /^P-\d{5}$/.test(r))).toBe(true);
    const sorted = numbers(refs);
    const first = sorted[0] ?? 0;
    expect(sorted).toEqual(Array.from({ length: 20 }, (_, i) => first + i));
  });

  it("uses one sequence per entity", async () => {
    const person = await makePerson(db);
    const reference = await makeReference(db);
    const record = await db.trainingRecord.create({
      data: { personId: person.id, referenceId: reference.id },
    });
    expect(record.ref).toMatch(/^S-\d{5}$/);
  });

  it("pads to five digits and keeps growing", async () => {
    const [ref] = await db.$transaction(async (tx) => {
      await tx.$executeRaw`CREATE TEMP SEQUENCE ref_test START 1`;
      const first = await tx.$queryRaw<
        { ref: string }[]
      >`SELECT binivol_next_ref('F-', 'ref_test'::regclass) AS ref`;
      await tx.$queryRaw`SELECT setval('ref_test', 99999)::text`;
      const next = await tx.$queryRaw<
        { ref: string }[]
      >`SELECT binivol_next_ref('F-', 'ref_test'::regclass) AS ref`;
      return [[first[0]?.ref, next[0]?.ref]];
    });
    expect(ref).toEqual(["F-00001", "F-100000"]);
  });
});
