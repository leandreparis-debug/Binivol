import { beforeEach, describe, expect, it } from "vitest";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import {
  countRows,
  RealDataPresentError,
  RGPD_NOTICE_DRAFT,
  SEED_VOLUMES,
  seedBase,
  seedDemo,
} from "./index";

const db = getTestDb();
const today = new Date("2026-11-04T00:00:00.000Z");

beforeEach(async () => {
  await resetDatabase(db);
});

describe("seed:base", () => {
  it("loads the reference list, settings and reminder rules only — no person, no account", async () => {
    await seedBase(db);
    await seedBase(db);
    const counts = await countRows(db);
    expect(counts).toMatchObject({
      reference_items: 28,
      settings: 27,
      reminder_rules: 8,
      persons: 0,
      users: 0,
    });
    expect(counts.audit_logs).toBe(0);
  });
});

describe("seed:base and edited settings", () => {
  it("never overwrites a setting edited by TOPAZE", async () => {
    await seedBase(db);
    await db.setting.update({ where: { key: "UL_NAME" }, data: { value: "UL modifiée (fictif)" } });
    await seedBase(db);
    expect((await db.setting.findUniqueOrThrow({ where: { key: "UL_NAME" } })).value).toBe(
      "UL modifiée (fictif)",
    );
  });

  it("never overwrites the GDPR notice already in the database, even an older default", async () => {
    await seedBase(db);
    const value = "Ancienne notice enregistrée (fictif), selon leur rôle.";
    await db.setting.update({ where: { key: "RGPD_NOTICE" }, data: { value } });
    await seedBase(db);
    expect((await db.setting.findUniqueOrThrow({ where: { key: "RGPD_NOTICE" } })).value).toBe(
      value,
    );
  });

  it("the default GDPR notice says that every responsible has access (ADR-074)", () => {
    expect(RGPD_NOTICE_DRAFT).not.toMatch(/selon leur rôle|qui en ont besoin/);
    expect(RGPD_NOTICE_DRAFT).toContain("Tous les responsables de l'unité locale");
  });
});

describe("seed:base and the FCFPSE, on a reference list already used", () => {
  /** As before the lot: no FCFPSE, and items edited by a responsible. */
  async function usedList() {
    await seedBase(db);
    await db.referenceItem.deleteMany({ where: { code: "FCFPSE" } });
    await db.referenceItem.update({
      where: { code: "FCPSE" },
      data: { label: "Libellé modifié", validityMonths: 24, active: false, sortOrder: 99 },
    });
    return db.referenceItem.findMany({ orderBy: { id: "asc" } });
  }

  it("adds it, and rewrites nothing else", async () => {
    const before = await usedList();
    expect(await seedBase(db)).toEqual([]);
    const after = await db.referenceItem.findMany({ orderBy: { id: "asc" } });
    expect(after.filter((i) => i.code !== "FCFPSE")).toEqual(before);
    expect(after.find((i) => i.code === "FCFPSE")).toMatchObject({
      validityMonths: 12,
      expiresEndOfYear: true,
      active: true,
    });
  });

  it("keeps one created by hand, and says that its validity is another one", async () => {
    await usedList();
    const mine = await db.referenceItem.create({
      data: {
        code: "FCFPSE",
        label: "Créée à la main",
        category: "FORMATION_IS",
        kind: "TRAINING",
        expiresEndOfYear: true,
      },
    });
    expect(await seedBase(db)).toEqual([
      "FCFPSE existe déjà dans le référentiel avec d'autres réglages : rien n'est changé. Attendu : formation, 12 mois, puis jusqu'au 31/12.",
    ]);
    expect(await db.referenceItem.findUnique({ where: { code: "FCFPSE" } })).toEqual(mine);
    await db.referenceItem.update({ where: { id: mine.id }, data: { validityMonths: 12 } });
    expect(await seedBase(db)).toEqual([]);
  });
});

describe("seed:demo", () => {
  it("refuses a database holding a person that is not seed data, and writes nothing", async () => {
    await seedBase(db);
    await db.person.create({
      data: { firstName: "Vraie", lastName: "Personne", notes: "Importée" },
    });
    await expect(seedDemo(db, { today })).rejects.toBeInstanceOf(RealDataPresentError);
    await expect(seedDemo(db, { today })).rejects.toThrow(
      /1 personne\(s\) sans la note « Donnée fictive \(seed\) »/,
    );
    expect(await db.user.count()).toBe(0);
    expect(await db.person.count()).toBe(1);
  });

  it("treats a person without notes as real data", async () => {
    await db.person.create({ data: { firstName: "Sans", lastName: "Note" } });
    await expect(seedDemo(db, { today })).rejects.toBeInstanceOf(RealDataPresentError);
  });

  it("on a hosted demo, keeps and lists the people created outside the seed", async () => {
    await seedBase(db);
    const typed = await db.person.create({
      data: { firstName: "Saisie", lastName: "Testeur", notes: "Créée dans la démo" },
    });
    const { foreignPeople } = await seedDemo(db, { today, hostedDemo: true });
    expect(foreignPeople.map((p) => p.ref)).toEqual([typed.ref]);
    expect(await db.person.count()).toBe(SEED_VOLUMES.persons + 1);
    const after = await db.person.findUniqueOrThrow({ where: { id: typed.id } });
    expect(after).toEqual(typed);
    // Still strict everywhere else.
    await expect(seedDemo(db, { today })).rejects.toBeInstanceOf(RealDataPresentError);
    // Idempotent on the demo too.
    const first = await countRows(db);
    await seedDemo(db, { today, hostedDemo: true });
    expect(await countRows(db)).toEqual(first);
  });

  it("runs on top of the base seed and stays idempotent", async () => {
    await seedBase(db);
    await seedDemo(db, { today });
    const first = await countRows(db);
    await seedDemo(db, { today });
    expect(await countRows(db)).toEqual(first);
    expect(first.persons).toBe(SEED_VOLUMES.persons);
  });
});
