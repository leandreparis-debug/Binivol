import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  addOnSiteAttachmentAction,
  removeOnSiteAttachmentAction,
  saveOnSiteDossierAction,
  signOnSiteAction,
  submitOnSiteDossierAction,
} from "@/app/(app)/benevoles/[ref]/dossierActions";
import type { DossierDraft } from "@/lib/dossierSchema";
import { loadActor } from "@/server/auth/loadActor";
import { addAttachment, loadDraft } from "@/server/dossier/store";
import type { Actor } from "@/server/policy/types";
import { openOnSite } from "@/server/services/dossiers";
import { memoryStorage } from "@/server/storage/memory";
import { makePerson } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";

/** On site, the page names the dossier it shows: an old page never writes in another one. */
const session = vi.hoisted((): { actor?: unknown } => ({}));
vi.mock("@/server/auth/actor", () => ({ getActor: () => Promise.resolve(session.actor) }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<object>()),
  getDb: () => getTestDb(),
}));
vi.mock("@/server/storage", async (original) => ({
  ...(await original<object>()),
  getStorage: () => memoryStorage(),
}));

const CLOSED = {
  ok: false,
  code: "DOSSIER_SESSION_EXPIRED",
  error:
    "Le mode sur place n'est plus ouvert pour cette personne. Rouvre-le depuis « Arrivée », dans l'onglet Dossier.",
};
const db = getTestDb();
let diamant: Actor;

const complete: DossierDraft = {
  identity: {
    civility: "MME",
    lastName: "Fictive",
    firstName: "Lilou",
    birthDate: "1995-04-12",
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
  emergency: {
    lastName: "Fictif",
    firstName: "Paul",
    relationship: "Père",
    phone1: "06 39 98 43 21",
  },
  profile: { hasLicense: false },
  consent: { rgpd: true },
};

async function candidate() {
  const { id: personId } = await makePerson(db, { status: "CANDIDATE" });
  await openOnSite(db, diamant, personId);
  const draft = await loadDraft(db, personId);
  if (!draft) throw new Error("draft");
  const { submissionId } = draft;
  return {
    personId,
    submissionId,
    row: () => db.dossierSubmission.findUniqueOrThrow({ where: { id: submissionId } }),
  };
}

function signature(personId: string, submissionId: string) {
  const form = new FormData();
  form.set("personId", personId);
  form.set("submissionId", submissionId);
  form.set("role", "VOLUNTEER");
  form.set("confirmed", "1");
  form.set("kind", "typed");
  form.set("typedName", "Lilou Fictive");
  return form;
}

beforeAll(async () => {
  await seedDemo(db, { today: new Date("2026-11-06T00:00:00Z") });
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("diamant") } });
  const actor = await loadActor(db, user.id);
  if (!actor) throw new Error("diamant");
  diamant = actor;
  session.actor = actor;
}, 180_000);

describe("the dossier named by an on-site page", () => {
  it("another one than the open dossier: nothing is saved, sent nor changed", async () => {
    const [a, b] = [await candidate(), await candidate()];
    const file = await addAttachment(db, memoryStorage(), {
      submissionId: b.submissionId,
      kind: "PARENTAL_AUTH",
      fileName: "autorisation.pdf",
      bytes: new Uint8Array(Buffer.from("%PDF-1.7\n% fictif\n%%EOF\n")),
    });
    const before = await b.row();
    const old = { personId: b.personId, submissionId: a.submissionId };
    const upload = new FormData();
    upload.set("personId", old.personId);
    upload.set("submissionId", old.submissionId);
    upload.set("kind", "PARENTAL_AUTH");
    upload.set("file", new File(["%PDF-1.7\n%%EOF\n"], "a.pdf"));

    expect(await saveOnSiteDossierAction({ ...old, data: complete })).toEqual(CLOSED);
    expect(await submitOnSiteDossierAction({ ...old, data: complete })).toEqual(CLOSED);
    expect(await addOnSiteAttachmentAction(upload)).toEqual(CLOSED);
    expect(await removeOnSiteAttachmentAction({ ...old, attachmentId: file.id })).toEqual(CLOSED);
    expect(await b.row()).toEqual(before);
    const kept = { submissionId: b.submissionId, archivedAt: null };
    expect(await db.dossierAttachment.count({ where: kept })).toBe(1);
  });

  it("the open one is sent once, then signed; an old page signs nothing", async () => {
    const [a, b] = [await candidate(), await candidate()];
    const own = { personId: b.personId, submissionId: b.submissionId };
    const sent = { ok: true, data: { submitted: true } };
    expect(await submitOnSiteDossierAction({ ...own, data: complete })).toEqual(sent);
    // The answer was lost: the retry says so, with its own code.
    expect(await submitOnSiteDossierAction({ ...own, data: complete })).toMatchObject({
      code: "DOSSIER_SENT",
      error: expect.stringContaining("déjà été envoyé") as string,
    });

    expect(await signOnSiteAction(signature(b.personId, a.submissionId))).toMatchObject({
      ok: false,
      code: "SIGNATURE_STATE",
    });
    expect(await db.signature.count({ where: { submissionId: b.submissionId } })).toBe(0);
    expect(await signOnSiteAction(signature(b.personId, b.submissionId))).toMatchObject({
      ok: true,
    });
  });

  it("signed twice at once: one signature, and an answer in words for the second", async () => {
    const { personId, submissionId } = await candidate();
    await submitOnSiteDossierAction({ personId, submissionId, data: complete });
    const answers = await Promise.all([
      signOnSiteAction(signature(personId, submissionId)),
      signOnSiteAction(signature(personId, submissionId)),
    ]);
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.find((a) => !a.ok)).toMatchObject({ code: "SIGNATURE_STATE" });
    expect(await db.signature.count({ where: { submissionId } })).toBe(1);
  });
});
