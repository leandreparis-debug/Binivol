import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { reenterSchema } from "@/lib/candidacyForms";
import { alertsFor } from "@/server/alerts/load";
import { withAudit } from "@/server/audit";
import { loadActor } from "@/server/auth/loadActor";
import { completeAttestation } from "@/server/dossier/signing";
import { applyDossier } from "@/server/dossier/store";
import { runImport } from "@/server/import/service";
import type { Actor } from "@/server/policy/types";
import { eraseIfReady, erasureAnnouncement, erasureOverdue } from "@/server/sensitive";
import { reengagePerson } from "@/server/services/candidacies";
import { enterAddressAndBirthAgain, undoFinalize } from "@/server/services/gaia";
import { memoryStorage } from "@/server/storage/memory";
import {
  abandon,
  arrivalNivol,
  factsOf,
  finalizeArrival,
  signedAtGaia,
  signedDossier,
} from "@/test/db/arrivals";
import { getTestDb } from "@/test/db/testDatabase";
import { toParisDay } from "@/lib/dates";

/**
 * Where the import and « Reporter » meet the arrivals of ADR-084 (abandoned
 * return, undo, dossier without a birth). Real services, fictional data.
 */
const db = getTestDb();
const FIXTURE = readFileSync("tests/fixtures/classeur-v03-fictif.xlsx");
const LEFT_OUT =
  "L'adresse, la naissance et la personne à prévenir ne se reportent plus : le NIVOL est ajouté.";
const ADULT = "1990-05-04";
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const MINOR = `${String(new Date().getUTCFullYear() - 15)}-05-04`;
const cellOf = (iso: string) => iso.split("-").reverse().join("/");
const ADDRESS = { street: "12 allée des Essais", postalCode: "78000", city: "Villefictive" };
const FULL = {
  ...ADDRESS,
  country: "France",
  birthCity: "Naissanceville",
  birthDepartment: "78",
  birthCountry: "France",
};
let actor: Actor;

const setting = (value: "ON" | "OFF") =>
  db.setting.update({ where: { key: "SENSITIVE_ERASURE" }, data: { value } });
const page = (personId: string) => db.personSensitive.findUniqueOrThrow({ where: { personId } });
const dossier = async (id: string) =>
  (await db.dossierSubmission.findUniqueOrThrow({ where: { id } })).data;

/** The fictional workbook, its first volunteer or prospect replaced by these cells. */
async function importLine(sheet: "Benevoles" | "Prospects", cells: Record<string, string | null>) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(FIXTURE as unknown as ArrayBuffer);
  const ws = wb.getWorksheet(sheet);
  if (!ws) throw new Error(sheet);
  ws.getRow(1).eachCell((header, i) => {
    const column = header.text.replace(/\s+/g, " ").trim();
    if (column in cells) ws.getRow(2).getCell(i).value = cells[column] ?? null;
  });
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const input = { actor: { userId: null, label: "CLI" }, fileName: "c.xlsx", buffer };
  await db.importRun.updateMany({ data: { startedAt: at("2026-01-01") } });
  await runImport(db, { ...input, dryRun: true });
  const { report, error } = await runImport(db, { ...input, dryRun: false });
  expect(error).toBeNull();
  const line = (report?.issues ?? []).filter((i) => i.sheet === sheet && i.row === 2);
  return line.map((i) => i.level);
}

/** As if everything known of her so far came from the workbook: no conflict but on later changes. */
async function asImported(personId: string) {
  const { id: pageId } = await page(personId);
  const candidacies = await db.candidacy.findMany({ where: { personId } });
  await withAudit(db, { userId: null }, (_tx, audit) => {
    audit.log({ action: "IMPORT", entity: "Person", entityId: personId });
    audit.log({ action: "IMPORT", entity: "PersonSensitive", entityId: pageId });
    for (const { id } of candidacies)
      audit.log({ action: "IMPORT", entity: "Candidacy", entityId: id });
    return Promise.resolve();
  });
}

/** Signed dossier, page filled, NIVOL added with the setting as it is. */
async function integrated(birthDate = ADULT) {
  const storage = memoryStorage();
  const arrival = await signedAtGaia(db, storage, actor, { birthDate });
  const data = { ...FULL, birthDate: at(birthDate) };
  const { personId } = arrival;
  await db.personSensitive.upsert({
    where: { personId },
    create: { personId, ...data },
    update: data,
  });
  const nivol = arrivalNivol();
  const announced = await erasureAnnouncement(db, personId);
  await finalizeArrival(db, actor, arrival.candidacyId, nivol, announced);
  return { ...arrival, storage, nivol };
}

/** Integrated while OFF; ON, she comes back with a new dossier, then gives up: a narrow mark. */
async function abandonedReturn() {
  await setting("OFF");
  const g = await integrated();
  await completeAttestation(db, g.storage, actor, g.personId);
  await setting("ON");
  await db.person.update({
    where: { id: g.personId },
    data: { status: "LEFT", leftAt: toParisDay() },
  });
  const { candidacyId } = await reengagePerson(db, actor, {
    personId: g.personId,
    source: null,
    interest: null,
    note: null,
  });
  const brought = await signedDossier(db, g.storage, actor, g.personId, { birthDate: ADULT });
  await db.dossierSubmission.update({ where: { id: brought }, data: { status: "VOID" } });
  const { stage } = await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } });
  await abandon(db, actor, candidacyId, stage);
  const { closedAt } = await db.candidacy.findUniqueOrThrow({ where: { id: candidacyId } });
  expect((await page(g.personId)).erasureDueAt).toEqual(closedAt);
  await asImported(g.personId);
  return { ...g, brought, closedAt };
}

const erase = (personId: string) =>
  withAudit(db, { userId: null }, (tx, audit) =>
    eraseIfReady(tx, audit, personId, null, new Date()),
  );

beforeAll(async () => {
  await seedDemo(db, { today: at("2026-11-06") });
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("diamant") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("diamant");
  actor = loaded;
}, 180_000);

beforeEach(async () => {
  await setting("ON");
});

describe("import of somebody marked by an abandoned return", () => {
  it("an adult's birth is left out; the mark still covers only the dossier she brought", async () => {
    const g = await abandonedReturn();
    const [before, old] = [await page(g.personId), await dossier(g.submissionId)];
    const line = { NIVOL: g.nivol, "Date de naissance": "12/03/1977", "Date vérif. B3": null };
    expect(await importLine("Benevoles", line)).not.toContain("conflict");
    expect(await page(g.personId)).toMatchObject({
      birthDate: before.birthDate,
      street: ADDRESS.street,
      erasureDueAt: g.closedAt,
    });
    expect(await erase(g.personId)).toMatchObject({ status: "DONE", address: true, birth: true });
    expect(await dossier(g.submissionId)).toEqual(old);
    expect(await dossier(g.brought)).not.toEqual(old);
    expect(await page(g.personId)).toMatchObject({ ...ADDRESS, birthDate: before.birthDate });
  });

  it.each([null, at("2026-01-01")])(
    "a minor's birth is written, the mark is not widened to her old dossier (page erased: %s)",
    async (birthErasedAt) => {
      const g = await abandonedReturn();
      await db.personSensitive.update({ where: { personId: g.personId }, data: { birthErasedAt } });
      const old = await dossier(g.submissionId);
      const line = { NIVOL: g.nivol, "Date de naissance": cellOf(MINOR) };
      expect(await importLine("Benevoles", line)).not.toContain("conflict");
      expect(await page(g.personId)).toMatchObject({
        birthDate: at(MINOR),
        birthErasedAt: null,
        erasureDueAt: g.closedAt,
      });
      await erase(g.personId);
      expect(await dossier(g.submissionId)).toEqual(old);
      expect(await page(g.personId)).toMatchObject(ADDRESS);
    },
  );

  it("everything already erased: a minor's birth is marked again", async () => {
    const g = await integrated();
    await completeAttestation(db, g.storage, actor, g.personId);
    expect(await page(g.personId)).toMatchObject({ birthDate: null, erasureDueAt: null });
    await asImported(g.personId);
    await importLine("Benevoles", { NIVOL: g.nivol, "Date de naissance": cellOf(MINOR) });
    const after = await page(g.personId);
    expect(after).toMatchObject({ birthDate: at(MINOR), birthErasedAt: null });
    expect(after.erasureDueAt).not.toBeNull();
  });
});

describe("import after an undo", () => {
  it("the erased birth does not come back; typed again, it is protected; nobody is marked", async () => {
    const g = await integrated();
    await completeAttestation(db, g.storage, actor, g.personId);
    await undoFinalize(db, actor, await factsOf(db, g.personId), {
      candidacyId: g.candidacyId,
      reason: "Erreur (fictif)",
    });
    const ID = `P-9${String(Date.now()).slice(-6)}`;
    await db.candidacy.update({ where: { id: g.candidacyId }, data: { legacyRef: ID } });
    await asImported(g.personId);

    const line = { ID, "Date de naissance": cellOf(ADULT) };
    expect(await importLine("Prospects", line)).not.toContain("conflict");
    expect(await page(g.personId)).toMatchObject({ birthDate: null, erasureDueAt: null });
    expect((await page(g.personId)).birthErasedAt).not.toBeNull();

    await enterAddressAndBirthAgain(
      db,
      actor,
      await factsOf(db, g.personId),
      reenterSchema.parse({ personId: g.personId, ...FULL, birthDate: "1991-06-05" }),
    );
    for (const cell of [cellOf(ADULT), null]) {
      expect(await importLine("Prospects", { ID, "Date de naissance": cell })).toContain(
        "conflict",
      );
      expect(await page(g.personId)).toMatchObject({
        birthDate: at("1991-06-05"),
        erasureDueAt: null,
      });
    }
  });
});

describe("« Reporter » from a dossier whose attestation has no birth", () => {
  it.each([ADULT, MINOR])(
    "the birth of the page (%s) stays, and the alert says why",
    async (birth) => {
      await setting("OFF");
      const g = await integrated(ADULT);
      await db.personSensitive.update({
        where: { personId: g.personId },
        // After her application was finished: an older mark covers nothing.
        data: { birthDate: at(birth), erasureDueAt: new Date() },
      });
      await db.$executeRaw`
      UPDATE dossier_submissions SET data = data #- '{identity,birthDate}'
      WHERE id = ${g.submissionId}`;
      await setting("ON");
      const before = await page(g.personId);
      expect(
        await applyDossier(db, actor, {
          personId: g.personId,
          submissionId: g.submissionId,
          keys: ["birthDate", "birthCity", "street"],
        }),
      ).toEqual({
        written: 0,
        // The page says minor: only her contacts could still be reported.
        leftOut:
          birth === ADULT
            ? LEFT_OUT
            : "L'adresse et la naissance ne se reportent plus : le NIVOL est ajouté.",
      });
      expect(await page(g.personId)).toEqual(before);
      expect(await erase(g.personId)).toEqual({ status: "WAITING", reason: "ATTESTATION_BIRTH" });
      expect(await erasureOverdue(db, g.personId)).toEqual({
        reason: "ATTESTATION_BIRTH",
        unreadableDraft: false,
        address: true,
        birth: birth === ADULT,
        contacts: birth === ADULT,
      });
      const alerts = await alertsFor(db, actor, {
        day: toParisDay(),
        scope: "all",
        personIds: [g.personId],
      });
      const said = alerts.filter((a) => a.code === "ERASURE_PENDING").map((a) => a.message);
      expect(said).toHaveLength(1);
      expect(said[0]).toContain("n'a pas de date de naissance lisible");
      expect(said[0]).not.toContain(birth.slice(0, 4));
    },
  );
});
