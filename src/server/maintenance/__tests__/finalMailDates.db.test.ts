import { beforeEach, describe, expect, it } from "vitest";
import { clearLoggedMailDates } from "@/server/maintenance/finalMailDates";
import { getTestDb } from "@/test/db/testDatabase";

const db = getTestDb();
const SENT_AT = new Date("2026-12-01T10:00:00.000Z");
const later = (ms: number) => new Date(SENT_AT.getTime() + ms);
const NOTHING = { dated: 0, logged: 0, unknown: [], cleared: 0 };
let n = 0;

/** A COMPLETE dossier with a sending date and its three filed documents. */
async function complete(options: { size?: number; name?: string } = {}) {
  n += 1;
  const name = options.name ?? `FICTIF${String(n)}_Lilou`;
  const size = options.size ?? 10_000 + n * 10;
  const person = await db.person.create({
    data: { firstName: "Lilou", lastName: `Fictif${String(n)}` },
  });
  const submission = await db.dossierSubmission.create({
    data: {
      personId: person.id,
      status: "COMPLETE",
      completedAt: SENT_AT,
      finalMailSentAt: SENT_AT,
    },
  });
  const files = (["DOSSIER", "CHARTE", "APTITUDE"] as const).map((kind, i) => ({
    kind,
    filename: `${name}_${kind}.pdf`,
    size: size + i,
  }));
  await db.document.createMany({
    data: files.map((f) => ({
      personId: person.id,
      submissionId: submission.id,
      kind: f.kind,
      copy: "UL" as const,
      storageKey: `test/${submission.id}/${f.kind}`,
      fileName: f.filename,
      mimeType: "application/pdf",
      sizeBytes: f.size,
      sha256: "0".repeat(64),
    })),
  });
  return { id: submission.id, files };
}

type Dossier = Awaited<ReturnType<typeof complete>>;

/** The e-mail of a dossier, as the log driver keeps it. */
async function logged(dossier: Dossier, createdAt = later(900)) {
  await db.outboundMail.create({
    data: {
      to: "lilou@exemple.test",
      subject: "Ton dossier de bénévole est complet",
      payload: "scellé",
      createdAt,
      attachments: [
        ...dossier.files.map(({ filename, size }) => ({ filename, size })),
        { filename: "Règlement du bénévolat.pdf", size: 5000 },
        { filename: "Code de conduite (déc. 2024).pdf", size: 6000 },
      ],
    },
  });
}

const resent = (dossier: Dossier, newValue: string) =>
  db.auditLog.create({
    data: {
      actorLabel: "Test",
      action: "UPDATE",
      entity: "DossierSubmission",
      entityId: dossier.id,
      field: "finalMail",
      newValue,
    },
  });

const dateOf = async (dossier: Dossier) =>
  (await db.dossierSubmission.findUniqueOrThrow({ where: { id: dossier.id } })).finalMailSentAt;

beforeEach(async () => {
  await db.outboundMail.deleteMany();
  await db.dossierSubmission.deleteMany();
});

describe("sending dates of e-mails that were only logged", () => {
  it("counts first, writes on demand, then has nothing left to do", async () => {
    const dossier = await complete();
    await logged(dossier);
    const found = { dated: 1, logged: 1, unknown: [] };
    expect(await clearLoggedMailDates(db, { write: false })).toEqual({ ...found, cleared: 0 });
    expect(await dateOf(dossier)).toEqual(SENT_AT);
    const trail = { where: { entityId: dossier.id, field: "finalMailSentAt" } };
    expect(await db.auditLog.count(trail)).toBe(0);

    expect(await clearLoggedMailDates(db, { write: true })).toEqual({ ...found, cleared: 1 });
    expect(await dateOf(dossier)).toBeNull();
    const entries = await db.auditLog.findMany(trail);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorId: null,
      actorLabel: "CLI",
      action: "UPDATE",
      entity: "DossierSubmission",
      oldValue: SENT_AT.toISOString(),
    });
    expect(JSON.stringify(entries)).not.toMatch(/Lilou|Fictif|@/i);

    expect(await clearLoggedMailDates(db, { write: true })).toEqual(NOTHING);
    expect(await db.auditLog.count(trail)).toBe(1);
  });

  it("every send was logged, the first one and each « Renvoyer »", async () => {
    const dossier = await complete();
    await logged(dossier, later(-60_000));
    await logged(dossier);
    await resent(dossier, "renvoyé");
    expect(await clearLoggedMailDates(db, { write: true })).toMatchObject({ cleared: 1 });
  });

  it.each<[string, (d: Dossier) => Promise<unknown>]>([
    ["no logged e-mail", () => Promise.resolve()],
    ["logged before the date: a later e-mail left", (d) => logged(d, later(-1000))],
    [
      "logged after an e-mail that may have left",
      async (d) => {
        await logged(d);
        await resent(d, "renvoyé");
      },
    ],
    [
      "sent by SMTP, then logged by the new version",
      async (d) => {
        await logged(d);
        await resent(d, "consigné");
      },
    ],
    [
      "another size: not these documents",
      (d) => logged({ ...d, files: d.files.map((f) => ({ ...f, size: f.size + 1 })) }),
    ],
  ])("cannot tell, leaves the date: %s", async (_label, given) => {
    const dossier = await complete();
    await given(dossier);
    expect(await clearLoggedMailDates(db, { write: true })).toEqual({
      dated: 1,
      logged: 0,
      unknown: [dossier.id],
      cleared: 0,
    });
    expect(await dateOf(dossier)).toEqual(SENT_AT);
  });

  it("cannot tell between two dossiers with the same files", async () => {
    const first = await complete({ name: "MEME_Nom", size: 500 });
    const second = await complete({ name: "MEME_Nom", size: 500 });
    await logged(first);
    const found = await clearLoggedMailDates(db, { write: true });
    expect(found).toMatchObject({ dated: 2, logged: 0, cleared: 0 });
    expect(found.unknown.toSorted()).toEqual([first.id, second.id].toSorted());
    expect(await dateOf(second)).toEqual(SENT_AT);
  });
});
