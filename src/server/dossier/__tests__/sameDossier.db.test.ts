import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addDossierAttachmentAction,
  removeDossierAttachmentAction,
  saveDossierAction,
  signDossierAction,
  submitDossierAction,
} from "@/app/(public)/dossier/actions";
import type { DossierDraft } from "@/lib/dossierSchema";
import { sealDossierSession } from "@/server/dossier/session";
import { addAttachment, loadDraft } from "@/server/dossier/store";
import type { Actor } from "@/server/policy/types";
import { createDossierLink } from "@/server/services/dossiers";
import { memoryStorage } from "@/server/storage/memory";
import { makePerson } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";
import { loadActor } from "@/server/auth/loadActor";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";

/** One phone, one dossier cookie, several tabs: the page says which dossier it shows. */
const jar = vi.hoisted(() => ({ value: "", set: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({ get: () => (jar.value ? { value: jar.value } : undefined), set: jar.set }),
  headers: () => Promise.resolve(new Headers()),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<object>()),
  getDb: () => getTestDb(),
}));
vi.mock("@/server/storage", async (original) => ({
  ...(await original<object>()),
  getStorage: () => memoryStorage(),
}));

const OTHER = {
  ok: false,
  code: "DOSSIER_SESSION_EXPIRED",
  error: "Un autre dossier est ouvert sur ce téléphone. Rouvre ton lien.",
};
const db = getTestDb();
let diamant: Actor;

const complete = (firstName: string): DossierDraft => ({
  identity: {
    civility: "MME",
    lastName: "Fictive",
    firstName,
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
});

/** A candidate with an open link: her dossier, and what opening the link does to the phone. */
async function candidate() {
  const { id: personId } = await makePerson(db, { status: "CANDIDATE" });
  const { linkId } = await createDossierLink(db, diamant, { personId });
  const draft = await loadDraft(db, personId);
  if (!draft) throw new Error("draft");
  return {
    submissionId: draft.submissionId,
    openLink: () => {
      jar.value = sealDossierSession(linkId);
    },
    row: () => db.dossierSubmission.findUniqueOrThrow({ where: { id: draft.submissionId } }),
  };
}
const send = (submissionId: string, firstName: string) =>
  submitDossierAction({ submissionId, data: complete(firstName) });
function signature(submissionId: string, name: string) {
  const form = new FormData();
  form.set("submissionId", submissionId);
  form.set("role", "VOLUNTEER");
  form.set("confirmed", "0");
  form.set("kind", "typed");
  form.set("typedName", name);
  return form;
}

beforeAll(async () => {
  await seedDemo(db, { today: new Date("2026-11-06T00:00:00Z") });
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("diamant") } });
  const actor = await loadActor(db, user.id);
  if (!actor) throw new Error("diamant");
  diamant = actor;
}, 180_000);
beforeEach(() => {
  jar.value = "";
  jar.set.mockClear();
});

describe("two dossiers on one phone", () => {
  it("the tab of the first never saves in the second, nor sends or changes its files", async () => {
    const [a, b] = [await candidate(), await candidate()];
    a.openLink();
    expect(
      await saveDossierAction({ submissionId: a.submissionId, data: complete("Aya") }),
    ).toMatchObject({ ok: true });
    b.openLink();
    const file = await addAttachment(db, memoryStorage(), {
      submissionId: b.submissionId,
      kind: "PARENTAL_AUTH",
      fileName: "autorisation.pdf",
      bytes: new Uint8Array(Buffer.from("%PDF-1.7\n% fictif\n%%EOF\n")),
    });
    const before = await b.row();
    jar.set.mockClear();

    const upload = new FormData();
    upload.set("submissionId", a.submissionId);
    upload.set("kind", "PARENTAL_AUTH");
    upload.set("file", new File(["%PDF-1.7\n%%EOF\n"], "a.pdf"));
    const submissionId = a.submissionId;
    expect(await saveDossierAction({ submissionId, data: complete("Aya") })).toEqual(OTHER);
    expect(await send(submissionId, "Aya")).toEqual(OTHER);
    expect(await addDossierAttachmentAction(upload)).toEqual(OTHER);
    expect(await removeDossierAttachmentAction({ submissionId, attachmentId: file.id })).toEqual(
      OTHER,
    );

    expect(await b.row()).toEqual(before);
    expect(
      await db.dossierAttachment.count({
        where: { submissionId: b.submissionId, archivedAt: null },
      }),
    ).toBe(1);
    // A renewed cookie would render the page again, on the other dossier: what is typed is kept.
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("the tab of the first never signs the second", async () => {
    const [a, b] = [await candidate(), await candidate()];
    for (const c of [a, b]) {
      c.openLink();
      expect(await send(c.submissionId, "Lilou")).toEqual({ ok: true, data: { submitted: true } });
    }
    expect(await signDossierAction(signature(a.submissionId, "Lilou Fictive"))).toEqual(OTHER);
    expect(await db.signature.count({ where: { submissionId: b.submissionId } })).toBe(0);

    expect(await signDossierAction(signature(b.submissionId, "Lilou Fictive"))).toMatchObject({
      ok: true,
    });
    // The second is over: the first tab is not told that its own dossier is signed.
    expect(await signDossierAction(signature(a.submissionId, "Lilou Fictive"))).toEqual(OTHER);
    a.openLink();
    expect(await signDossierAction(signature(a.submissionId, "Lilou Fictive"))).toMatchObject({
      ok: true,
    });
  });

  it("the same dossier, already sent from another tab, keeps its own message", async () => {
    const a = await candidate();
    a.openLink();
    await send(a.submissionId, "Aya");
    expect(
      await saveDossierAction({ submissionId: a.submissionId, data: complete("Aya") }),
    ).toMatchObject({
      ok: false,
      code: "DOSSIER_SENT",
      error: expect.stringContaining("déjà été envoyé") as string,
    });
  });

  it("without a session, the expired message stays", async () => {
    const a = await candidate();
    const result = await saveDossierAction({ submissionId: a.submissionId, data: {} });
    expect(result).toMatchObject({
      code: "DOSSIER_SESSION_EXPIRED",
      error: expect.stringContaining("session a expiré") as string,
    });
  });
});
