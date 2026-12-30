// @vitest-environment node
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Profile } from "@/generated/prisma/enums";
import { FORBIDDEN_MESSAGE, UNAUTHENTICATED_MESSAGE } from "@/server/actions/defineAction";
import { ALL_PROFILES, MATRIX } from "@/server/policy/matrix";
import type { Actor, PolicyAction, PolicyResource } from "@/server/policy/types";
import { isServerActionFile, isTestFile, sourceFiles } from "./sourceFiles";

/*
 * Who may call each server action, checked on every action of the code: the list is read from the
 * files, so a new action cannot be forgotten. Session check and policy are the real ones. The
 * input, the facts and the handler are replaced: nothing is read nor written.
 */

interface Spec {
  action: PolicyAction;
  resource?: unknown;
}
type Action = ((raw: unknown) => Promise<unknown>) & { spec?: Spec };

const m = vi.hoisted((): { actor: unknown; facts: unknown; handled: number; read: number } => ({
  actor: null,
  facts: undefined,
  handled: 0,
  read: 0,
}));
vi.mock("@/server/auth/actor", () => ({
  getActor: () => Promise.resolve(m.actor),
  requireActor: () => Promise.resolve(m.actor),
}));
// Only the sign-in actions, which are public, use it.
vi.mock("@/server/auth/config", () => ({ signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("@/server/actions/defineAction", async (original) => {
  const real = await original<{ defineAction: (d: unknown) => Action }>();
  return {
    ...real,
    defineAction: (definition: Spec) =>
      Object.assign(
        real.defineAction({
          ...definition,
          input: z.any(),
          resource:
            definition.resource &&
            (() => {
              m.read += 1;
              return Promise.resolve(m.facts);
            }),
          handler: () => {
            m.handled += 1;
            return Promise.resolve("done");
          },
        }),
        { spec: { action: definition.action, resource: definition.resource } },
      ),
  };
});

const actions: { name: string; run: Action; spec: Spec }[] = [];
/** Counted in the text of the files: an action that is not loaded would be missed below. */
let written = 0;

beforeAll(async () => {
  for (const { file, content } of sourceFiles()) {
    if (isTestFile(file) || !isServerActionFile(content)) continue;
    written += [...content.matchAll(/^export const \w+ = defineAction\(/gm)].length;
    const exported = (await import(/* @vite-ignore */ path.resolve(file))) as Record<
      string,
      Action
    >;
    for (const [name, run] of Object.entries(exported))
      if (run.spec) actions.push({ name: `${file}#${name}`, run, spec: run.spec });
  }
}, 120_000);

beforeEach(() => {
  m.actor = null;
  m.handled = 0;
  m.read = 0;
});

const actor = (...profiles: Profile[]): Actor => ({
  userId: "me",
  name: "Responsable fictif",
  email: "moi@exemple.test",
  profiles: new Set(profiles),
});
/** Without any function, then each function alone. */
const ACTORS = [actor(), ...ALL_PROFILES.map((p) => actor(p))];

const factsWithTodo = (ownerId: string): PolicyResource => ({
  person: {
    personId: "p",
    status: "ACTIVE",
    perimeters: new Set(),
    inDiamantScope: false,
    archived: false,
  },
  function: { code: "CHEF_PAPS", managedBy: ["ACTION"] },
  todo: { todoId: "t", ownerId, assigneeIds: [ownerId], hasProject: false },
  project: { projectId: "pr", memberIds: [], ownerIds: [] },
});

/** The actions whose answer, or handling, is not the expected one. */
async function offenders(expected: unknown, handled: number, among = actions) {
  const out: string[] = [];
  for (const { name, run } of among) {
    m.handled = 0;
    const answer = await run({}).catch((error: unknown) => error);
    if (JSON.stringify(answer) !== JSON.stringify(expected) || m.handled !== handled)
      out.push(`${name}: ${JSON.stringify(answer)}`);
  }
  return out;
}

const DONE = { ok: true, data: "done" };

describe("every server action of the code", () => {
  it("is in the list", () => {
    expect(written).toBeGreaterThan(80);
    expect(actions).toHaveLength(written);
  });

  it("refuses without an active account, before reading anything", async () => {
    const refused = { ok: false, error: UNAUTHENTICATED_MESSAGE, code: "UNAUTHENTICATED" };
    expect(await offenders(refused, 0)).toEqual([]);
    expect(m.read).toBe(0);
  });

  it("is accepted for each function alone, and without any", async () => {
    m.facts = factsWithTodo("me");
    for (const who of ACTORS) {
      m.actor = who;
      expect(await offenders(DONE, 1), [...who.profiles].join() || "sans fonction").toEqual([]);
    }
  });

  it("about one task: refused to everybody but its author when it is private", async () => {
    const aboutOne = actions.filter(
      ({ spec }) =>
        spec.resource && MATRIX[spec.action].grants.some((grant) => grant.when === "todoShared"),
    );
    expect(aboutOne.length).toBeGreaterThan(5);
    m.facts = factsWithTodo("somebody-else");
    const refused = { ok: false, error: FORBIDDEN_MESSAGE, code: "FORBIDDEN" };
    for (const who of ACTORS) {
      m.actor = who;
      expect(await offenders(refused, 0, aboutOne)).toEqual([]);
    }
  });
});
