import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { codeOfMessage, rewriteAcceptedWarnings } from "../acceptedWarningsCleanup";

const db = getTestDb();
const actor = { userId: null, label: "CLI" };
const field = "acceptedWarnings";
/** The texts of the old version (fictional people). */
const OLD = [
  "La date de réussite (12/01/2027) est dans le futur.",
  "La session est complète : 11 inscrits pour 10 places.",
  "Anne Exemple n'est pas présent(e) (statut : parti).",
  "Benoît Test n'a pas de PSC valide à cette date (prérequis de PSE).",
  "Zoé D'Essai a déjà une ligne PSE le 12/01/2027.",
];
const UNKNOWN = "Une phrase inconnue sur Yanis Fictif.";
const CODES = [
  "FUTURE_DATE",
  "SESSION_FULL",
  "NOT_PRESENT",
  "MISSING_PREREQUISITE",
  "DUPLICATE_SESSION",
];

const entry = (data: Partial<Prisma.AuditLogUncheckedCreateInput>) =>
  db.auditLog.create({
    data: { action: "CREATE", entity: "TrainingRecord", field, actorLabel: "Test", ...data },
  });
const all = () => db.auditLog.findMany({ orderBy: { id: "asc" } });

beforeEach(async () => {
  await resetDatabase(db);
});

describe("old accepted warnings, from texts to codes", () => {
  it("knows every sentence of the old version", () => {
    expect(OLD.map(codeOfMessage)).toEqual(CODES);
    expect(codeOfMessage(UNKNOWN)).toBe("UNKNOWN");
  });

  it("only counts by default", async () => {
    await entry({ newValue: OLD });
    await entry({ newValue: [OLD[2] ?? "", UNKNOWN] });
    const before = await all();
    expect(await rewriteAcceptedWarnings(db, actor)).toEqual({
      entries: 2,
      codes: { ...Object.fromEntries(CODES.map((c) => [c, 1])), NOT_PRESENT: 2, UNKNOWN: 1 },
      written: false,
    });
    expect(await all()).toEqual(before);
  });

  it("rewrites them into codes, touches nothing else, and leaves one entry", async () => {
    const old = await entry({ newValue: OLD });
    const short = await entry({ newValue: [OLD[2] ?? ""] });
    const others = [
      // One entry per line, with its id.
      await entry({ entityId: "line1", newValue: { personId: "p1", codes: ["NOT_PRESENT"] } }),
      // The entry of an appointment, with its id.
      await entry({ entity: "Appointment", entityId: "a1", newValue: [OLD[2] ?? ""] }),
      await entry({ field: "result", newValue: "PASSED" }),
      await entry({}),
    ];
    const result = await rewriteAcceptedWarnings(db, actor, { write: true });
    expect(result).toMatchObject({ entries: 2, written: true });

    const rows = new Map((await all()).map((r) => [r.id, r]));
    expect(rows.get(old.id)).toEqual({ ...old, newValue: { codes: CODES } });
    expect(rows.get(short.id)).toEqual({ ...short, newValue: { codes: ["NOT_PRESENT"] } });
    for (const other of others) expect(rows.get(other.id)).toEqual(other);

    const known = new Set([old.id, short.id, ...others.map((o) => o.id)]);
    const traces = [...rows.values()].filter((r) => !known.has(r.id));
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({
      action: "UPDATE",
      entity: "AuditLog",
      entityId: null,
      field,
      actorLabel: "CLI",
      newValue: { count: 2 },
    });
  });

  it.each([
    ["an unknown sentence", [OLD[0] ?? "", UNKNOWN]],
    ["a value that is not a list of sentences", { note: "Yanis Fictif" }],
  ])("with %s, refuses to write and changes nothing", async (_what, newValue) => {
    await entry({ newValue: OLD });
    await entry({ newValue });
    const before = await all();
    await expect(rewriteAcceptedWarnings(db, actor, { write: true })).rejects.toThrow(
      "Rien n'est écrit : 1 texte n'est pas reconnu.",
    );
    expect(await all()).toEqual(before);
  });

  it("a second run finds nothing and leaves no trace", async () => {
    await entry({ newValue: OLD });
    await rewriteAcceptedWarnings(db, actor, { write: true });
    const before = await all();
    expect(await rewriteAcceptedWarnings(db, actor, { write: true })).toEqual({
      entries: 0,
      codes: {},
      written: false,
    });
    expect(await all()).toEqual(before);
  });

  it("two runs at the same moment rewrite once", async () => {
    await entry({ newValue: OLD });
    const runs = await Promise.all([
      rewriteAcceptedWarnings(db, actor, { write: true }),
      rewriteAcceptedWarnings(db, actor, { write: true }),
    ]);
    expect(runs.map((r) => r.entries).sort()).toEqual([0, 1]);
    expect(await db.auditLog.count({ where: { entity: "AuditLog" } })).toBe(1);
  });

  it("the log is closed again afterwards", async () => {
    const old = await entry({ newValue: OLD });
    await rewriteAcceptedWarnings(db, actor, { write: true });
    await expect(
      db.auditLog.update({ where: { id: old.id }, data: { newValue: "x" } }),
    ).rejects.toThrow();
  });
});
