// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { DbOrTx } from "@/server/db";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { personTrainings } from "../personProfile";

vi.mock("@/server/policy/can", () => ({
  authorize: vi.fn(),
  can: vi.fn(),
  personPageAccess: vi.fn(),
}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

it("tells which lines wait for « Valider », with the last day of their date", async () => {
  const line = (id: string, patch: object) => ({
    id,
    ref: id,
    referenceId: "t1",
    result: "REGISTERED",
    date: day("2026-12-12"),
    expiresAt: null,
    place: null,
    cancelledAt: null,
    session: null,
    reference: { code: "PSE", label: "PSE", category: "SECOURS", sortOrder: 1 },
    ...patch,
  });
  const rows = [
    line("two-days", { session: { startDate: day("2026-12-12"), endDate: day("2026-12-13") } }),
    line("imported", { result: "TO_CONFIRM" }),
    line("undated", { date: null }),
    line("cancelled", { cancelledAt: day("2026-12-01") }),
    line("passed", { result: "PASSED" }),
    line("absent", { result: "ABSENT" }),
  ];
  const db = {
    trainingRecord: { findMany: () => Promise.resolve(rows) },
    trainingWish: { findMany: () => Promise.resolve([]) },
  } as unknown as DbOrTx;
  const { groups } = await personTrainings(
    db,
    {} as Actor,
    "p1",
    {} as PersonFacts,
    60,
    day("2026-12-29"),
  );
  expect(
    groups
      .flatMap((g) => g.lines)
      .map((l) => [l.id, l.pending, l.lastDay?.toISOString().slice(0, 10)]),
  ).toEqual([
    ["two-days", true, "2026-12-13"],
    ["imported", true, "2026-12-12"],
    ["undated", true, undefined],
    ["cancelled", false, "2026-12-12"],
    ["passed", false, "2026-12-12"],
    ["absent", false, "2026-12-12"],
  ]);
});
