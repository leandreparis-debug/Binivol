import { finalizeSchema, newCandidateSchema, stageChangeSchema } from "@/lib/candidacyForms";
import type { DossierDraft } from "@/lib/dossierSchema";
import { countersign, signAsParty } from "@/server/dossier/signing";
import { loadDraft, saveDraft, submitDraft } from "@/server/dossier/store";
import type { Db } from "@/server/db";
import type { MailMessage, MailService } from "@/server/mail/types";
import { loadPersonFacts } from "@/server/policy/facts";
import type { Actor, PersonFacts } from "@/server/policy/types";
import { changeStage, createCandidate, finalizeCandidacy } from "@/server/services/candidacies";
import { createDossierLink } from "@/server/services/dossiers";
import type { StorageService } from "@/server/storage";
import { fakeSignature } from "@/test/png";

/** Whole arrivals, through the real services: candidate, dossier signed, « Création Gaia ». Fictional data. */

const png = new Uint8Array(fakeSignature());
let counter = 0;

/** A fictional NIVOL, never given twice in a file. */
export function arrivalNivol(): string {
  counter += 1;
  return `${String(80000000000 + counter * 7919)}G`;
}

/** Keeps the messages; `smtp` counts as really sent. */
export function inbox(driver: "log" | "smtp" = "log"): MailService & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    driver,
    sent,
    send(message) {
      sent.push(message);
      return Promise.resolve();
    },
  };
}

export interface Arrival {
  personId: string;
  candidacyId: string;
}

export const PARENT_EMAIL = "parent.fictif@exemple.test";

function answers(lastName: string, email: string, birthDate: string, minor: boolean): DossierDraft {
  return {
    identity: {
      civility: "MME",
      lastName,
      firstName: "Lina",
      birthDate,
      birthCity: "Naissanceville",
      birthDepartment: "78",
      birthCountry: "France",
    },
    contact: {
      street: "12 allée des Essais",
      addressComplement: "Bâtiment Fictif",
      postalCode: "78000",
      city: "Villefictive",
      country: "France",
      phone: "06 39 98 12 34",
      email,
    },
    crf: { alreadyVolunteer: false, hasNivol: false, hasCrfEmail: false, activities: [] },
    emergency: {
      lastName: "Fictif",
      firstName: "Paul",
      relationship: "Père",
      phone1: "0639984321",
    },
    ...(minor
      ? {
          guardian: {
            lastName: "Fictif",
            firstName: "Dominique",
            quality: "Père",
            phone: "0639984322",
            email: PARENT_EMAIL,
          },
        }
      : {}),
    profile: { hasLicense: false },
    consent: { rgpd: true },
  };
}

const move = (
  db: Db,
  actor: Actor,
  candidacyId: string,
  expectedStage: string,
  toStage: string,
  more: { abandonReason?: "OTHER" } = {},
) =>
  changeStage(db, actor, stageChangeSchema.parse({ candidacyId, expectedStage, toStage, ...more }));

export async function newCandidate(db: Db, actor: Actor): Promise<Arrival & { email: string }> {
  counter += 1;
  const email = `arrivee${String(counter)}@exemple.test`;
  const out = await createCandidate(
    db,
    actor,
    newCandidateSchema.parse({ firstName: "Lina", lastName: `Arrivée${String(counter)}`, email }),
  );
  if (out.status !== "created") throw new Error("duplicate");
  return { personId: out.personId, candidacyId: out.candidacyId, email };
}

/** On paper: at « Création Gaia » without an online dossier. */
export async function paperAtGaia(db: Db, actor: Actor): Promise<Arrival> {
  const arrival = await newCandidate(db, actor);
  await toGaia(db, actor, arrival.candidacyId);
  return arrival;
}

/** From the first contact to « Création Gaia ». */
export async function toGaia(db: Db, actor: Actor, candidacyId: string): Promise<void> {
  await move(db, actor, candidacyId, "FIRST_CONTACT", "CONFIRMED");
  await move(db, actor, candidacyId, "CONFIRMED", "FILE");
  await move(db, actor, candidacyId, "FILE", "GAIA");
}

export const abandon = (db: Db, actor: Actor, candidacyId: string, from: string) =>
  move(db, actor, candidacyId, from, "ABANDONED", { abandonReason: "OTHER" });

/** Sends a dossier and gathers the signatures of the volunteer (and the parent): to countersign. */
export async function signedDossier(
  db: Db,
  storage: StorageService,
  actor: Actor,
  personId: string,
  options: { birthDate: string; minor?: boolean; submittedAt?: Date },
): Promise<string> {
  const person = await db.person.findUniqueOrThrow({ where: { id: personId } });
  await createDossierLink(db, actor, { personId });
  const draft = await loadDraft(db, personId);
  if (!draft) throw new Error("draft");
  const { submissionId } = draft;
  await saveDraft(
    db,
    submissionId,
    answers(person.lastName, person.email ?? "", options.birthDate, options.minor ?? false),
  );
  const submitted = await submitDraft(db, {
    submissionId,
    now: options.submittedAt ?? new Date(),
    structure: "Unité locale de Versailles",
  });
  if (!submitted.ok) throw new Error(submitted.issues.map((i) => i.field).join(", "));
  for (const role of options.minor ? (["VOLUNTEER", "PARENT"] as const) : (["VOLUNTEER"] as const))
    await signAsParty(db, storage, {
      submissionId,
      role,
      verification: { kind: "link" },
      signature: { kind: "drawn", png },
      userAgent: "Vitest (fictif)",
      ip: "203.0.113.7",
    });
  return submissionId;
}

export const countersignDossier = (
  db: Db,
  storage: StorageService,
  actor: Actor,
  submissionId: string,
  mail: MailService = inbox(),
) =>
  countersign(db, storage, mail, actor, {
    submissionId,
    signature: { kind: "drawn", png },
    quality: "DIAMANT",
  });

/** Dossier signed and countersigned: at « Création Gaia », documents stored. */
export async function signedAtGaia(
  db: Db,
  storage: StorageService,
  actor: Actor,
  options: { birthDate: string; minor?: boolean; submittedAt?: Date },
): Promise<Arrival & { submissionId: string }> {
  const arrival = await newCandidate(db, actor);
  await move(db, actor, arrival.candidacyId, "FIRST_CONTACT", "CONFIRMED");
  const submissionId = await signedDossier(db, storage, actor, arrival.personId, options);
  await countersignDossier(db, storage, actor, submissionId);
  return { ...arrival, submissionId };
}

export const finalizeArrival = (
  db: Db,
  actor: Actor,
  candidacyId: string,
  nivol: string,
  announced?: string,
) =>
  finalizeCandidacy(
    db,
    actor,
    finalizeSchema.parse({ candidacyId, nivol, crfEmail: "", entryDate: "2026-11-06", announced }),
  );

export async function factsOf(db: Db, personId: string): Promise<PersonFacts> {
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw new Error("facts");
  return facts;
}
