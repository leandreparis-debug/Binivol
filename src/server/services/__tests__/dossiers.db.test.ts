import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import type { DossierDraft } from "@/lib/dossierSchema";
import { loadActor } from "@/server/auth/loadActor";
import {
  addAttachment,
  applyDossier,
  loadDraft,
  readDossierForReview,
  saveDraft,
  submitDraft,
} from "@/server/dossier/store";
import { accessLinkUrl } from "@/server/auth/credentials";
import { REPORT_KEYS } from "@/server/dossier/compare";
import { dossierLinkUrl, hashDossierToken, newDossierToken } from "@/server/dossier/token";
import { logMail, openMail } from "@/server/mail";
import { accessLinkMail, dossierLinkMail } from "@/server/mail/templates";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { createCandidate } from "@/server/services/candidacies";
import { personOverview } from "@/server/services/personProfile";
import {
  createDossierLink,
  linkState,
  openDossierLink,
  openOnSite,
  resolveDossierLink,
  resolveSigningLink,
  revokeDossierLink,
  sendDossierLink,
} from "@/server/services/dossiers";
import {
  formActor,
  onSiteContext,
  saveDossierForm,
  submitDossierForm,
} from "@/server/services/dossierForm";
import { listOutboundMails } from "@/server/services/outboundMails";
import { memoryStorage } from "@/server/storage/memory";
import { getTestDb } from "@/test/db/testDatabase";
import { newCandidateSchema } from "@/lib/candidacyForms";
import { changeStage } from "@/server/services/candidacies";
import { stageChangeSchema } from "@/lib/candidacyForms";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};
let n = 0;
const PDF = Buffer.from("%PDF-1.7\n% fictif\n%%EOF\n");

function who(key: string): Actor {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
}

/** A complete, valid, fictitious dossier. */
function completeDossier(birthDate = "1995-04-12"): DossierDraft {
  return {
    identity: {
      civility: "MME",
      lastName: "Fictive",
      firstName: "Lilou",
      birthDate,
      birthCity: "Versailles",
      birthDepartment: "78",
      birthCountry: "France",
    },
    contact: {
      street: "1 rue Fictive",
      postalCode: "78000",
      city: "Versailles",
      country: "France",
      phone: "06 39 98 12 34",
      email: "lilou.fictive@exemple.test",
    },
    crf: {
      alreadyVolunteer: false,
      hasNivol: true,
      nivol: "000 9988 1111 a",
      hasCrfEmail: false,
      activities: ["Secours"],
    },
    emergency: {
      lastName: "Fictif",
      firstName: "Paul",
      relationship: "Père",
      phone1: "06 39 98 43 21",
    },
    profile: {
      skills: [{ label: "Logistique", level: "EXPERT" }],
      languages: [{ label: "Anglais", level: "FLUENT" }],
      hasLicense: true,
      licenses: ["b"],
    },
    consent: { rgpd: true },
  };
}

/** A new candidate moved to CONFIRMED. */
async function confirmedCandidate(): Promise<{
  personId: string;
  candidacyId: string;
  ref: string;
}> {
  n += 1;
  const out = await createCandidate(
    db,
    who("diamant"),
    newCandidateSchema.parse({
      firstName: `Dossier${String(n)}`,
      lastName: `Fictif${String(n)}`,
      email: `dossier${String(n)}@exemple.test`,
    }),
    day,
  );
  if (out.status !== "created") throw new Error("duplicate");
  await changeStage(
    db,
    who("diamant"),
    stageChangeSchema.parse({
      candidacyId: out.candidacyId,
      expectedStage: "FIRST_CONTACT",
      toStage: "CONFIRMED",
    }),
    day,
  );
  return { personId: out.personId, candidacyId: out.candidacyId, ref: out.ref };
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "diamant", "action"]) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (!actor) throw new Error(key);
    actors[key] = actor;
  }
}, 180_000);

describe("dossier links", () => {
  it("creating a link stores only the hash, moves CONFIRMED to FILE and prefills the draft", async () => {
    const c = await confirmedCandidate();
    const link = await createDossierLink(db, who("diamant"), { personId: c.personId });
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = await db.dossierLink.findUniqueOrThrow({ where: { id: link.linkId } });
    expect(row.tokenHash).toBe(hashDossierToken(link.token));
    expect(row.tokenHash).not.toContain(link.token);
    expect(Math.round((row.expiresAt.getTime() - row.createdAt.getTime()) / 86_400_000)).toBe(7);
    expect((await db.candidacy.findUniqueOrThrow({ where: { id: c.candidacyId } })).stage).toBe(
      "FILE",
    );
    const draft = await loadDraft(db, c.personId);
    expect(draft?.data.identity?.firstName).toBe(`Dossier${String(n)}`);
    expect(draft?.data.contact?.email).toBe(`dossier${String(n)}@exemple.test`);
  });

  it("a new link revokes the previous one and takes over the draft already typed", async () => {
    const c = await confirmedCandidate();
    const first = await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    await saveDraft(db, draft.submissionId, {
      ...draft.data,
      contact: { ...draft.data.contact, city: "Saisi avant (fictif)" },
    });
    const second = await createDossierLink(db, who("diamant"), { personId: c.personId });
    expect(linkState(await db.dossierLink.findUniqueOrThrow({ where: { id: first.linkId } }))).toBe(
      "revoked",
    );
    expect(await openDossierLink(db, first.token)).toEqual({ ok: false });
    expect(await openDossierLink(db, second.token)).toEqual({ ok: true, linkId: second.linkId });
    const ctx = await resolveDossierLink(db, second.linkId);
    expect(ctx?.draft.submissionId).toBe(draft.submissionId);
    expect(ctx?.draft.data.contact?.city).toBe("Saisi avant (fictif)");
  });

  it("refuses unknown, expired and revoked tokens alike, and audits the attempt without the token", async () => {
    const c = await confirmedCandidate();
    const link = await createDossierLink(db, who("diamant"), { personId: c.personId });
    await revokeDossierLink(db, who("diamant"), link.linkId);
    const before = await db.auditLog.count({
      where: { action: "LOGIN_DENIED", entity: "DossierLink" },
    });
    expect(await openDossierLink(db, link.token)).toEqual({ ok: false });
    expect(await openDossierLink(db, "x".repeat(43))).toEqual({ ok: false });
    expect(await openDossierLink(db, "pas-un-jeton")).toEqual({ ok: false });
    const fresh = await createDossierLink(
      db,
      who("diamant"),
      { personId: c.personId },
      new Date(Date.now() - 8 * 86_400_000),
    );
    expect(await openDossierLink(db, fresh.token)).toEqual({ ok: false });
    const entries = await db.auditLog.findMany({
      where: { action: "LOGIN_DENIED", entity: "DossierLink" },
      orderBy: { at: "desc" },
      take: 4,
    });
    expect(
      await db.auditLog.count({ where: { action: "LOGIN_DENIED", entity: "DossierLink" } }),
    ).toBe(before + 4);
    expect(JSON.stringify(entries)).not.toContain(link.token);
    expect(JSON.stringify(entries)).not.toContain(fresh.token);
  });

  it("e-mails only the first name and the link, sealed in outbound_mails", async () => {
    const c = await confirmedCandidate();
    const link = await createDossierLink(db, who("diamant"), { personId: c.personId });
    const { to } = await sendDossierLink(
      db,
      who("diamant"),
      { linkId: link.linkId, token: link.token, baseUrl: "https://binivol.exemple.test" },
      logMail(db, who("diamant").userId),
    );
    expect(to).toBe(`dossier${String(n)}@exemple.test`);
    const mail = await db.outboundMail.findFirstOrThrow({
      where: { to },
      orderBy: { createdAt: "desc" },
    });
    expect(mail.payload).not.toContain(link.token);
    const content = openMail(mail.payload);
    expect(content?.text).toContain(`https://binivol.exemple.test/dossier/ouvrir#${link.token}`);
    expect(content?.text).toContain(`Bonjour Dossier${String(n)},`);
    expect(content?.text).not.toContain(`Fictif${String(n)}`);
  });

  it("never stores the token in clear, in any table", async () => {
    const c = await confirmedCandidate();
    const link = await createDossierLink(db, who("diamant"), { personId: c.personId });
    await sendDossierLink(
      db,
      who("diamant"),
      { linkId: link.linkId, token: link.token, baseUrl: "https://binivol.exemple.test" },
      logMail(db, who("diamant").userId),
    );
    const tables = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
    for (const { tablename } of tables) {
      const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "public"."${tablename}" t WHERE t::text LIKE $1`,
        `%${link.token}%`,
      );
      expect({ tablename, n: Number(rows[0]?.n ?? 0) }).toEqual({ tablename, n: 0 });
    }
    expect(await db.dossierLink.count({ where: { tokenHash: "" } })).toBe(0);
  });
});

describe("draft, submission and review", () => {
  it("saves and resumes a draft, refuses an incomplete submission, then submits once", async () => {
    const c = await confirmedCandidate();
    const link = await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    await saveDraft(db, draft.submissionId, { identity: { firstName: "Lilou" } });
    const refused = await submitDraft(db, {
      submissionId: draft.submissionId,
      now: day,
      structure: "Unité locale de Versailles",
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.issues.map((i) => i.step)).toContain("identite");
    await saveDraft(db, draft.submissionId, completeDossier());
    const ok = await submitDraft(db, {
      submissionId: draft.submissionId,
      now: day,
      structure: "Unité locale de Versailles",
    });
    expect(ok.ok).toBe(true);
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: draft.submissionId } });
    expect(row).toMatchObject({ status: "SUBMITTED", schemaVersion: 5 });
    expect(row.data).toMatchObject({
      crf: { nivol: "00099881111A" },
      contact: { phone: "0639981234" },
      structure: "Unité locale de Versailles",
    });
    // Sent but not signed: the link stays open, for the signature screens only
    // (it is marked used at the signature, ADR-044).
    expect(linkState(await db.dossierLink.findUniqueOrThrow({ where: { id: link.linkId } }))).toBe(
      "active",
    );
    expect(await openDossierLink(db, link.token)).toEqual({ ok: true, linkId: link.linkId });
    expect(await resolveDossierLink(db, link.linkId)).toBeNull();
    expect((await resolveSigningLink(db, link.linkId))?.submissionId).toBe(draft.submissionId);
    await expect(saveDraft(db, draft.submissionId, {})).rejects.toThrow(/déjà été envoyé/);
    const audit = await db.auditLog.findMany({
      where: { entity: "DossierSubmission", entityId: draft.submissionId },
    });
    expect(JSON.stringify(audit)).not.toContain("Lilou");
  });

  it("a draft of an older form opens in the new one and is sent without what it hid", async () => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const first = await loadDraft(db, c.personId);
    if (!first) throw new Error("draft");
    const kept = {
      skills: [{ label: "Logistique", level: "EXPERT" }],
      languages: [{ label: "Anglais", level: "FLUENT" }],
      licenses: ["B"],
    };
    const old = completeDossier();
    // As the previous version of the application left it.
    await db.dossierSubmission.update({
      where: { id: first.submissionId },
      data: {
        schemaVersion: 3,
        data: {
          ...old,
          identity: { ...old.identity, birthName: "Naissance", usageName: "Caché" },
          contact: { ...old.contact, addressComplement: "Caché" },
          emergency: { ...old.emergency, civility: "M", email: "caché", phone2: "12" },
          crf: { activities: ["Formation grand public", "Formation du public", "Ancien choix"] },
          profile: {
            ...kept,
            profession: "Caché",
            diplomas: [{ code: "PSC", label: "Caché", year: "21", issuer: "OTHER" }],
          },
        },
      },
    });
    const draft = await loadDraft(db, c.personId);
    expect(draft?.warnings).toEqual([]);
    expect(draft?.data.profile).toEqual({ ...kept, hasLicense: true });
    expect(draft?.data.identity?.lastName).toBe("Naissance");
    expect(draft?.data.crf?.activities).toEqual(["Formation", "Ancien choix"]);

    const sent = await submitDraft(db, {
      submissionId: first.submissionId,
      now: day,
      structure: "UL",
    });
    expect(sent.ok).toBe(true);
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: first.submissionId } });
    expect(row.schemaVersion).toBe(5);
    expect(row.data).toMatchObject({
      crf: { activities: ["Formation", "Ancien choix"] },
      profile: {
        skills: [{ label: "Logistique" }],
        languages: [{ label: "Anglais" }],
        hasLicense: true,
        licenses: ["B"],
      },
    });
    expect(JSON.stringify(row.data)).not.toMatch(
      /Caché|"(level|diplomas|hasNivol|hasCrfEmail|birthName|phone2)"/,
    );
  });

  it("converts an old label at sending whatever the stored version (after a rollback)", async () => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    await saveDraft(db, draft.submissionId, {
      ...completeDossier(),
      crf: { activities: ["Secourisme (postes de secours)"] },
    });
    await submitDraft(db, { submissionId: draft.submissionId, now: day, structure: "UL" });
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: draft.submissionId } });
    expect(row.data).toMatchObject({ crf: { activities: ["Secours"] } });
  });

  it.each([
    ["an adult", "1995-04-12", false],
    ["a candidate who turns 18 on the day", "2008-11-06", false],
    ["a minor", "2008-11-07", true],
  ])("%s: the parent's details stay in the draft, sent only for a minor", async (_, born, kept) => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    const guardian = {
      lastName: "Fictif",
      firstName: "Dominique",
      quality: "Mère",
      phone: "0639980003",
      email: "dominique.fictif@exemple.test",
    };
    await saveDraft(db, draft.submissionId, { ...completeDossier(born), guardian });
    expect((await loadDraft(db, c.personId))?.data.guardian).toEqual(guardian);
    const sent = await submitDraft(db, {
      submissionId: draft.submissionId,
      now: day,
      structure: "UL",
    });
    expect(sent.ok).toBe(true);
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: draft.submissionId } });
    expect("guardian" in (row.data as object)).toBe(kept);
    expect(JSON.stringify(row.data).includes("dominique.fictif")).toBe(kept);
  });

  it("requires a parental authorisation before 16, and a legal guardian before 18", async () => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    await saveDraft(db, draft.submissionId, completeDossier("2011-02-01")); // 15 years old
    const refused = await submitDraft(db, {
      submissionId: draft.submissionId,
      now: day,
      structure: "UL",
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.issues.map((i) => `${i.step}:${i.field}`).sort()).toEqual(
        [
          "representant:PARENTAL_AUTH",
          "representant:email",
          "representant:firstName",
          "representant:lastName",
          "representant:phone",
          "representant:quality",
        ].sort(),
      );
    }
    await saveDraft(db, draft.submissionId, {
      ...completeDossier("2011-02-01"),
      guardian: {
        lastName: "Fictif",
        firstName: "Anne",
        quality: "Mère",
        phone: "06 39 98 00 01",
        email: "anne.fictif@exemple.test",
      },
    });
    const storage = memoryStorage();
    await addAttachment(db, storage, {
      submissionId: draft.submissionId,
      kind: "PARENTAL_AUTH",
      fileName: "autorisation.pdf",
      bytes: PDF,
    });
    const ok = await submitDraft(db, {
      submissionId: draft.submissionId,
      now: day,
      structure: "UL",
    });
    expect(ok.ok).toBe(true);
    const docs = await db.document.findMany({ where: { personId: c.personId } });
    expect(docs.map((d) => d.kind)).toEqual(["PARENTAL_AUTH"]);
    expect(storage.files.size).toBe(1);
  });

  it("age and sending date come from one instant, around midnight in Paris", async () => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    // 18 years old on 6 November 2026, which starts at 23:00 UTC the day before.
    await saveDraft(db, draft.submissionId, completeDossier("2008-11-06"));
    const send = (now: string) =>
      submitDraft(db, { submissionId: draft.submissionId, now: new Date(now), structure: "UL" });
    expect(await send("2026-11-05T22:59:59.999Z")).toMatchObject({ ok: false });
    const midnight = "2026-11-05T23:00:00.000Z";
    expect(await send(midnight)).toEqual({ ok: true, submittedAt: new Date(midnight) });
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: draft.submissionId } });
    expect(row.submittedAt).toEqual(new Date(midnight));
  });

  it.each([
    ["a diploma copy (ADR-049)", "DIPLOMA_COPY"],
    ["a membership form (ADR-098)", "ADHESION"],
  ])("refuses %s, even called without the form", async (_, kind) => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    await expect(
      addAttachment(db, memoryStorage(), {
        submissionId: draft.submissionId,
        kind: kind as "ADHESION",
        fileName: "diplome.pdf",
        bytes: PDF,
      }),
    ).rejects.toThrow("Ce type de pièce n'est plus accepté.");
  });

  it("keeps the draft and says so when the storage is down", async () => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    await expect(
      addAttachment(db, memoryStorage({ failPut: true }), {
        submissionId: draft.submissionId,
        kind: "PARENTAL_AUTH",
        fileName: "d.pdf",
        bytes: PDF,
      }),
    ).rejects.toMatchObject({
      code: "STORAGE_UNAVAILABLE",
      message: expect.stringMatching(/dossier est enregistré/) as string,
    });
    expect(await db.dossierAttachment.count({ where: { submissionId: draft.submissionId } })).toBe(
      0,
    );
  });

  it("reviews with an access log and reports only the checked fields, never the NIVOL", async () => {
    const c = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId: c.personId });
    const draft = await loadDraft(db, c.personId);
    if (!draft) throw new Error("draft");
    await saveDraft(db, draft.submissionId, completeDossier());
    await submitDraft(db, { submissionId: draft.submissionId, now: day, structure: "UL" });
    const facts = await loadPersonFacts(db, c.personId);
    if (!facts) throw new Error("facts");
    const logs = await db.accessLog.count({ where: { personId: c.personId, context: "dossier" } });
    const review = await readDossierForReview(db, who("diamant"), c.personId, facts);
    expect(await db.accessLog.count({ where: { personId: c.personId, context: "dossier" } })).toBe(
      logs + 1,
    );
    const row = (key: string) => review?.rows.find((r) => r.key === key);
    expect(row("birthDate")).toMatchObject({
      current: null,
      proposed: "12/04/1995",
      defaultChecked: true,
    });
    expect(row("firstName")).toMatchObject({ defaultChecked: false, differs: true });
    expect(row("nivol")).toMatchObject({ reportable: false, proposed: "00099881111A" });
    // The same review for another function, journaled as well.
    expect(await readDossierForReview(db, who("action"), c.personId, facts)).toEqual(review);
    expect(await db.accessLog.count({ where: { personId: c.personId, context: "dossier" } })).toBe(
      logs + 2,
    );

    await applyDossier(db, who("diamant"), {
      personId: c.personId,
      submissionId: draft.submissionId,
      keys: [
        "birthDate",
        "street",
        "postalCode",
        "city",
        "emergency.lastName",
        "emergency.phone1",
        "skills",
        "licenses",
      ],
    });
    const person = await db.person.findUniqueOrThrow({ where: { id: c.personId } });
    expect(person).toMatchObject({ firstName: `Dossier${String(n)}`, nivol: null, crfEmail: null });
    const sensitive = await db.personSensitive.findUniqueOrThrow({
      where: { personId: c.personId },
    });
    expect(sensitive.birthDate?.toISOString().slice(0, 10)).toBe("1995-04-12");
    expect(sensitive).toMatchObject({
      street: "1 rue Fictive",
      postalCode: "78000",
      city: "Versailles",
      birthCity: null,
    });
    expect(
      await db.emergencyContact.findFirstOrThrow({ where: { personId: c.personId } }),
    ).toMatchObject({
      lastName: "Fictif",
      phone1: "0639984321",
      firstName: null,
    });
    expect(
      (await db.personSkill.findMany({ where: { personId: c.personId } })).map((s) => s.label),
    ).toEqual(["Logistique"]);
    expect(
      (await db.personLicense.findMany({ where: { personId: c.personId } })).map((l) => l.category),
    ).toEqual(["B"]);
    expect(await db.personLanguage.count({ where: { personId: c.personId } })).toBe(0);
    const audit = await db.auditLog.findMany({
      where: { entity: { in: ["PersonSensitive", "EmergencyContact"] } },
    });
    expect(JSON.stringify(audit)).not.toContain("1 rue Fictive");
  });

  /** A dossier already sent, stored as is, then reported to the person's page. */
  async function report(
    personId: string,
    schemaVersion: number,
    parts: Pick<DossierDraft, "identity" | "contact" | "crf" | "profile">,
    keys: Parameters<typeof applyDossier>[2]["keys"],
  ) {
    await createDossierLink(db, who("diamant"), { personId });
    const draft = await loadDraft(db, personId);
    if (!draft) throw new Error("draft");
    const { submissionId } = draft;
    const data = { ...completeDossier(), ...parts };
    await db.dossierSubmission.update({
      where: { id: submissionId },
      data: { status: "SUBMITTED", submittedAt: day, schemaVersion, data },
    });
    const { written } = await applyDossier(db, who("diamant"), { personId, submissionId, keys });
    // What the candidate sent is never rewritten.
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: submissionId } });
    expect(row).toMatchObject({ schemaVersion, data });
    return written;
  }

  async function overviewOf(personId: string) {
    const facts = await loadPersonFacts(db, personId);
    if (!facts) throw new Error("facts");
    return personOverview(db, who("diamant"), personId, facts, 60, day);
  }

  it.each([
    [5, { lastName: "MARTIN", birthName: "DURAND" }],
    [4, { lastName: "DURAND", birthName: null }],
  ])("a married person, version %i of the dossier: %o", async (version, names) => {
    const { personId } = await confirmedCandidate();
    await db.person.update({ where: { id: personId }, data: { lastName: "MARTIN" } });
    const identity = { ...completeDossier().identity, lastName: "DURAND" };
    await report(personId, version, { identity }, ["lastName", "birthName"]);
    expect(await db.person.findUniqueOrThrow({ where: { id: personId } })).toMatchObject(names);
    // Reported once more: the same.
    const { id: submissionId } = await db.dossierSubmission.findFirstOrThrow({
      where: { personId },
    });
    expect(
      await applyDossier(db, who("diamant"), {
        personId,
        submissionId,
        keys: ["lastName", "birthName"],
      }),
    ).toEqual({ written: 0, leftOut: null });
  });

  it("a new draft starts with the name at birth when the page has one", async () => {
    const { personId } = await confirmedCandidate();
    await db.person.update({
      where: { id: personId },
      data: { lastName: "MARTIN", birthName: "DURAND" },
    });
    await createDossierLink(db, who("diamant"), { personId });
    expect((await loadDraft(db, personId))?.data.identity?.lastName).toBe("DURAND");
  });

  it("a NIVOL of a wrong form is sent as typed, and to be checked in the review", async () => {
    const { personId } = await confirmedCandidate();
    await createDossierLink(db, who("diamant"), { personId });
    const draft = await loadDraft(db, personId);
    const facts = await loadPersonFacts(db, personId);
    if (!draft || !facts) throw new Error("draft");
    await saveDraft(db, draft.submissionId, {
      ...completeDossier(),
      crf: { alreadyVolunteer: true, hasNivol: true, nivol: "000 9988" },
    });
    const sent = await submitDraft(db, {
      submissionId: draft.submissionId,
      now: day,
      structure: "UL",
    });
    expect(sent.ok).toBe(true);
    const review = await readDossierForReview(db, who("diamant"), personId, facts);
    expect(review?.rows.find((r) => r.key === "nivol")).toMatchObject({
      proposed: "000 9988",
      reportable: false,
      warning: "NIVOL à vérifier : il a 11 chiffres et une lettre.",
    });
  });

  it("reports a skill without inventing a level", async () => {
    const { personId } = await confirmedCandidate();
    const profile = { skills: [{ label: "Cuisine" }], languages: [{ label: "Anglais" }] };
    expect(await report(personId, 4, { profile }, ["skills", "languages"])).toBe(2);
    expect(await db.personSkill.findFirstOrThrow({ where: { personId } })).toMatchObject({
      label: "Cuisine",
      levelDeclared: false,
    });
    const overview = await overviewOf(personId);
    expect(overview.skills).toMatchObject([{ label: "Cuisine", level: null }]);
    expect(overview.languages).toMatchObject([{ label: "Anglais", level: null }]);
  });

  it("an older dossier with work contacts is reported without them", async () => {
    const { personId } = await confirmedCandidate();
    const held = { proPhone: "0639980012", proEmail: "tenu@exemple.test" };
    await db.person.update({ where: { id: personId }, data: held });
    const contact = {
      ...completeDossier().contact,
      proPhone: "0639980004",
      proEmail: "pro@exemple.test",
    };
    expect(await report(personId, 4, { contact }, REPORT_KEYS)).toBeGreaterThan(0);
    // What the page already held is neither shown nor overwritten.
    expect(await db.person.findUniqueOrThrow({ where: { id: personId } })).toMatchObject(held);
  });

  it("keeps the level of an older dossier", async () => {
    const { personId } = await confirmedCandidate();
    const profile: DossierDraft["profile"] = {
      skills: [{ label: "Cuisine", level: "BEGINNER" }, { label: "Dessin" }],
      languages: [{ label: "Anglais", level: "NOTIONS" }],
    };
    expect(await report(personId, 3, { profile }, ["skills", "languages"])).toBe(3);
    const overview = await overviewOf(personId);
    expect(overview.skills).toMatchObject([
      { label: "Cuisine", level: "BEGINNER" },
      { label: "Dessin", level: null },
    ]);
    expect(overview.languages).toMatchObject([{ label: "Anglais", level: "NOTIONS" }]);
  });

  it("gives its level to an undeclared item, never over a declared one", async () => {
    const { personId } = await confirmedCandidate();
    const held = { personId, updatedById: null };
    const skill = await db.personSkill.create({
      data: { ...held, label: "Cuisine", level: "BEGINNER", levelDeclared: false },
    });
    await db.personSkill.create({ data: { ...held, label: "Dessin", level: "CONFIRMED" } });
    const language = await db.personLanguage.create({
      data: { ...held, label: "Anglais", level: "NOTIONS", levelDeclared: false },
    });
    await db.personLanguage.create({ data: { ...held, label: "Arabe", level: "BILINGUAL" } });
    const profile: DossierDraft["profile"] = {
      skills: [
        { label: "cuisine", level: "EXPERT" },
        { label: "Dessin", level: "BEGINNER" },
      ],
      languages: [
        { label: "Anglais", level: "NOTIONS" },
        { label: "Arabe", level: "FLUENT" },
      ],
    };
    expect(await report(personId, 3, { profile }, ["skills", "languages"])).toBe(2);
    const overview = await overviewOf(personId);
    expect(overview.skills).toEqual([
      { id: skill.id, label: "Cuisine", level: "EXPERT" },
      expect.objectContaining({ label: "Dessin", level: "CONFIRMED" }),
    ]);
    expect(overview.languages).toEqual([
      { id: language.id, label: "Anglais", level: "NOTIONS" },
      expect.objectContaining({ label: "Arabe", level: "BILINGUAL" }),
    ]);
    const audit = await db.auditLog.findMany({
      where: { entityId: { in: [skill.id, language.id] }, field: "levelDeclared" },
    });
    expect(audit.map((a) => [a.entity, a.oldValue, a.newValue]).sort()).toEqual([
      ["PersonLanguage", false, true],
      ["PersonSkill", false, true],
    ]);
  });

  it("reported twice, an item without a level is written once and stays undeclared", async () => {
    const { personId } = await confirmedCandidate();
    const profile = { skills: [{ label: "Cuisine" }], languages: [{ label: "Anglais" }] };
    expect(await report(personId, 4, { profile }, ["skills", "languages"])).toBe(2);
    const { id: submissionId } = await db.dossierSubmission.findFirstOrThrow({
      where: { personId },
    });
    expect(
      await applyDossier(db, who("diamant"), {
        personId,
        submissionId,
        keys: ["skills", "languages"],
      }),
    ).toEqual({ written: 0, leftOut: null });
    const where = { personId };
    expect(await db.personSkill.findMany({ where })).toMatchObject([{ levelDeclared: false }]);
    expect(await db.personLanguage.findMany({ where })).toMatchObject([{ levelDeclared: false }]);
  });

  it("an item typed twice in the dossier is written once", async () => {
    const { personId } = await confirmedCandidate();
    const profile = {
      skills: [{ label: "Cuisine" }, { label: " cuisine" }],
      languages: [{ label: "Anglais" }, { label: "Anglais" }],
    };
    expect(await report(personId, 4, { profile }, ["skills", "languages"])).toBe(2);
    expect(await db.personSkill.count({ where: { personId } })).toBe(1);
    expect(await db.personLanguage.count({ where: { personId } })).toBe(1);
  });

  it.each([
    ["Secourisme (postes de secours)", "Secourisme"],
    ["Secourisme", "Secours"],
    ["Urgence et réponse aux crises", "Urgence"],
    ["Urgence et crises", "Urgence"],
    ["Formation grand public", "Formation"],
    ["Formation du public", "Formation"],
    ["Communication et vie associative", "Communication"],
  ])("« %s » and « %s » are one activity: the page keeps the one it has", async (old, current) => {
    for (const [held, sent] of [
      [old, current],
      [current, old],
    ] as const) {
      const { personId } = await confirmedCandidate();
      const kept = await db.personWishedActivity.create({ data: { personId, label: held } });
      const crf = { activities: [sent, "Logistique"] };
      expect(await report(personId, 3, { crf }, ["activities"])).toBe(1);
      const rows = await db.personWishedActivity.findMany({ where: { personId } });
      expect(rows.map((r) => r.label).sort()).toEqual([held, "Logistique"].sort());
      expect(rows).toContainEqual(kept);
    }
  });

  it("adds an activity once when the dossier holds both labels, as it was sent", async () => {
    const { personId } = await confirmedCandidate();
    const crf = { activities: ["Formation grand public", "Formation du public"] };
    expect(await report(personId, 3, { crf }, ["activities"])).toBe(1);
    const rows = await db.personWishedActivity.findMany({ where: { personId } });
    expect(rows.map((r) => r.label)).toEqual(["Formation grand public"]);
  });

  it("on-site mode uses an ON_SITE link that can never be opened remotely", async () => {
    const c = await confirmedCandidate();
    const linkId = await openOnSite(db, who("diamant"), c.personId);
    const link = await db.dossierLink.findUniqueOrThrow({ where: { id: linkId } });
    expect(link.mode).toBe("ON_SITE");
    expect((await resolveDossierLink(db, linkId))?.mode).toBe("ON_SITE");
    expect(await openOnSite(db, who("diamant"), c.personId)).toBe(linkId);
  });

  it("on-site saves and submits under the responsible's name, then the mode closes", async () => {
    const c = await confirmedCandidate();
    await openOnSite(db, who("diamant"), c.personId);
    const context = await onSiteContext(db, c.personId);
    if (!context) throw new Error("on-site");
    const audit = formActor(context, who("diamant"));
    expect(audit.label).toMatch(/\(sur place\)$/);
    await saveDossierForm(db, context, completeDossier(), audit);
    expect(await submitDossierForm(db, context, completeDossier(), audit)).toEqual({
      submitted: true,
    });
    expect(await onSiteContext(db, c.personId)).toBeNull();
    const logs = await db.auditLog.findMany({
      where: { entity: "DossierSubmission", actorLabel: audit.label },
    });
    expect(logs.length).toBeGreaterThan(0);
  });
});

describe("mail log (/admin/courriels)", () => {
  it("decrypts the kept e-mails, for every account", async () => {
    await logMail(db, null).send({ to: "lu@exemple.test", subject: "Sujet", text: "Corps fictif" });
    const mails = await listOutboundMails(db, who("topaze"));
    expect(mails[0]).toMatchObject({ to: "lu@exemple.test", text: "Corps fictif" });
    expect(await listOutboundMails(db, who("diamant"))).toEqual(mails);
  });

  it("hides the personal links outside the demo mode, and only them", async () => {
    const { token } = newDossierToken();
    const expiresAt = new Date("2026-11-20T00:00:00Z");
    const base = { ulName: "UL fictive", expiresAt };
    const links = [
      dossierLinkMail({
        ...base,
        firstName: "Lu",
        url: dossierLinkUrl("https://binivole.exemple.org", token),
      }),
      ...(["INVITE", "RESET"] as const).map((purpose) =>
        accessLinkMail({
          ...base,
          name: "Lu",
          purpose,
          url: accessLinkUrl("https://binivole.exemple.org", token),
        }),
      ),
    ];
    for (const mail of links) await logMail(db, null).send({ to: "lu@exemple.test", ...mail });
    await logMail(db, null).send({
      to: "lu@exemple.test",
      subject: "Sans jeton",
      text: "Pour corriger : https://binivole.exemple.org/?voir=corriger",
    });

    const texts = async (demo: boolean) =>
      (await listOutboundMails(db, who("topaze"), { demo, limit: 4 })).map((m) => m.text ?? "");
    const hidden = await texts(false);
    expect(hidden).toContain("Pour corriger : https://binivole.exemple.org/?voir=corriger");
    expect(hidden.filter((t) => t.includes("\nlien masqué\n"))).toHaveLength(3);
    expect(hidden.join("\n")).not.toContain(token);
    expect((await texts(true)).filter((t) => t.includes(`#${token}`))).toHaveLength(3);
  });

  it("each opening is written in the access log, with its author", async () => {
    const count = () => db.accessLog.count({ where: { userId: who("diamant").userId } });
    const before = await count();
    const mails = await listOutboundMails(db, who("diamant"));
    expect(await count()).toBe(before + 1);
    expect(
      await db.accessLog.findFirstOrThrow({
        where: { userId: who("diamant").userId },
        orderBy: { at: "desc" },
      }),
    ).toMatchObject({
      personId: null,
      scope: "SENSITIVE_VIEW",
      context: `courriels:${String(mails.length)} messages`,
    });
  });
});
