import { format } from "node:util";
import { notFound, redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { register } from "@/instrumentation";
import { defineAction, definePublicAction } from "../actions/defineAction";
import { buildAuthConfig } from "../auth/config";
import { DomainError } from "../errors";
import { defineRoute } from "../route";

vi.mock("@/server/auth/actor", () => ({
  getActor: vi.fn(() => Promise.resolve({ userId: "u1" })),
}));
vi.mock("@/server/policy/can", async (original) => ({
  ...(await original<object>()),
  authorize: () => undefined,
}));
vi.mock("next-auth", () => ({ default: () => ({}) }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));

/** No unexpected error puts a value in the server's log (ADR-084), whatever the setting. */
const SECRETS = ["12 allée des Essais", "1990-05-04", "Lina"];
const quoting = () =>
  Object.assign(
    new Error(`refus pour ${SECRETS.join(", ")}\n    at 12 allée des Essais`, {
      cause: new Error(SECRETS.join(" ")),
    }),
    { name: "PrismaClientKnownRequestError", code: "P2010", meta: { row: SECRETS } },
  );

/** Everything written on any console level, as Node would print it. */
let printed = "";
const LEVELS = ["error", "warn", "log", "info", "debug"];
const original = { ...console };
const levels = console as unknown as Record<string, (...args: unknown[]) => void>;
beforeEach(() => {
  printed = "";
  vi.stubEnv("NODE_ENV", "production");
  for (const level of LEVELS)
    levels[level] = (...args: unknown[]) => {
      printed += `${format(...args)}\n`;
    };
});
afterEach(() => {
  Object.assign(console, original);
  vi.unstubAllEnvs();
  for (const secret of SECRETS) expect(printed).not.toContain(secret);
});

const caught = async (run: () => unknown) => {
  try {
    await run();
  } catch (error) {
    return error as Error & { digest?: string };
  }
  throw new Error("nothing was thrown");
};

/** What Next prints is the whole error, with its cause and its own fields. */
function expectKindOnly(error: Error, place: string) {
  const whole = format(error);
  for (const secret of SECRETS) expect(whole).not.toContain(secret);
  expect(error.message).toBe(`Erreur non prévue, ${place} : PrismaClientKnownRequestError P2010`);
  expect(error.cause).toBeUndefined();
  // Where it happened is still there.
  expect(error.stack).toContain("unexpectedErrors.test.ts");
}

describe("an action", () => {
  const actions = (handler: () => Promise<unknown>) => [
    defineAction({ action: "setting.manage", input: z.object({}), handler }),
    definePublicAction({ input: z.object({}), handler }),
  ];

  it("throws the kind and the place only", async () => {
    const [signedIn, open] = actions(() => Promise.reject(quoting()));
    expectKindOnly(await caught(() => signedIn?.({})), "action setting.manage");
    expectKindOnly(await caught(() => open?.({})), "action publique");
  });

  it("also when the session cannot be read", async () => {
    const { getActor } = await import("@/server/auth/actor");
    vi.mocked(getActor).mockRejectedValueOnce(quoting());
    const [signedIn] = actions(() => Promise.resolve(null));
    expectKindOnly(await caught(() => signedIn?.({})), "action setting.manage");
  });

  it("Next's own errors pass untouched, a business error is still an answer", async () => {
    for (const stop of [() => redirect("/ailleurs"), () => notFound()]) {
      const thrown = await caught(stop);
      for (const action of actions(() => Promise.reject(thrown)))
        expect(await caught(() => action({}))).toBe(thrown);
    }
    for (const action of actions(() => Promise.reject(new DomainError("NOT_FOUND", "Absente."))))
      expect(await action({})).toEqual({ ok: false, code: "NOT_FOUND", error: "Absente." });
  });
});

describe("a route", () => {
  const request = new NextRequest("http://localhost/api/essai");

  it("throws the kind and the place only", async () => {
    const route = defineRoute("api/essai", () => Promise.reject(quoting()));
    expectKindOnly(await caught(() => route(request)), "route api/essai");
  });

  it("Next's own errors pass untouched, an answer too", async () => {
    const thrown = await caught(() => redirect("/ailleurs"));
    const route = defineRoute("api/essai", () => Promise.reject(thrown));
    expect(await caught(() => route(request))).toBe(thrown);
    const answer = new Response("bon");
    expect(await defineRoute("x", () => Promise.resolve(answer))(request)).toBe(answer);
  });
});

describe("a page, or anything else that Next prints itself", () => {
  beforeEach(async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("DATABASE_URL", "postgresql://x:y@localhost:5433/fictive");
    vi.stubEnv("AUTH_SECRET", "secret-fictif-de-trente-deux-caracteres-au-moins");
    await register();
    printed = "";
  });

  it("kind, frames and the reference shown on screen, never the rest", () => {
    const error = Object.assign(quoting(), { digest: "3216549870" });
    for (const level of LEVELS) {
      printed = "";
      levels[level]?.(" ⨯", error);
      expect(printed).toContain("PrismaClientKnownRequestError P2010");
      expect(printed).toContain("Référence 3216549870");
      expect(printed).toContain("unexpectedErrors.test.ts");
      for (const secret of SECRETS) expect(printed).not.toContain(secret);
    }
  });

  it("an error already cut by a route keeps its place and kind", async () => {
    const route = defineRoute("api/essai", () => Promise.reject(quoting()));
    console.error(" ⨯", await caught(() => route(new NextRequest("http://localhost/"))));
    expect(printed).toContain("route api/essai : PrismaClientKnownRequestError P2010");
  });

  it("an error inside another value is cut too; plain text is left as it is", () => {
    console.error("lecture", { error: quoting() }, [quoting()]);
    console.error("[binivol] Import en échec : %s", "P2010");
    expect(printed).toContain("Import en échec : P2010");
  });

  it("something that cannot be read does not break the log, nor quote", () => {
    const broken = {
      get street() {
        throw quoting();
      },
    };
    expect(() => {
      console.error("avant", broken, "après");
    }).not.toThrow();
    expect(printed).toBe("avant [binivol] valeur illisible après\n");
  });

  it("twice installed, printed once", async () => {
    await register();
    printed = "";
    console.error(quoting());
    expect(printed.match(/P2010/g)).toHaveLength(1);
  });
});

describe("Auth.js", () => {
  it("says the kind of its error and of the cause", () => {
    const error = Object.assign(new Error(SECRETS.join(" ")), {
      name: "AdapterError",
      cause: { err: quoting() },
    });
    buildAuthConfig().logger?.error?.(error);
    expect(printed).toContain("AdapterError (PrismaClientKnownRequestError P2010)");
  });
});

describe("in development", () => {
  it("the whole error is thrown", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const error = quoting();
    const route = defineRoute("api/essai", () => Promise.reject(error));
    expect(await caught(() => route(new NextRequest("http://localhost/")))).toBe(error);
  });
});
