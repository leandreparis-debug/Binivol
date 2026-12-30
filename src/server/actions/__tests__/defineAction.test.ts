import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineAction, definePublicAction } from "../defineAction";

vi.mock("@/server/auth/actor", () => ({ getActor: () => Promise.resolve({ userId: "u1" }) }));
vi.mock("@/server/policy/can", async (original) => ({
  ...(await original<object>()),
  authorize: () => undefined,
}));

/** Two people change the same page: the database stops one of them (ADR-084). */
const actionsThrowing = (error: Error) => {
  const handler = () => Promise.reject(error);
  return [
    defineAction({ action: "setting.manage", input: z.object({}), handler }),
    definePublicAction({ input: z.object({}), handler }),
  ];
};

describe("an action stopped by another change of the same page", () => {
  it.each([
    ["P2034", Object.assign(new Error("Transaction failed"), { code: "P2034" })],
    [
      "40P01, in a raw query",
      Object.assign(new Error("Raw query failed"), {
        code: "P2010",
        meta: { driverAdapterError: { cause: { originalCode: "40P01" } } },
      }),
    ],
  ])("%s: says to start again, never the raw error", async (_, error) => {
    for (const action of actionsThrowing(error)) {
      expect(await action({})).toEqual({
        ok: false,
        code: "WRITE_CONFLICT",
        error: "Quelqu'un modifiait la même fiche. Recommence.",
      });
    }
  });

  it("P2028, no transaction in time: an import may be running", async () => {
    const error = Object.assign(new Error("Transaction API error"), { code: "P2028" });
    for (const action of actionsThrowing(error)) {
      expect(await action({})).toEqual({
        ok: false,
        code: "IMPORT_BUSY",
        error: "Un import est peut-être en cours. Réessaie dans un instant.",
      });
    }
  });

  it("any other error is thrown, without its message", async () => {
    const error = new Error("Deadlock of 40P01 people");
    for (const action of actionsThrowing(error))
      await expect(action({})).rejects.toThrow(/^Erreur non prévue, action .* : Error$/);
  });
});
