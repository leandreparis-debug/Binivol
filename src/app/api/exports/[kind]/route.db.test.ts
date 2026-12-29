import { beforeAll, expect, it, vi } from "vitest";
import type { Actor } from "@/server/policy/types";
import { makePerson, makeUser, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";
import { GET } from "./route";

const state = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock(import("@/server/auth/actor"), async (load) => ({
  ...(await load()),
  getActor: () => Promise.resolve(state.actor),
}));
vi.mock(import("@/server/db"), async (load) => ({ ...(await load()), getDb: () => getTestDb() }));

/** The rows of the directory export, without the header. */
async function exported(query: string): Promise<string[]> {
  const response = await GET(new Request(`http://localhost/api/exports/annuaire${query}`), {
    params: Promise.resolve({ kind: "annuaire" }),
  });
  expect(response.status).toBe(200);
  return (await response.text()).trim().split("\r\n").slice(1);
}

let ref: string;

beforeAll(async () => {
  const db = getTestDb();
  const user = await makeUser(db);
  state.actor = { userId: user.id, name: user.name, email: user.email, profiles: new Set() };
  const people = [];
  for (let i = 0; i < 2; i += 1) {
    people.push(await makePerson(db, { status: "ACTIVE", nivol: testNivol() }));
  }
  ref = people[0]?.ref ?? "";
});

it("exports the chosen people only; an unknown reference exports no row", async () => {
  expect(await exported("")).toHaveLength(2);
  const chosen = await exported(`?personnes=${ref}`);
  expect(chosen).toHaveLength(1);
  expect(chosen[0]).toContain(ref);
  expect(await exported("?personnes=P-99999")).toEqual([]);
});
