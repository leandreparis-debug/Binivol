import { PDFDocument } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { newCandidateSchema, stageChangeSchema } from "@/lib/candidacyForms";
import { migrateDossierData, type DossierDraft } from "@/lib/dossierSchema";
import { MAIL_NOT_SENT } from "@/lib/mailTexts";
import { loadActor } from "@/server/auth/loadActor";
import {
  applyDossier,
  loadDraft,
  readDossierForReview,
  saveDraft,
  submitDraft,
} from "@/server/dossier/store";
import { DomainError } from "@/server/errors";
import { logMail } from "@/server/mail";
import type { MailMessage, MailService } from "@/server/mail/types";
import { MailUnavailableError } from "@/server/mail/types";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor } from "@/server/policy/types";
import { changeStage, createCandidate } from "@/server/services/candidacies";
import { createDossierLink, openDossierLink, openOnSite } from "@/server/services/dossiers";
import { memoryStorage } from "@/server/storage/memory";
import { getTestDb } from "@/test/db/testDatabase";
import { pdfText } from "@/test/pdfText";
import { fakeSignature } from "@/test/png";
import { MAPPINGS } from "../../pdf/mappings";
import { sha256 } from "../../pdf/templates";
import {
  countersign,
  resendFinalMail,
  signAsParty,
  signatureStatus,
  signingState,
} from "../signing";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};
let n = 0;
const png = new Uint8Array(fakeSignature());

function who(key: string): Actor {
  const a = actors[key];
  if (!a) throw new Error(key);
  return a;
}

/** An SMTP relay that collects the e-mails instead of sending them. */
function inbox(options: { fail?: boolean } = {}): MailService & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    driver: "smtp",
    sent,
    send(message) {
      if (options.fail) return Promise.reject(new MailUnavailableError());
      sent.push(message);
      return Promise.resolve();
    },
  };
}

function dossier(first: string, last: string, birthDate: string, email: string): DossierDraft {
  return {
    identity: {
      civility: "MME",
      lastName: last,
      firstName: first,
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
      email,
    },
    crf: { alreadyVolunteer: false, hasNivol: false, hasCrfEmail: false },
    emergency: {
      lastName: "Fictif",
      firstName: "Paul",
      relationship: "Père",
      phone1: "06 39 98 43 21",
    },
    profile: { hasLicense: false },
    consent: { rgpd: true },
  };
}

/** A candidate at FILE with a submitted dossier (adult, or 15 years old with a guardian). */
async function submitted(options: { minor?: boolean } = {}) {
  n += 1;
  const first = n % 2 === 0 ? "Łucja" : "Lilou";
  const last = `Ñúñez-O'Brien${String(n)}`;
  const email = `signature${String(n)}@exemple.test`;
  const out = await createCandidate(
    db,
    who("diamant"),
    newCandidateSchema.parse({ firstName: first, lastName: last, email }),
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
  const link = await createDossierLink(db, who("diamant"), { personId: out.personId });
  const draft = await loadDraft(db, out.personId);
  if (!draft) throw new Error("draft");
  const data = dossier(first, last, options.minor ? "2011-03-01" : "1995-04-12", email);
  const storage = memoryStorage();
  if (options.minor) {
    data.guardian = {
      lastName: last,
      firstName: "Dominique",
      quality: "Mère",
      phone: "06 39 98 00 03",
      email: `parent.${email}`,
    };
    const { addAttachment } = await import("@/server/dossier/store");
    await addAttachment(db, storage, {
      submissionId: draft.submissionId,
      kind: "PARENTAL_AUTH",
      fileName: "autorisation.pdf",
      bytes: new Uint8Array(Buffer.from("%PDF-1.7\n% fictif\n%%EOF\n")),
    });
  }
  await saveDraft(db, draft.submissionId, data);
  const result = await submitDraft(db, {
    submissionId: draft.submissionId,
    now: day,
    structure: "Unité locale de Versailles",
  });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return {
    personId: out.personId,
    candidacyId: out.candidacyId,
    submissionId: draft.submissionId,
    link,
    email,
  };
}

async function signVolunteer(submissionId: string, storage = memoryStorage()) {
  return signAsParty(db, storage, {
    submissionId,
    role: "VOLUNTEER",
    verification: { kind: "link" },
    signature: { kind: "drawn", png },
    userAgent: "Vitest (fictif)",
    ip: "203.0.113.7",
  });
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

describe("signature without a code (ADR-072)", () => {
  it("signs from the dossier link: no code, no e-mail, method DOSSIER_LINK", async () => {
    const s = await submitted();
    const before = await db.outboundMail.count();
    const state = await signingState(db, s.submissionId);
    expect(state.next).toBe("VOLUNTEER");
    expect(state.nextSigner?.fullName).toMatch(/Ñúñez/);
    await signVolunteer(s.submissionId);
    const sig = await db.signature.findFirstOrThrow({ where: { submissionId: s.submissionId } });
    expect(sig).toMatchObject({
      method: "DOSSIER_LINK",
      verifiedEmail: null,
      otpChallengeId: null,
    });
    expect(await db.otpChallenge.count({ where: { submissionId: s.submissionId } })).toBe(0);
    expect(await db.outboundMail.count()).toBe(before);
  });

  it("refuses a second signature of the same signer, and a signer out of turn", async () => {
    const s = await submitted({ minor: true });
    await expect(
      signAsParty(db, memoryStorage(), {
        submissionId: s.submissionId,
        role: "PARENT",
        verification: { kind: "link" },
        signature: { kind: "drawn", png },
        userAgent: null,
        ip: null,
      }),
    ).rejects.toThrow(/pas le moment/);
    await signVolunteer(s.submissionId);
    await expect(signVolunteer(s.submissionId)).rejects.toThrow(/pas le moment/);
  });

  it("the same signature sent twice at once is recorded once, and the second is told so", async () => {
    const s = await submitted();
    // Each call waits here for the other: both have found the dossier still to be signed.
    const storage = memoryStorage();
    const put = storage.put.bind(storage);
    const keys: string[] = [];
    let open: () => void = () => undefined;
    const both = new Promise<void>((resolve) => (open = resolve));
    storage.put = async (key, ...rest) => {
      await put(key, ...rest);
      if (keys.push(key) === 2) open();
      await both;
    };
    const lines = () => db.auditLog.count({ where: { entity: "Signature" } });
    const before = await lines();

    const results = await Promise.allSettled([
      signVolunteer(s.submissionId, storage),
      signVolunteer(s.submissionId, storage),
    ]);
    expect(keys).toHaveLength(2);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected")?.reason as unknown;
    expect(refused).toBeInstanceOf(DomainError);
    expect(refused).toMatchObject({
      code: "SIGNATURE_STATE",
      message: "Cette signature a déjà été enregistrée.",
    });

    const [signature, ...others] = await db.signature.findMany({
      where: { submissionId: s.submissionId },
    });
    expect(others).toEqual([]);
    // The image of the second call is not left behind.
    expect([...storage.files.keys()]).toEqual([signature?.imageKey]);
    expect((await lines()) - before).toBe(1);
    const signed = { entityId: s.submissionId, field: "status", newValue: { equals: "SIGNED" } };
    expect(await db.auditLog.count({ where: signed })).toBe(1);

    storage.put = put;
    await countersign(db, storage, inbox(), who("diamant"), {
      submissionId: s.submissionId,
      signature: { kind: "drawn", png },
      quality: "",
    });
    const documents = await db.document.findMany({ where: { submissionId: s.submissionId } });
    expect(documents.map((d) => d.kind).sort()).toEqual(["APTITUDE", "CHARTE", "DOSSIER", "OTHER"]);
  }, 60_000);

  it("on site, the in-person check must be ticked", async () => {
    const s = await submitted();
    await expect(
      signAsParty(db, memoryStorage(), {
        submissionId: s.submissionId,
        role: "VOLUNTEER",
        verification: { kind: "in-person", actor: who("diamant"), confirmed: false },
        signature: { kind: "drawn", png },
        userAgent: null,
        ip: null,
      }),
    ).rejects.toThrow(/J'ai vérifié l'identité/);
  });
});

describe("signature, countersignature and final documents", () => {
  it("adult: the link stays open until the signature, then the countersignature completes everything", async () => {
    const s = await submitted();
    // Sent, not signed: the link still opens (signature screen only).
    expect((await openDossierLink(db, s.link.token)).ok).toBe(true);
    const storage = memoryStorage();
    const signed = await signVolunteer(s.submissionId, storage);
    expect(signed.status).toBe("SIGNED");
    expect(await openDossierLink(db, s.link.token)).toEqual({ ok: false });
    const volunteer = await db.signature.findFirstOrThrow({
      where: { submissionId: s.submissionId, signerRole: "VOLUNTEER" },
    });
    expect(volunteer).toMatchObject({ method: "DOSSIER_LINK", verifiedEmail: null });
    expect(volunteer.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(volunteer.ipHash).not.toContain("203.0.113.7");
    expect(storage.files.has(volunteer.imageKey ?? "")).toBe(true);
    expect((await signatureStatus(db, s.personId))?.waitingFor).toBe("COUNTERSIGN");

    await db.outboundMail.deleteMany({});
    const result = await countersign(db, storage, logMail(db), who("diamant"), {
      submissionId: s.submissionId,
      signature: { kind: "drawn", png },
      quality: "Responsable de l'intégration",
    });
    // Only logged: nothing left, and nothing says it did.
    expect(result).toMatchObject({ mailSent: false, mailError: MAIL_NOT_SENT });
    const sub = await db.dossierSubmission.findUniqueOrThrow({ where: { id: s.submissionId } });
    expect(sub).toMatchObject({
      status: "COMPLETE",
      countersignStartedAt: null,
      finalMailSentAt: null,
      finalMailError: null,
    });
    const event = await db.candidacyEvent.findFirstOrThrow({
      where: { candidacyId: s.candidacyId, toStage: "GAIA" },
    });
    expect(event.note).toBe("Dossier signé et contresigné.");
    expect((await db.candidacy.findUniqueOrThrow({ where: { id: s.candidacyId } })).stage).toBe(
      "GAIA",
    );

    // UL copy: 3 PDF and the proof, flattened, hashes as in the proof.
    const docs = await db.document.findMany({
      where: { submissionId: s.submissionId, archivedAt: null },
      orderBy: { kind: "asc" },
    });
    expect(docs.map((d) => [d.kind, d.copy])).toEqual([
      ["DOSSIER", "UL"],
      ["CHARTE", "UL"],
      ["APTITUDE", "UL"],
      ["OTHER", "UL"],
    ]);
    const crf = await db.signature.findFirstOrThrow({
      where: { submissionId: s.submissionId, signerRole: "CRF_REPRESENTATIVE" },
    });
    expect(crf.method).toBe("SESSION");
    const hashes = crf.documentHashes as Record<string, string>;
    for (const d of docs) {
      const bytes = new Uint8Array(storage.files.get(d.storageKey) ?? []);
      expect(sha256(bytes)).toBe(d.sha256);
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getForm().getFields()).toHaveLength(0);
      if (d.kind !== "OTHER") expect(hashes[d.fileName]).toBe(d.sha256);
      const text = await pdfText(bytes);
      if (d.kind === "CHARTE") expect(text).toContain("Responsable de l'intégration");
      if (d.kind !== "OTHER") expect(text).toContain("Signé électroniquement le");
      if (d.kind === "OTHER") {
        expect(text).toContain("Preuve de signature");
        for (const other of docs.filter((x) => x.kind !== "OTHER"))
          expect(text).toContain(other.sha256);
      }
    }
    expect(docs[0]?.fileName).toMatch(/^ÑÚÑEZ-O'BRIEN\d+_(Lilou|Łucja)_Dossier-Bénévole\.pdf$/);

    // The e-mail: 3 PDF + règlement + code de conduite (log driver: names and sizes).
    const mails = await db.outboundMail.findMany();
    expect(mails).toHaveLength(1);
    const attachments = mails[0]?.attachments as { filename: string; size: number }[];
    expect(attachments.map((a) => a.filename)).toEqual([
      docs[0]?.fileName,
      docs[1]?.fileName,
      docs[2]?.fileName,
      "Règlement du bénévolat.pdf",
      "Code de conduite (déc. 2024).pdf",
    ]);
    expect(attachments.every((a) => a.size > 1000)).toBe(true);
  }, 60_000);

  it("a dossier signed before the update keeps its content", async () => {
    const s = await submitted();
    const row = await db.dossierSubmission.findUniqueOrThrow({ where: { id: s.submissionId } });
    // As sent with version 3: all the answers no longer asked since (ADR-090, ADR-098).
    const sent = row.data as DossierDraft;
    const data = {
      ...sent,
      identity: { ...sent.identity, birthName: "Naissancefictive", usageName: "Usagefictif" },
      emergency: { ...sent.emergency, civility: "M", address: "3 rue du Parent" },
      contact: { ...sent.contact, proPhone: "0639980004", proEmail: "pro@exemple.test" },
      crf: { hasNivol: false, activities: ["Formation grand public"] },
      profile: {
        skills: [{ label: "Informatique", level: "CONFIRMED" }],
        languages: [{ label: "Anglais", level: "FLUENT" }],
        diplomas: [{ code: "PSC", label: "PSC fictif", year: "2019", issuer: "OTHER" }],
        profession: "Métierfictif",
        licenses: ["B"],
      },
    };
    await db.dossierSubmission.update({
      where: { id: s.submissionId },
      data: { data, schemaVersion: 3 },
    });
    const storage = memoryStorage();
    expect((await signVolunteer(s.submissionId, storage)).status).toBe("SIGNED");

    const facts = await loadPersonFacts(db, s.personId);
    if (!facts) throw new Error("facts");
    const review = await readDossierForReview(db, who("diamant"), s.personId, facts);
    expect(JSON.stringify(review?.rows)).toContain("Formation grand public");
    expect(JSON.stringify(review?.rows)).not.toContain("pro@exemple.test");
    await countersign(db, storage, inbox(), who("diamant"), {
      submissionId: s.submissionId,
      signature: { kind: "drawn", png },
      quality: "",
    });

    const after = await db.dossierSubmission.findUniqueOrThrow({ where: { id: s.submissionId } });
    expect(after).toMatchObject({ status: "COMPLETE", schemaVersion: 3 });
    expect(after.data).toEqual(data);
    const document = await db.document.findFirstOrThrow({
      where: { submissionId: s.submissionId, kind: "DOSSIER" },
    });
    const text = await pdfText(new Uint8Array(storage.files.get(document.storageKey) ?? []));
    expect(text).toContain("Formation grand public");
    expect(text).toContain("PSC fictif (2019)");
    for (const signed of ["Naissancefictive", "Usagefictif", "3 rue du Parent", "Métierfictif"]) {
      expect(text, signed).toContain(signed);
    }
    // They are still reported to the page.
    const keys = ["usageName", "profession", "emergency.street", "diplomas", "licenses"] as const;
    const { written } = await applyDossier(db, who("diamant"), {
      personId: s.personId,
      submissionId: s.submissionId,
      keys,
    });
    expect(written).toBe(keys.length);
    // The answers keep them, the PDF leaves the place blank (ADR-090).
    expect(text).not.toMatch(/pro@exemple\.test|39 98 00 04/);
    const { fields } = MAPPINGS.dossier({
      data: migrateDossierData(after.data, after.schemaVersion).data,
      ulName: "UL",
      ulCity: "Versailles",
      signedAt: after.signedAt,
      crf: null,
      minor: false,
    });
    expect(fields["Compétence 1 - Confirmé"]).toBe(true);
    expect(fields["Langue 1 - Courant"]).toBe(true);
    expect(fields["NIVOL - Non"]).toBe(true);
  }, 60_000);

  it("minor: the guardian signs with her own code; no countersignature before", async () => {
    const s = await submitted({ minor: true });
    const storage = memoryStorage();
    const afterVolunteer = await signVolunteer(s.submissionId, storage);
    expect(afterVolunteer).toMatchObject({ status: "SUBMITTED", next: "PARENT" });
    expect((await signatureStatus(db, s.personId))?.waitingFor).toBe("PARENT");
    await expect(
      countersign(db, storage, inbox(), who("diamant"), {
        submissionId: s.submissionId,
        signature: { kind: "drawn", png },
        quality: "",
      }),
    ).rejects.toThrow(/toutes les signatures ne sont pas réunies/);
    const done = await signAsParty(db, storage, {
      submissionId: s.submissionId,
      role: "PARENT",
      verification: { kind: "link" },
      signature: { kind: "typed", name: `Dominique Ñúñez-O'Brien${String(n)}` },
      userAgent: null,
      ip: null,
    });
    expect(done.status).toBe("SIGNED");
    const final = inbox();
    await countersign(db, storage, final, who("diamant"), {
      submissionId: s.submissionId,
      signature: { kind: "typed", name: "Maé Démo" },
      quality: "",
    });
    // Sent to the volunteer and to the guardian.
    expect(final.sent[0]?.to).toBe(`${s.email}, parent.${s.email}`);
    const charte = await db.document.findFirstOrThrow({
      where: { submissionId: s.submissionId, kind: "CHARTE" },
    });
    const text = await pdfText(new Uint8Array(storage.files.get(charte.storageKey) ?? []));
    expect(text).toContain("Dominique");
  }, 60_000);

  it("storage down: nothing is marked signed; retried later without a duplicate", async () => {
    const s = await submitted();
    const storage = memoryStorage();
    await signVolunteer(s.submissionId, storage);
    await expect(
      countersign(
        db,
        { ...storage, put: () => Promise.reject(new Error("panne (test)")) },
        inbox(),
        who("diamant"),
        {
          submissionId: s.submissionId,
          signature: { kind: "drawn", png },
          quality: "",
        },
      ),
    ).rejects.toThrow(/stockage des documents est indisponible/);
    const sub = await db.dossierSubmission.findUniqueOrThrow({ where: { id: s.submissionId } });
    expect(sub).toMatchObject({ status: "SIGNED", countersignStartedAt: null });
    expect(await db.document.count({ where: { submissionId: s.submissionId } })).toBe(0);
    expect(
      await db.signature.count({
        where: { submissionId: s.submissionId, signerRole: "CRF_REPRESENTATIVE" },
      }),
    ).toBe(0);
    await countersign(db, storage, inbox(), who("diamant"), {
      submissionId: s.submissionId,
      signature: { kind: "drawn", png },
      quality: "",
    });
    expect(await db.document.count({ where: { submissionId: s.submissionId } })).toBe(4);
  }, 60_000);

  it("e-mail down: the documents are kept, « Renvoyer l'e-mail » sends the stored copy", async () => {
    const s = await submitted();
    const storage = memoryStorage();
    await signVolunteer(s.submissionId, storage);
    const result = await countersign(db, storage, inbox({ fail: true }), who("diamant"), {
      submissionId: s.submissionId,
      signature: { kind: "drawn", png },
      quality: "",
    });
    expect(result.mailSent).toBe(false);
    const sub = await db.dossierSubmission.findUniqueOrThrow({ where: { id: s.submissionId } });
    expect(sub.status).toBe("COMPLETE");
    expect(sub.finalMailError).toMatch(/Renvoyer l'e-mail/);
    expect((await signatureStatus(db, s.personId))?.finalMailError).toBeTruthy();
    const again = inbox();
    expect(
      (await resendFinalMail(db, storage, again, who("diamant"), s.submissionId)).mailSent,
    ).toBe(true);
    expect(again.sent[0]?.attachments).toHaveLength(5);
    expect(await db.document.count({ where: { submissionId: s.submissionId } })).toBe(4);
    expect(
      (await db.dossierSubmission.findUniqueOrThrow({ where: { id: s.submissionId } }))
        .finalMailError,
    ).toBeNull();
  }, 60_000);

  it("completed while nothing leaves: sent for real once SMTP is on, and a later log changes nothing", async () => {
    const s = await submitted();
    const storage = memoryStorage();
    await signVolunteer(s.submissionId, storage);
    await countersign(db, storage, logMail(db), who("diamant"), {
      submissionId: s.submissionId,
      signature: { kind: "drawn", png },
      quality: "",
    });
    const relay = inbox();
    const at = new Date();
    expect(await resendFinalMail(db, storage, relay, who("diamant"), s.submissionId, at)).toEqual({
      mailSent: true,
      mailError: null,
    });
    expect(relay.sent).toHaveLength(1);
    expect((await signatureStatus(db, s.personId))?.finalMailSentAt).toEqual(at);

    expect(await resendFinalMail(db, storage, logMail(db), who("diamant"), s.submissionId)).toEqual(
      { mailSent: false, mailError: MAIL_NOT_SENT },
    );
    expect((await signatureStatus(db, s.personId))?.finalMailSentAt).toEqual(at);
    const trail = await db.auditLog.findMany({
      where: { entityId: s.submissionId, field: "finalMail" },
      orderBy: { at: "asc" },
    });
    expect(trail.map((e) => e.newValue)).toEqual(["renvoyé", "consigné"]);
  }, 60_000);

  it("two responsibles countersigning at once: the second is refused", async () => {
    const s = await submitted();
    const storage = memoryStorage();
    await signVolunteer(s.submissionId, storage);
    const run = (actor: Actor) =>
      countersign(db, storage, inbox(), actor, {
        submissionId: s.submissionId,
        signature: { kind: "drawn", png },
        quality: "",
      });
    const results = await Promise.allSettled([run(who("diamant")), run(who("topaze"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected");
    expect(refused?.status === "rejected" && refused.reason instanceof DomainError).toBe(true);
    expect(await db.document.count({ where: { submissionId: s.submissionId } })).toBe(4);
  }, 60_000);

  it("on-site: identity checked in person replaces the code, and is recorded", async () => {
    const s = await submitted();
    await openOnSite(db, who("diamant"), s.personId);
    await expect(
      signAsParty(db, memoryStorage(), {
        submissionId: s.submissionId,
        role: "VOLUNTEER",
        verification: { kind: "in-person", actor: who("diamant"), confirmed: false },
        signature: { kind: "drawn", png },
        userAgent: null,
        ip: null,
      }),
    ).rejects.toThrow(/J'ai vérifié l'identité/);
    const state = await signAsParty(db, memoryStorage(), {
      submissionId: s.submissionId,
      role: "VOLUNTEER",
      verification: { kind: "in-person", actor: who("diamant"), confirmed: true },
      signature: { kind: "drawn", png },
      userAgent: null,
      ip: null,
    });
    expect(state.status).toBe("SIGNED");
    const sig = await db.signature.findFirstOrThrow({ where: { submissionId: s.submissionId } });
    expect(sig).toMatchObject({ method: "IN_PERSON", verifiedById: who("diamant").userId });
  });

  it("an empty trace is refused", async () => {
    const s = await submitted();
    const { makePng } = await import("@/test/png");
    await expect(
      signAsParty(db, memoryStorage(), {
        submissionId: s.submissionId,
        role: "VOLUNTEER",
        verification: { kind: "link" },
        signature: { kind: "drawn", png: new Uint8Array(makePng(300, 100, () => false)) },
        userAgent: null,
        ip: null,
      }),
    ).rejects.toThrow(/vide/);
    expect((await signingState(db, s.submissionId)).status).toBe("SUBMITTED");
  });
});
