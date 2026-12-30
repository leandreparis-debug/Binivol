import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { withAudit } from "@/server/audit";
import { eraseIfReady, markAbandoned, markForErasure } from "@/server/sensitive";
import { runImport } from "@/server/import/service";
import { makePerson } from "@/test/db/factories";
import { getTestDb, resetDatabase } from "@/test/db/testDatabase";
import { seedBase } from "../../../../prisma/seed/index";

/**
 * The import once the address and birth may be erased (ADR-084): an erased
 * value never comes back from the workbook. Fictional data only.
 */
const db = getTestDb();
const FIXTURE = readFileSync("tests/fixtures/classeur-v03-fictif.xlsx");
const NOW = new Date("2026-11-04T10:00:00.000Z");
const LATER = new Date("2026-11-05T10:00:00.000Z");
const ACTOR = { userId: null, label: "Test" };
/** Second row of « Benevoles »: an adult of the fictional workbook. */
const NIVOL = "00099000001B";
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const MINOR_CELL = "04/05/2010";
const MINOR = day("2010-05-04");

type Cells = Record<string, ExcelJS.CellValue>;

/** The fictional workbook with some cells of the volunteer (or of the first prospect) replaced. */
async function workbook(
  cells: Cells,
  sheet: "Benevoles" | "Prospects" = "Benevoles",
  line = 2,
  base = FIXTURE,
) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(base as unknown as ArrayBuffer);
  const ws = wb.getWorksheet(sheet);
  if (!ws) throw new Error(sheet);
  ws.getRow(1).eachCell((header, i) => {
    const column = header.text.replace(/\s+/g, " ").trim();
    if (column in cells) ws.getRow(line).getCell(i).value = cells[column] ?? null;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function importBook(buffer: Buffer, now = LATER) {
  const input = { actor: { userId: null, label: "CLI" }, fileName: "classeur.xlsx", buffer, now };
  // The latest simulation must be this one, even at the same instant.
  await db.importRun.updateMany({ data: { startedAt: new Date("2026-01-01T00:00:00.000Z") } });
  const simulated = await runImport(db, { ...input, dryRun: true });
  const real = await runImport(db, { ...input, dryRun: false });
  expect(real.error).toBeNull();
  // The simulation announces exactly what the import does.
  expect(simulated.report?.counts).toEqual(real.report?.counts);
  expect(simulated.report?.issues).toEqual(real.report?.issues);
  if (!real.report) throw new Error("report");
  return real.report;
}

async function setting(value: Prisma.InputJsonValue | null) {
  await db.setting.deleteMany({ where: { key: "SENSITIVE_ERASURE" } });
  if (value !== null) await db.setting.create({ data: { key: "SENSITIVE_ERASURE", value } });
}

const volunteer = () => db.person.findUniqueOrThrow({ where: { nivol: NIVOL } });
const page = async () =>
  db.personSensitive.findUniqueOrThrow({ where: { personId: (await volunteer()).id } });

/** A value typed in Binivole, with its audit entry. */
async function type(personId: string, data: Prisma.PersonSensitiveUncheckedUpdateInput) {
  await withAudit(db, ACTOR, async (tx, audit) => {
    const before = await tx.personSensitive.findUniqueOrThrow({ where: { personId } });
    const after = await tx.personSensitive.update({ where: { personId }, data });
    audit.updated("PersonSensitive", before.id, before, after);
  });
}

/** Marks and erases, as an added NIVOL does. */
async function erase(personId: string, now = NOW) {
  return withAudit(db, ACTOR, async (tx, audit) => {
    await markForErasure(tx, audit, personId, now);
    return eraseIfReady(tx, audit, personId, null, now);
  });
}

beforeEach(async () => {
  await resetDatabase(db);
  await seedBase(db);
  await importBook(FIXTURE, NOW);
});

describe("import, setting ON", () => {
  beforeEach(async () => {
    await setting("ON");
  });

  it("an erased birth is not written back, the line is unchanged", async () => {
    expect((await page()).birthDate).not.toBeNull();
    expect(await erase((await volunteer()).id)).toMatchObject({ status: "DONE", birth: true });
    const before = await page();
    const report = await importBook(FIXTURE);
    expect(report.counts.Benevoles).toMatchObject({ created: 0, updated: 0, conflicts: 0 });
    expect(await page()).toEqual(before);
  });

  it("the key is absent: a birth not erased yet is neither emptied nor replaced", async () => {
    const before = await page();
    for (const cell of [null, "12/03/1977"]) {
      const report = await importBook(await workbook({ "Date de naissance": cell }));
      expect(report.counts.Benevoles).toMatchObject({ updated: 0, conflicts: 0 });
      expect(await page()).toEqual(before);
    }
  });

  describe("no birth known, something held: the workbook may bring it, to decide the erasure", () => {
    const unknown = async (data: Prisma.PersonSensitiveUncheckedUpdateInput = {}) => {
      const { id } = await volunteer();
      await db.personSensitive.update({
        where: { personId: id },
        data: { birthDate: null, street: "12 allée des Essais", ...data },
      });
      return id;
    };
    const birthIn = async (cell: string) => {
      const report = await importBook(await workbook({ "Date de naissance": cell }));
      return { report, birth: (await page()).birthDate };
    };

    it("an adult's enters, nobody is marked, and the erasure then takes it", async () => {
      const id = await unknown({ parentalAuthorization: true });
      const { report, birth } = await birthIn("12/03/1977");
      expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
      expect(birth).toEqual(day("1977-03-12"));
      expect((await page()).erasureDueAt).toBeNull();
      expect(await erase(id)).toMatchObject({ address: true, birth: true });
      expect((await birthIn("12/03/1977")).birth).toBeNull();
    });

    it("not when a dossier holds one, when nothing is held, nor a doubtful date", async () => {
      const id = await unknown();
      expect((await birthIn("04/05/0201")).birth).toBeNull();
      await db.personSensitive.update({ where: { personId: id }, data: { street: null } });
      expect((await birthIn("12/03/1977")).birth).toBeNull();
      await unknown();
      await db.dossierSubmission.create({
        data: { personId: id, status: "VOID", data: { identity: { birthDate: "1990-05-04" } } },
      });
      expect((await birthIn("12/03/1977")).birth).toBeNull();
    });

    it("a parent signed or authorised, the workbook says an adult: a warning, without the value", async () => {
      const warnings = async (cells: Cells) => {
        // `importBook` checks that the simulation says the same.
        const report = await importBook(await workbook(cells));
        const said = report.issues.filter((i) => i.message.includes("personne majeure"));
        expect(JSON.stringify(said)).not.toMatch(/1977|2010/);
        return said;
      };
      const adult = { "Date de naissance": "12/03/1977" };
      const warning = {
        sheet: "Benevoles",
        row: 2,
        key: NIVOL,
        level: "warning",
        message:
          "Naissance inconnue jusqu'ici, un parent a signé ou donné son autorisation, et le classeur donne une personne majeure : à vérifier.",
      };
      const none = { parentalAuthorization: null, parentalAuthorizationDate: null };
      await unknown({ ...none, parentalAuthorization: true });
      expect(await warnings(adult)).toEqual([warning]);
      expect(await warnings(adult)).toEqual([]);
      // The authorisation comes with the same line.
      await unknown(none);
      expect(await warnings({ ...adult, "Autorisation parentale": "Oui" })).toEqual([warning]);
      // A minor's, or no trace of a parent.
      await unknown({ ...none, parentalAuthorization: true });
      expect(await warnings({ "Date de naissance": MINOR_CELL })).toEqual([]);
      await unknown(none);
      expect(await warnings({ ...adult, "Autorisation parentale": null })).toEqual([]);
    });

    it("not a birth erased with an abandoned return", async () => {
      const id = await unknown({ parentalAuthorization: null, parentalAuthorizationDate: null });
      const [from, to] = [day("2026-05-01"), day("2026-06-01")];
      await db.candidacy.deleteMany({ where: { personId: id } });
      await db.candidacy.create({
        data: {
          personId: id,
          stage: "DONE",
          createdAt: day("2026-01-01"),
          closedAt: day("2026-02-01"),
        },
      });
      await db.candidacy.create({
        data: {
          personId: id,
          stage: "ABANDONED",
          abandonReason: "OTHER",
          createdAt: from,
          closedAt: to,
        },
      });
      await db.dossierSubmission.create({
        data: {
          personId: id,
          status: "VOID",
          createdAt: day("2026-05-02"),
          data: { identity: { birthDate: "1977-03-12" } },
        },
      });
      await withAudit(db, ACTOR, async (tx, audit) => {
        await markAbandoned(tx, audit, { personId: id, createdAt: from }, to);
        expect(await eraseIfReady(tx, audit, id, null, LATER)).toMatchObject({ birth: true });
      });
      expect(await db.auditLog.count({ where: { field: "erasedAbandoned" } })).toBe(1);
      expect((await birthIn("12/03/1977")).birth).toBeNull();
    });
  });

  it("the rest of the line is still imported beside an erased birth, without a conflict", async () => {
    await erase((await volunteer()).id);
    const report = await importBook(await workbook({ "Date vérif. B3": "03/04/2026" }));
    expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
    expect(await page()).toMatchObject({ birthDate: null, b3CheckedAt: day("2026-04-03") });
  });

  it("a mark, or a birth copied from a dossier by the erasure, is not a conflict either", async () => {
    const { id } = await volunteer();
    await db.personSensitive.update({
      where: { personId: id },
      data: { birthDate: null, street: "12 allée des Essais" },
    });
    await db.dossierSubmission.create({
      data: { personId: id, status: "VOID", data: { identity: { birthDate: "2010-05-04" } } },
    });
    expect(await erase(id)).toMatchObject({ status: "DONE", address: true, birth: false });
    expect(await page()).toMatchObject({ birthDate: MINOR, street: null });
    const report = await importBook(
      await workbook({ "Date vérif. B3": "03/04/2026", "Date de naissance": null }),
    );
    expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
    expect(await page()).toMatchObject({ birthDate: MINOR, b3CheckedAt: day("2026-04-03") });
  });

  it("a page created by the mark alone is not a conflict", async () => {
    const { id } = await volunteer();
    await db.personSensitive.delete({ where: { personId: id } });
    await withAudit(db, ACTOR, (tx, audit) => markForErasure(tx, audit, id, NOW));
    const report = await importBook(await workbook({ "Date vérif. B3": "03/04/2026" }));
    expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
  });

  it("a value typed in Binivole is still a conflict", async () => {
    const { id } = await volunteer();
    await type(id, { b3CheckedAt: day("2026-02-01") });
    await erase(id);
    const report = await importBook(await workbook({ "Date vérif. B3": "03/04/2026" }));
    expect(report.counts.Benevoles).toMatchObject({ updated: 0, conflicts: 1 });
    expect(await page()).toMatchObject({ b3CheckedAt: day("2026-02-01") });
  });

  it("a minor's birth is accepted; somebody already there is not marked", async () => {
    const report = await importBook(await workbook({ "Date de naissance": MINOR_CELL }));
    expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
    expect(await page()).toMatchObject({ birthDate: MINOR, erasureDueAt: null });
    // The same file again: nothing more.
    const before = await page();
    const again = await importBook(await workbook({ "Date de naissance": MINOR_CELL }));
    expect(again.counts.Benevoles).toMatchObject({ updated: 0, conflicts: 0 });
    expect(await page()).toEqual(before);
  });

  it("a minor's birth beside a date of erasure: the page no longer says that it was erased", async () => {
    await erase((await volunteer()).id);
    await importBook(await workbook({ "Date de naissance": MINOR_CELL }));
    expect(await page()).toMatchObject({
      birthDate: MINOR,
      birthErasedAt: null,
      addressErasedAt: null,
      erasureDueAt: LATER,
    });
  });

  it("18 years old on the Paris day of the import: an adult, left out", async () => {
    const before = await page();
    const cells = { "Date de naissance": "05/11/2008" };
    await importBook(await workbook(cells), LATER);
    expect(await page()).toEqual(before);
    await importBook(await workbook(cells), NOW);
    expect(await page()).toMatchObject({ birthDate: day("2008-11-05"), erasureDueAt: null });
  });

  it("a minor already there whose birth moves by one day keeps her address: she belongs to the command", async () => {
    const { id } = await volunteer();
    await setting("OFF");
    await importBook(await workbook({ "Date de naissance": MINOR_CELL }), NOW);
    await db.personSensitive.update({
      where: { personId: id },
      data: { street: "12 allée des Essais" },
    });
    await setting("ON");
    await importBook(await workbook({ "Date de naissance": "05/05/2010" }));
    expect(await page()).toMatchObject({ birthDate: day("2010-05-05"), erasureDueAt: null });
    const outcome = await withAudit(db, ACTOR, (tx, audit) =>
      eraseIfReady(tx, audit, id, null, LATER),
    );
    expect(outcome).toEqual({ status: "UNMARKED" });
    expect(await page()).toMatchObject({ street: "12 allée des Essais" });
  });

  describe("a wrong birth on the page, the right one of an adult in the workbook", () => {
    const RIGHT = { "Date de naissance": "12/03/1980" };
    const WRONG = [
      ["year 0201", new Date("0201-05-04T00:00:00.000Z")],
      ["a day to come", day("2027-05-04")],
      ["2010, a minor", MINOR],
    ] as const;
    /** Imported with the mistake: nobody typed it in Binivole. */
    const mistaken = async (birthDate: Date, more: object = {}) =>
      db.personSensitive.update({
        where: { personId: (await volunteer()).id },
        data: { birthDate, ...more },
      });

    it.each(WRONG)("%s: corrected, and not marked when she was not", async (_, birthDate) => {
      await mistaken(birthDate);
      const report = await importBook(await workbook(RIGHT));
      expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
      expect(await page()).toMatchObject({ birthDate: day("1980-03-12"), erasureDueAt: null });
    });

    it.each(WRONG)("%s, marked: the mark stays, and the erasure goes on", async (_, birthDate) => {
      await mistaken(birthDate, { erasureDueAt: NOW, street: "12 allée des Essais" });
      await importBook(await workbook(RIGHT));
      expect(await page()).toMatchObject({ birthDate: day("1980-03-12"), erasureDueAt: NOW });
      const { id } = await volunteer();
      expect(
        await withAudit(db, ACTOR, (tx, audit) => eraseIfReady(tx, audit, id, null, LATER)),
      ).toMatchObject({ status: "DONE", address: true, birth: true });
      expect(await page()).toMatchObject({ birthDate: null, street: null, erasureDueAt: null });
    });

    it.each(WRONG)("%s, typed in Binivole: a conflict, nothing changes", async (_, birthDate) => {
      await type((await volunteer()).id, { birthDate });
      const before = await page();
      const report = await importBook(await workbook(RIGHT));
      expect(report.counts.Benevoles).toMatchObject({ updated: 0, conflicts: 1 });
      expect(await page()).toEqual(before);
    });

    const REPLACED =
      "Naissance d'une personne mineure remplacée par celle d'une personne majeure : à vérifier.";
    const replaced = (report: { issues: { message: string }[] }) =>
      report.issues.filter((i) => i.message === REPLACED);

    it("a minor's replaced by an adult's: a warning on the line, without any value", async () => {
      await mistaken(MINOR);
      // `importBook` checks that the simulation says the same.
      const report = await importBook(await workbook(RIGHT));
      expect(replaced(report)).toEqual([
        { sheet: "Benevoles", row: 2, key: NIVOL, level: "warning", message: REPLACED },
      ]);
      expect(JSON.stringify(report)).not.toMatch(/1980|2010/);
      // Once done, nothing more to say.
      expect(replaced(await importBook(await workbook(RIGHT)))).toEqual([]);
    });

    it("the same warning for a prospect", async () => {
      const { personId } = await db.candidacy.findUniqueOrThrow({
        where: { legacyRef: "P-00001" },
      });
      await db.personSensitive.update({ where: { personId }, data: { birthDate: MINOR } });
      const report = await importBook(await workbook(RIGHT, "Prospects"));
      expect(replaced(report)).toEqual([
        { sheet: "Prospects", row: 2, key: "P-00001", level: "warning", message: REPLACED },
      ]);
    });

    it("no such warning for a doubtful birth, a conflict, another minor's, or when OFF", async () => {
      await mistaken(new Date("0201-05-04T00:00:00.000Z"));
      expect(replaced(await importBook(await workbook(RIGHT)))).toEqual([]);
      await mistaken(MINOR);
      const moved = await workbook({ "Date de naissance": "05/05/2010" });
      expect(replaced(await importBook(moved))).toEqual([]);
      await setting("OFF");
      expect(replaced(await importBook(await workbook(RIGHT)))).toEqual([]);
      await setting("ON");
      await type((await volunteer()).id, { birthDate: MINOR });
      const report = await importBook(await workbook(RIGHT));
      expect(report.counts.Benevoles).toMatchObject({ conflicts: 1 });
      expect(replaced(report)).toEqual([]);
    });

    it("an empty, unreadable or doubtful cell corrects nothing", async () => {
      await mistaken(MINOR);
      const before = await page();
      for (const cell of [null, "né en 80", "12/03/0180"]) {
        const report = await importBook(await workbook({ "Date de naissance": cell }));
        expect(report.counts.Benevoles).toMatchObject({ updated: 0, conflicts: 0 });
        expect(await page()).toEqual(before);
      }
    });
  });

  it("a birth copied from a dossier without any address to erase is not a conflict", async () => {
    const { id } = await volunteer();
    await db.personSensitive.update({ where: { personId: id }, data: { birthDate: null } });
    await db.dossierSubmission.create({
      data: { personId: id, status: "VOID", data: { identity: { birthDate: "2010-05-04" } } },
    });
    expect(await erase(id)).toMatchObject({ status: "DONE", address: false, birth: false });
    expect(await page()).toMatchObject({ birthDate: MINOR });
    const logged = await db.auditLog.findMany({ where: { entity: "SensitiveErasure" } });
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain("2010");
    const report = await importBook(
      await workbook({ "Date vérif. B3": "03/04/2026", "Date de naissance": null }),
    );
    expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
  });

  it("a prospect: what the erasure wrote about itself is not a conflict", async () => {
    const { personId } = await db.candidacy.findUniqueOrThrow({ where: { legacyRef: "P-00001" } });
    await withAudit(db, ACTOR, (tx, audit) => markForErasure(tx, audit, personId, NOW));
    const report = await importBook(
      await workbook({ "Date de naissance": "12/03/1977" }, "Prospects"),
    );
    expect(report.counts.Prospects).toMatchObject({ updated: 1, conflicts: 0 });
  });

  it("a year before 1900 or a day to come is no birth: left out, and said without the value", async () => {
    const before = await page();
    for (const cell of ["04/05/0201", "04/05/2027"]) {
      const report = await importBook(await workbook({ "Date de naissance": cell }));
      expect(await page()).toEqual(before);
      expect(report.issues).toContainEqual(
        expect.objectContaining({
          sheet: "Benevoles",
          key: NIVOL,
          message: "Date de naissance : Date illisible, non reprise.",
        }),
      );
      expect(JSON.stringify(report)).not.toContain(cell);
    }
  });

  it("somebody new with a NIVOL: an adult's birth is left out, a minor's is kept and marked", async () => {
    for (const [cell, birthDate, erasureDueAt] of [
      ["12/03/1977", null, null],
      [MINOR_CELL, MINOR, NOW],
    ] as const) {
      await resetDatabase(db);
      await seedBase(db);
      await setting("ON");
      await importBook(await workbook({ "Date de naissance": cell }), NOW);
      expect(await page()).toMatchObject({ birthDate, erasureDueAt });
    }
  });

  it("an unreadable birth is no longer quoted, in either sheet", async () => {
    for (const [sheet, end] of [
      ["Benevoles", "non reprise"],
      // Without a NIVOL, the birth is emptied, as today.
      ["Prospects", "laissée vide"],
    ] as const) {
      const report = await importBook(await workbook({ "Date de naissance": "né en 77" }, sheet));
      expect(report.issues).toContainEqual(
        expect.objectContaining({
          sheet,
          message: `Date de naissance : Date illisible, ${end}.`,
        }),
      );
    }
    const stored = await db.importRun.findMany({ select: { report: true } });
    expect(JSON.stringify(stored)).not.toContain("né en 77");
  });

  it("a prospect without a NIVOL keeps her birth, as today", async () => {
    const report = await importBook(
      await workbook({ "Date de naissance": "12/03/1977" }, "Prospects"),
    );
    expect(report.counts.Prospects).toMatchObject({ updated: 1 });
    const { personId } = await db.candidacy.findUniqueOrThrow({ where: { legacyRef: "P-00001" } });
    expect(await db.personSensitive.findUniqueOrThrow({ where: { personId } })).toMatchObject({
      birthDate: day("1977-03-12"),
      erasureDueAt: null,
    });
  });
});

describe("import, already erased, whatever the setting", () => {
  it("OFF again: the erased birth does not come back, and is not quoted", async () => {
    await setting("ON");
    await erase((await volunteer()).id);
    await setting("OFF");
    const before = await page();
    await importBook(FIXTURE);
    expect(await page()).toEqual(before);
    const report = await importBook(await workbook({ "Date de naissance": "né en 77" }));
    expect(JSON.stringify(report)).not.toContain("né en 77");
    expect(await page()).toEqual(before);
  });

  it("OFF again: a minor's birth is accepted, without a mark", async () => {
    await setting("ON");
    await erase((await volunteer()).id);
    await setting("OFF");
    await importBook(await workbook({ "Date de naissance": MINOR_CELL }));
    expect(await page()).toMatchObject({
      birthDate: MINOR,
      birthErasedAt: null,
      erasureDueAt: null,
    });
  });

  it("an integration undone after the erasure: the prospect sheet does not bring the birth back", async () => {
    const { personId } = await db.candidacy.findUniqueOrThrow({ where: { legacyRef: "P-00001" } });
    await db.personSensitive.update({
      where: { personId },
      data: { birthDate: null, birthErasedAt: NOW, addressErasedAt: NOW },
    });
    for (const value of ["ON", "OFF"]) {
      await setting(value);
      const report = await importBook(FIXTURE);
      expect(report.counts.Prospects).toMatchObject({ updated: 0 });
      expect(await db.personSensitive.findUniqueOrThrow({ where: { personId } })).toMatchObject({
        birthDate: null,
        birthErasedAt: NOW,
      });
    }
  });
});

describe("import, setting OFF, absent or invalid, nothing erased: as before", () => {
  it.each([["OFF"], [null], ["on"]])("%s", async (value) => {
    await setting(value);
    const { id } = await volunteer();
    // Even a mark changes nothing.
    await db.personSensitive.update({ where: { personId: id }, data: { erasureDueAt: NOW } });
    const steps: [ExcelJS.CellValue, Date | null][] = [
      ["12/03/1977", day("1977-03-12")],
      [null, null],
      [MINOR_CELL, MINOR],
      ["04/05/0201", new Date("0201-05-04T00:00:00.000Z")],
    ];
    for (const [cell, birthDate] of steps) {
      const report = await importBook(await workbook({ "Date de naissance": cell }));
      expect(report.counts.Benevoles).toMatchObject({ updated: 1, conflicts: 0 });
      expect(await page()).toMatchObject({ birthDate, erasureDueAt: NOW });
    }
    const report = await importBook(await workbook({ "Date de naissance": "né en 77" }));
    expect(report.issues).toContainEqual(
      expect.objectContaining({
        message: "Date de naissance : Date illisible « né en 77 », laissée vide.",
      }),
    );
  });
});

describe("import and erasure at the same time", () => {
  it("an erasure committed after the workbook was compared wins: the birth does not come back", async () => {
    // A candidate at the comparison, who gets her NIVOL and is erased before her line is written.
    await setting("ON");
    const { personId } = await db.candidacy.findUniqueOrThrow({ where: { legacyRef: "P-00001" } });
    const buffer = await workbook({ "Date de naissance": "12/03/1977" }, "Prospects");
    const input = { actor: { userId: null, label: "CLI" }, fileName: "c.xlsx", buffer, now: LATER };
    await runImport(db, { ...input, dryRun: true });

    let release: () => void = () => undefined;
    let locked: () => void = () => undefined;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const mayCommit = new Promise<void>((resolve) => (release = resolve));
    const erasing = db.$transaction(
      async (tx) => {
        await tx.person.update({ where: { id: personId }, data: { nivol: "99900000099T" } });
        await tx.personSensitive.update({
          where: { personId },
          data: { birthDate: null, birthErasedAt: LATER },
        });
        locked();
        await mayCommit;
      },
      { timeout: 20_000 },
    );
    await isLocked;
    const importing = runImport(db, { ...input, dryRun: false });
    await expect
      .poll(
        async () =>
          (
            await db.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`
          )[0]?.n,
        { timeout: 15_000 },
      )
      .toBe(1);
    release();
    await erasing;
    expect((await importing).error).toBeNull();
    expect(await db.personSensitive.findUniqueOrThrow({ where: { personId } })).toMatchObject({
      birthDate: null,
      birthErasedAt: LATER,
    });
  });

  it("somebody holds an application of the workbook: the import waits before it takes any person", async () => {
    // The volunteer of P-00003: her page and her application both change in the workbook.
    const { id, personId } = await db.candidacy.findUniqueOrThrow({
      where: { legacyRef: "P-00003" },
    });
    const page = await workbook({ Notes: "Autre note fictive" }, "Benevoles", 16);
    const action = { "Prochaine action": "Autre action fictive" };
    const buffer = await workbook(action, "Prospects", 4, page);
    const input = { actor: { userId: null, label: "CLI" }, fileName: "c.xlsx", buffer, now: LATER };
    await runImport(db, { ...input, dryRun: true });

    let release: () => void = () => undefined;
    let locked: () => void = () => undefined;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const mayGo = new Promise<void>((resolve) => (release = resolve));
    const editing = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM candidacies WHERE id = ${id} FOR UPDATE`;
        locked();
        await mayGo;
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${personId} FOR UPDATE`;
        return "edited";
      },
      { timeout: 20_000 },
    );
    await isLocked;
    const importing = runImport(db, { ...input, dryRun: false });
    await expect
      .poll(
        async () =>
          (
            await db.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`
          )[0]?.n,
        { timeout: 15_000 },
      )
      .toBe(1);
    release();
    const [edited, imported] = await Promise.allSettled([editing, importing]);
    expect(edited).toMatchObject({ status: "fulfilled", value: "edited" });
    expect(imported).toMatchObject({
      status: "fulfilled",
      value: {
        error: null,
        report: { counts: { Benevoles: { updated: 1 }, Prospects: { updated: 1 } } },
      },
    });
    expect(await db.person.findUniqueOrThrow({ where: { id: personId } })).toMatchObject({
      notes: "Autre note fictive",
    });
  });

  it("a person without a page nor a line in the workbook is left alone", async () => {
    await setting("ON");
    const other = await makePerson(db);
    await importBook(FIXTURE);
    expect(await db.personSensitive.count({ where: { personId: other.id } })).toBe(0);
  });
});
