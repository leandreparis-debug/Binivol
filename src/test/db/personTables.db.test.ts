import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../prisma/seed/index";
import { ENUM_LABELS } from "@/lib/labels";
import { longDay } from "@/lib/todos";
import { loadActor } from "@/server/auth/loadActor";
import { logMail } from "@/server/mail/log";
import type { Actor } from "@/server/policy/types";
import { gdprExport } from "@/server/services/gdprExport";
import { purgePeople } from "@/server/services/purge";
import { memoryStorage } from "@/server/storage/memory";
import { makeMission, makePerson, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";
import { unzip } from "@/test/unzip";

/*
 * The GDPR export holds everything about a person, and the purge leaves nothing of her. The tables
 * and the columns are read from the database: a new one that nobody thought of fails here.
 */

const db = getTestDb();

/** Tables with rows about her: exported, or not, and why. */
const EXPORTED = [
  "persons",
  "person_sensitive",
  "emergency_contacts",
  "person_skills",
  "person_languages",
  "person_licenses",
  "person_declared_diplomas",
  "person_wished_activities",
  "person_annexes",
  "training_records",
  "training_wishes",
  "appointments",
  "candidacies",
  "candidacy_events",
  "mentorships",
  "follow_ups",
  "dossier_submissions",
  "dossier_attachments",
  "signatures",
  "documents",
  "todos",
  "mission_attendances",
  "person_comments",
  "trainee_tracks",
  "yearly_checks",
];
const NOT_EXPORTED: Record<string, string> = {
  dossier_links: "a fingerprint and dates of a link, no answer of hers",
  otp_challenges: "codes of the former signature, kept as fingerprints",
  notifications: "written to a responsible, made from what is exported",
  automated_messages: "the trace of an automatic e-mail, without its text",
  access_logs: "who opened her page: about the responsibles",
  audit_logs: "who changed what: values masked, about the responsibles",
};

/** Columns that are not in the export, and why. « * »: in every table. */
const LEFT_OUT: Record<string, Record<string, string>> = {
  "*": {
    updated_at: "technical",
    created_at: "technical",
    sort_order: "technical",
    position: "technical",
    storage_key: "place of the file, which is in the archive",
    image_key: "place of the drawing, which is in the signed documents",
    sha256: "technical",
    size_bytes: "technical",
    mime_type: "technical",
    file_missing: "the list of the missing files says it",
    legacy_ref: "line of the former workbook",
    legacy_import: "technical",
    legacy_drive_folder_id: "technical",
  },
  persons: { archived_at: "place in the lists", notes_updated_by_id: "names somebody else" },
  person_sensitive: {
    erasure_due_at: "technical: an erasure is owed",
    address_erased_at: "said when nothing is left (gdprExport.db.test.ts)",
    birth_erased_at: "said when nothing is left (gdprExport.db.test.ts)",
    contacts_erased_at: "said when nothing is left (gdprExport.db.test.ts)",
    b3_status: "always empty: no outcome is kept (yearlyChecksMigration.db.test.ts)",
  },
  appointments: { authorized_by: "names somebody else" },
  dossier_submissions: {
    schema_version: "technical",
    countersign_started_at: "technical",
    final_mail_sent_at: "technical",
    final_mail_error: "technical",
  },
  signatures: {
    user_agent: "proof of the signature",
    ip_hash: "proof of the signature",
    document_hashes: "proof of the signature",
    verified_email: "her address at that time, in the proof of the signature",
    typed_name: "the name of the signer, exported",
  },
  documents: { copy: "technical", version: "technical", expires_at: "technical" },
  todos: { note: "work notes of the responsibles: title and dates only (docs/rgpd.md)" },
  person_skills: { archived_at: "taken off the page", level_declared: "no: the level is empty" },
  person_languages: { archived_at: "taken off the page", level_declared: "no: the level is empty" },
  person_licenses: { archived_at: "taken off the page" },
  person_annexes: { archived_at: "taken off the page" },
  dossier_attachments: { archived_at: "technical" },
};

/** A yes or a no: found by its name in the export. */
const YES_OR_NO: Record<string, string> = {
  "persons.is_member": "adherent",
  "persons.regular_minor_supervisor": "encadrant_regulier_de_mineurs",
  "persons.is_trainer": "formateur",
  "persons.other_aasc": "autre_association_agreee",
  "persons.greeting_opt_out": "refus_des_messages_d_anniversaire",
  "person_sensitive.parental_authorization": "parentalAuthorization",
};

let topaze: Actor;
let her: { id: string; ref: string };
let day = 0;
/** A different day for each date: a value found in the export is the one of its column. */
const date = () => new Date(Date.UTC(1950, 0, 1 + 37 * (day += 1), 12));
const MARK = "Marqueur";
let marks = 0;
const text = (what: string) => `${MARK}${String((marks += 1)).padStart(3, "0")} ${what}`;
/** Rows that outlive her, without her name: tasks let go, logs under a pseudonym. */
const STAYS = ["todos", "audit_logs", "access_logs"];
const KEYS = ["temoin/document", "temoin/piece", "temoin/trace"];
const HER_NIVOL = testNivol();
/** Who ticked an item of Gaia: about the responsible, never in the export. */
const TICKED_BY = { byId: "compteFictifCoche", by: "Responsable Coche" };

type Row = Record<string, unknown>;

/** Every table of the database, as text, by row. */
async function wholeDatabase(): Promise<Map<string, string[]>> {
  const tables = await db.$queryRaw<{ name: string }[]>`
    SELECT tablename::text AS name FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`;
  const out = new Map<string, string[]>();
  for (const { name } of tables) {
    const rows = await db.$queryRawUnsafe<{ row: string }[]>(
      `SELECT to_jsonb(t)::text AS row FROM "${name}" t ORDER BY 1`,
    );
    out.set(
      name,
      rows.map((r) => r.row),
    );
  }
  return out;
}

/** The tables whose rows belong to a person: by a foreign key, in cascade, or by her identifier. */
async function tablesAboutPeople(): Promise<string[]> {
  const links = await db.$queryRaw<{ child: string; parent: string; rule: string }[]>`
    SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent,
           confdeltype::text AS rule
    FROM pg_constraint WHERE contype = 'f'`;
  const named = await db.$queryRaw<{ name: string }[]>`
    SELECT DISTINCT table_name::text AS name FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_name ~ '(^|_)(person|mentee|mentor|entity|subject|volunteer|candidate)_(id|ref)$'`;
  const found = new Set(["persons", ...named.map((t) => t.name)]);
  for (let before = 0; before !== found.size;) {
    before = found.size;
    for (const { child, parent, rule } of links)
      if (parent === "persons" || (found.has(parent) && rule === "c")) found.add(child);
  }
  return [...found].sort();
}

/** Her rows in a table. */
async function rowsAbout(table: string): Promise<Row[]> {
  const parents: Record<string, string> = {
    persons: "t.id = $1",
    mentorships: "t.mentee_id = $1 OR t.mentor_id = $1",
    candidacy_events: "t.candidacy_id IN (SELECT id FROM candidacies WHERE person_id = $1)",
    audit_logs: "t.entity_id = $1",
  };
  const ofDossier = ["dossier_attachments", "signatures", "otp_challenges"];
  const where = ofDossier.includes(table)
    ? "t.submission_id IN (SELECT id FROM dossier_submissions WHERE person_id = $1)"
    : (parents[table] ?? "t.person_id = $1");
  const rows = await db.$queryRawUnsafe<{ row: Row }[]>(
    `SELECT to_jsonb(t) AS row FROM "${table}" t WHERE ${where}`,
    her.id,
  );
  return rows.map((r) => r.row);
}

/** One person with something in every table, and in every field that holds a text or a date. */
async function someoneWithEverything() {
  const responsible = topaze.userId;
  const pse = await db.referenceItem.findFirstOrThrow({ where: { code: "PSE" } });
  const role = await db.referenceItem.findFirstOrThrow({ where: { kind: "FUNCTION" } });
  const mentor = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
  const person = await makePerson(db, {
    nivol: HER_NIVOL,
    civility: "MME",
    firstName: text("prenom"),
    lastName: text("nom"),
    birthName: text("naissance"),
    usageName: text("usage"),
    email: "temoin.perso@exemple.test",
    phone: "0639980101",
    proEmail: "temoin.pro@exemple.test",
    proPhone: "0639980102",
    crfEmail: "temoin.crf@exemple.test",
    status: "LEFT",
    entryDate: date(),
    leftAt: date(),
    leftReason: "MOVED",
    leftComment: text("depart"),
    aptitude: "FIT",
    aptitudeDate: date(),
    otherAasc: true,
    isTrainer: true,
    profession: text("profession"),
    sector: text("secteur"),
    company: text("entreprise"),
    notes: text("notes"),
    notesUpdatedAt: date(),
    pausedAt: date(),
    pauseUntil: date(),
    pauseReason: text("pause"),
    purgeEligibleAt: date(),
  });
  her = { id: person.id, ref: person.ref };
  const personId = person.id;
  await db.personSensitive.create({
    data: {
      personId,
      birthDate: date(),
      birthCity: text("ville de naissance"),
      birthDepartment: text("departement"),
      birthCountry: text("pays de naissance"),
      street: text("rue"),
      addressComplement: text("complement"),
      postalCode: "78199",
      city: text("ville"),
      country: text("pays"),
      b3CheckedAt: date(),
      parentalAuthorization: true,
      parentalAuthorizationDate: date(),
      addressErasedAt: date(),
      birthErasedAt: date(),
      contactsErasedAt: date(),
    },
  });
  await db.emergencyContact.create({
    data: {
      personId,
      civility: "M",
      lastName: text("contact nom"),
      firstName: text("contact prenom"),
      relationship: text("lien"),
      street: text("contact rue"),
      postalCode: "78198",
      city: text("contact ville"),
      country: text("contact pays"),
      phone1: "0639980103",
      phone2: "0639980104",
      email: "temoin.contact@exemple.test",
    },
  });
  await db.personSkill.create({ data: { personId, label: text("competence"), level: "EXPERT" } });
  await db.personLanguage.create({ data: { personId, label: text("langue"), level: "FLUENT" } });
  await db.personLicense.create({ data: { personId, category: text("permis") } });
  await db.personDeclaredDiploma.create({
    data: { personId, label: text("diplome"), code: text("code"), year: 1987, issuer: "CRF" },
  });
  await db.personWishedActivity.create({ data: { personId, label: text("activite") } });
  await db.personAnnex.create({
    data: { personId, code: text("annexe"), label: text("annexe libelle"), validUntil: date() },
  });
  await db.trainingRecord.create({
    data: {
      personId,
      referenceId: pse.id,
      date: date(),
      result: "PASSED",
      place: text("lieu"),
      pegassUrl: `https://pegass.exemple.test/${text("lien")}`,
      comment: text("commentaire de formation"),
      expiresAt: date(),
      cancelledAt: date(),
      cancelledById: responsible,
      cancelReason: text("formation annulee"),
    },
  });
  await db.trainingWish.create({
    data: { personId, referenceId: pse.id, comment: text("souhait"), priority: 1 },
  });
  await db.appointment.create({
    data: {
      personId,
      referenceId: role.id,
      startDate: date(),
      endDate: date(),
      authorizedBy: "Une autre personne fictive",
      decisionRef: text("decision"),
      comment: text("nomination"),
      cancelledAt: date(),
      cancelledById: responsible,
      cancelReason: text("nomination annulee"),
    },
  });
  await db.candidacy.create({
    data: {
      personId,
      stage: "ABANDONED",
      source: text("origine"),
      interest: text("interet"),
      firstContactAt: date(),
      nextAction: text("suite"),
      followUpAt: date(),
      meetingAt: date(),
      abandonReason: "OTHER",
      abandonNote: text("abandon"),
      notes: text("candidature"),
      closedAt: date(),
      gaiaChecklist: { [text("gaia")]: { at: "2026-11-02T09:00:00.000Z", ...TICKED_BY } },
      events: {
        create: { at: date(), fromStage: "GAIA", toStage: "ABANDONED", note: text("passage") },
      },
    },
  });
  await db.mentorship.create({
    data: {
      menteeId: personId,
      mentorId: mentor.id,
      startDate: date(),
      endDate: date(),
      note: text("parrainage"),
    },
  });
  await db.followUp.create({
    data: {
      personId,
      kind: "ANNUAL",
      scheduledAt: date(),
      doneAt: date(),
      conductedById: responsible,
      summary: text("point"),
      nextDate: date(),
      cancelledAt: date(),
      cancelledById: responsible,
      cancelReason: text("point annule"),
    },
  });
  const link = await db.dossierLink.create({
    data: { personId, tokenHash: "f".repeat(64), expiresAt: date() },
  });
  const file = { mimeType: "application/pdf", sizeBytes: 4, sha256: "a".repeat(64) };
  const dossier = await db.dossierSubmission.create({
    data: {
      personId,
      linkId: link.id,
      status: "COMPLETE",
      data: { identity: { birthCity: text("dossier") } },
      submittedAt: date(),
      signedAt: date(),
      completedAt: date(),
      attachments: {
        create: { ...file, kind: "OTHER", storageKey: "temoin/piece", fileName: text("piece.pdf") },
      },
    },
  });
  const code = await db.otpChallenge.create({
    data: {
      submissionId: dossier.id,
      codeHash: "c".repeat(64),
      email: "temoin.code@exemple.test",
      expiresAt: date(),
    },
  });
  await db.signature.create({
    data: {
      submissionId: dossier.id,
      signerRole: "VOLUNTEER",
      signerName: text("signataire"),
      signerQuality: text("qualite"),
      imageKey: "temoin/trace",
      typedName: text("nom ecrit"),
      method: "OTP_EMAIL",
      verifiedEmail: "temoin.signature@exemple.test",
      signedAt: date(),
      otpChallengeId: code.id,
      userAgent: text("navigateur"),
    },
  });
  await db.document.create({
    data: {
      ...file,
      personId,
      kind: "OTHER",
      storageKey: "temoin/document",
      fileName: text("document.pdf"),
      archivedAt: date(),
    },
  });
  await db.todo.create({
    data: {
      ownerId: responsible,
      personId,
      title: "Tâche fictive liée",
      dueDate: date(),
      completedAt: date(),
      completedById: responsible,
      archivedAt: date(),
      assignees: { create: { userId: responsible } },
    },
  });
  const mission = await makeMission(db);
  await db.missionAttendance.create({
    data: {
      missionId: mission.id,
      personId,
      state: "PRESENT",
      startTime: "10:11",
      endTime: "11:28",
      minutes: 77,
      removedAt: date(),
      removedById: responsible,
    },
  });
  await db.personComment.create({
    data: {
      personId,
      authorId: responsible,
      body: text("journal"),
      createdAt: date(),
      archivedAt: date(),
      archivedById: responsible,
    },
  });
  await db.traineeTrack.create({
    data: {
      personId,
      startedOn: date(),
      gearPlannedOn: date(),
      gearDoneOn: date(),
      endedOn: date(),
      endReason: "LEFT",
    },
  });
  await db.yearlyCheck.create({
    data: {
      personId,
      kind: "DRIVING",
      year: 1961,
      checkedOn: date(),
      checkedById: responsible,
      cancelledAt: date(),
      cancelledById: responsible,
    },
  });
  await db.notification.create({
    data: {
      userId: responsible,
      personId,
      title: `${person.firstName} ${person.lastName} : point de suivi à faire`,
      dedupeKey: `FOLLOWUP_DUE:${personId}`,
    },
  });
  await db.automatedMessage.create({
    data: { dedupeKey: `GREETING:${personId}`, kind: "BIRTHDAY", status: "SENT", personId },
  });
  await db.auditLog.create({
    data: {
      actorId: responsible,
      actorLabel: "Responsable fictif",
      action: "UPDATE",
      entity: "Person",
      entityId: personId,
      field: "lastName",
      oldValue: person.lastName,
    },
  });
  await db.accessLog.create({
    data: { userId: responsible, personId, scope: "SENSITIVE_VIEW", context: "fiche" },
  });
}

beforeAll(async () => {
  await seedDemo(db);
  const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("topaze") } });
  const loaded = await loadActor(db, user.id);
  if (!loaded) throw new Error("compte TOPAZE");
  topaze = loaded;
  await someoneWithEverything();
}, 180_000);

describe("one person with something in every table", () => {
  it("no table about people is unknown to the export, and she has a row in each", async () => {
    expect(await tablesAboutPeople()).toEqual([...EXPORTED, ...Object.keys(NOT_EXPORTED)].sort());
    for (const table of [...EXPORTED, ...Object.keys(NOT_EXPORTED)])
      expect((await rowsAbout(table)).length, table).toBeGreaterThan(0);
  });

  it("the export holds every column, or the reason why it does not", async () => {
    const storage = memoryStorage();
    await storage.put("temoin/document", Buffer.from("%PDF"), "application/pdf");
    const { zip } = await gdprExport(db, storage, topaze, her.id);
    const files = unzip(zip);
    const json = files.get("donnees.json")?.toString("utf8") ?? "";
    expect(JSON.parse(json)).toMatchObject({ fichiers_absents: [] });
    expect([...files.keys()].filter((f) => f.startsWith("documents/"))).toHaveLength(1);

    for (const value of Object.values(TICKED_BY)) expect(json).not.toContain(value);

    const labels = Object.values(ENUM_LABELS).flatMap((l) => Object.entries(l));
    const shown = (value: unknown): boolean => {
      if (typeof value === "string") {
        const iso = /^\d{4}-\d{2}-\d{2}(?=$|T)/.exec(value)?.[0];
        const quoted = JSON.stringify(iso ?? value).slice(1, -1);
        return (
          json.includes(quoted) ||
          (iso !== undefined && json.includes(longDay(iso))) ||
          labels.some(([k, l]) => k === value && json.includes(`"${l}"`))
        );
      }
      if (typeof value === "object" && value !== null)
        return Object.entries(value).every(
          ([k, v]) =>
            (k in TICKED_BY && !shown(v)) || (shown(v) && (!k.startsWith(MARK) || shown(k))),
        );
      return json.includes(String(value));
    };
    const forgotten: string[] = [];
    for (const table of EXPORTED)
      for (const row of await rowsAbout(table))
        for (const [column, value] of Object.entries(row)) {
          if (column === "id" || column.endsWith("_id")) continue;
          if (LEFT_OUT["*"]?.[column] ?? LEFT_OUT[table]?.[column]) continue;
          const field = `${table}.${column}`;
          if (value === null) forgotten.push(`${field} : vide dans ce test`);
          else if (typeof value === "boolean") {
            if (!json.includes(`"${YES_OR_NO[field] ?? field}":`)) forgotten.push(field);
          } else if (!shown(value)) forgotten.push(field);
        }
    expect(forgotten).toEqual([]);
  });

  it("the purge leaves nothing of her anywhere, files included, and changes nobody else", async () => {
    // A family address: the e-mail may be the other person's, it stays.
    const family = "famille.fictive@exemple.test";
    await db.person.update({ where: { id: her.id }, data: { proEmail: family } });
    await makePerson(db, { email: family.toUpperCase() });
    for (const to of [
      "Temoin.Perso@exemple.test, parent.fictif@exemple.test",
      "temoin.signature@exemple.test",
      family,
      topaze.email,
    ])
      await logMail(db).send({ to, subject: "Bonjour", text: "Bonjour", html: "<p>Bonjour</p>" });
    await db.importRun.create({
      data: {
        actorLabel: "CLI",
        dryRun: false,
        fileName: "classeur-fictif.xlsx",
        fileSize: 1,
        fileSha256: "e".repeat(64),
        report: { issues: [{ key: HER_NIVOL, message: `NIVOL ${HER_NIVOL} en double` }] },
      },
    });
    const ids = [her.id, her.ref, HER_NIVOL, MARK, "temoin.", "Temoin."];
    for (const table of [...EXPORTED, ...Object.keys(NOT_EXPORTED)])
      for (const row of await rowsAbout(table))
        if (!STAYS.includes(table)) ids.push(String(row.id));
    const about = (row: string) => ids.some((id) => row.includes(id));
    const before = await wholeDatabase();

    const storage = memoryStorage();
    const deleted: string[] = [];
    const outcome = await purgePeople(
      db,
      { ...storage, delete: (key) => Promise.resolve(void deleted.push(key)) },
      topaze,
      { personIds: [her.id] },
    );
    expect(outcome).toEqual({ purged: 1, orphans: 0 });
    expect(deleted.sort()).toEqual([...KEYS].sort());

    const after = await wholeDatabase();
    const left = [...after].flatMap(([table, rows]) =>
      rows.filter((row) => about(row) || KEYS.some((key) => row.includes(key))).map(() => table),
    );
    expect(left).toEqual([]);
    // The parent's address is in no dossier here: nobody can say that it is hers alone.
    expect(
      await db.outboundMail.findMany({ where: { to: { contains: "parent.fictif" } } }),
    ).toEqual([expect.objectContaining({ to: "effacé, parent.fictif@exemple.test" })]);
    // The others, row by row: the same, but for the task that stays and the trace that is added.
    for (const [table, rows] of before) {
      const others = rows.filter((row) => !about(row));
      const now = new Set(after.get(table));
      expect(
        others.filter((row) => !now.has(row)),
        table,
      ).toEqual([]);
    }
  });
});
