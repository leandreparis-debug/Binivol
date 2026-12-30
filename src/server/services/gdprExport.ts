import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { GDPR_PRIVATE_TODOS_NOTICE, todosForGdprExport } from "./todos";
import { formatDate, formatDateTime, formatLongDate, toParisDay } from "@/lib/dates";
import { parseCheckedStates } from "@/lib/gaia";
import {
  ABANDON_REASON_LABELS,
  APTITUDE_LABELS,
  CANDIDACY_STAGE_LABELS,
  DECLARED_DIPLOMA_ISSUER_LABELS,
  DOCUMENT_KIND_LABELS,
  FOLLOW_UP_KIND_LABELS,
  MISSION_ATTENDANCE_STATE_LABELS,
  MISSION_ROLE_LABELS,
  MISSION_TYPE_LABELS,
  PERSON_STATUS_LABELS,
  TRAINEE_END_REASON_LABELS,
  TRAINING_RESULT_LABELS,
  YEARLY_CHECK_LABELS,
  yearlyCheckLabel,
} from "@/lib/labels";
import { missionRoleLabel, roleReferenceSelect } from "../missionRoles";
import { organizerText } from "@/lib/missions";
import { declaredLevel } from "./personProfile";
import type { DbOrTx } from "../db";
import { dossiersForGdprExport } from "../dossier/store";
import { ADDRESS_FIELDS, BIRTH_FIELDS } from "../erasure";
import { DomainError } from "../errors";
import { authorize } from "../policy/can";
import { loadPersonFacts } from "../policy/facts";
import type { Actor } from "../policy/types";
import { listPersonDocuments, readDocument, readPersonSensitive } from "../sensitive";
import type { StorageService } from "../storage/types";
import { createZip, type ZipEntry } from "../zip";

/**
 * Export of all the data of a person (step 14, right of access and
 * portability, `person.gdprExport`): a ZIP with `donnees.json` (everything,
 * sensitive data included, structured and commented), `resume.pdf` (readable,
 * in French) and her stored documents. The private tasks of the other
 * responsibles are left out, and the export always says so. Every read is journaled (« export
 * RGPD »). Without a storage (demo), the archive lists the missing files.
 */

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** What was cancelled stays data about her: when, and why. */
const cancelled = (row: { cancelledAt: Date | null; cancelReason: string | null }) => ({
  annulee: row.cancelledAt !== null,
  annulee_le: row.cancelledAt ? iso(toParisDay(row.cancelledAt)) : null,
  motif_d_annulation: row.cancelReason,
});

/**
 * Keeps what the standard PDF font can draw (Latin-1 and common French punctuation). A control
 * character (tab, line break…) becomes a space: pdf-lib throws on it, and the export would fail.
 */
function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, " ").replace(/[^\u0000-ÿŒœ€‘’“”…–]/g, "?");
}

async function summaryPdf(title: string, sections: { heading: string; lines: string[] }[]) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(printable(title));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const margin = 50;
  let page: PDFPage = pdf.addPage([595, 842]);
  let y = 842 - margin;
  const write = (text: string, f: PDFFont, size: number) => {
    // Naive wrapping on spaces.
    const words = printable(text).split(" ");
    let line = "";
    const flush = () => {
      if (y < margin + size) {
        page = pdf.addPage([595, 842]);
        y = 842 - margin;
      }
      page.drawText(line, { x: margin, y, size, font: f });
      y -= size * 1.4;
      line = "";
    };
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(next, size) > 595 - 2 * margin && line) {
        flush();
        line = word;
      } else line = next;
    }
    flush();
  };
  write(title, bold, 16);
  y -= 6;
  for (const section of sections) {
    y -= 8;
    write(section.heading, bold, 12);
    if (section.lines.length === 0) write("Aucune donnée.", font, 10);
    for (const line of section.lines) write(line, font, 10);
  }
  return Buffer.from(await pdf.save());
}

export interface GdprExport {
  fileName: string;
  zip: Buffer;
  missingFiles: string[];
}

export async function gdprExport(
  db: DbOrTx,
  storage: StorageService | null,
  actor: Actor,
  personId: string,
  now: Date = new Date(),
): Promise<GdprExport> {
  const facts = await loadPersonFacts(db, personId);
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  authorize(actor, "person.gdprExport", { person: facts });
  const person = await db.person.findUniqueOrThrow({
    where: { id: personId },
    include: {
      skills: true,
      languages: true,
      licenses: true,
      declaredDiplomas: true,
      wishedActivities: true,
      annexes: true,
      trainingRecords: { include: { reference: { select: { code: true, label: true } } } },
      trainingWishes: { include: { reference: { select: { code: true } } } },
      appointments: { include: { reference: { select: { code: true, label: true } } } },
      // Removed lines and cancelled missions included: they are data about her.
      attendances: {
        include: { mission: true, roleReference: { select: roleReferenceSelect } },
        orderBy: { mission: { date: "asc" } },
      },
      candidacies: { include: { events: true } },
      followUps: true,
      // Comments taken off included. The author is not named, as for the follow-up reports.
      comments: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { createdAt: true, body: true, archivedAt: true },
      },
      // Ended tracks included.
      traineeTracks: { orderBy: [{ startedOn: "asc" }, { createdAt: "asc" }] },
      // Unticked ones included.
      yearlyChecks: { orderBy: [{ year: "asc" }, { kind: "asc" }, { createdAt: "asc" }] },
      menteeships: {
        include: { mentor: { select: { firstName: true, lastName: true } } },
      },
      mentorships: {
        include: { mentee: { select: { firstName: true, lastName: true } } },
      },
    },
  });
  const sensitive = await readPersonSensitive(db, actor, personId, "export RGPD");
  // Erased (ADR-084) is not « never given »: said only when there is nothing left.
  const { addressErasedAt, birthErasedAt, contactsErasedAt, ...sensitiveValues } = sensitive;
  const address = [sensitive.street, sensitive.postalCode, sensitive.city]
    .filter(Boolean)
    .join(" ");
  const addressGone =
    addressErasedAt && ADDRESS_FIELDS.every((f) => sensitive[f] === null)
      ? `effacée le ${formatLongDate(addressErasedAt)}`
      : null;
  const birthGone =
    birthErasedAt && BIRTH_FIELDS.every((f) => sensitive[f] === null)
      ? `effacée le ${formatLongDate(birthErasedAt)}`
      : null;
  const contactsGone =
    contactsErasedAt && sensitive.emergencyContacts.length === 0
      ? `effacées le ${formatLongDate(contactsErasedAt)}`
      : null;
  const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const dossiers = await dossiersForGdprExport(db, actor, personId);
  const todos = await todosForGdprExport(db, actor, personId);
  const documents = await listPersonDocuments(db, actor, personId, facts);

  const files: ZipEntry[] = [];
  const missingFiles: string[] = [];
  for (const doc of documents) {
    const view = await readDocument(db, actor, doc.id, "export RGPD");
    const path = `documents/${view.fileName}`;
    try {
      if (!storage || view.fileMissing) throw new Error("absent");
      files.push({ name: path, data: await storage.get(view.storageKey) });
    } catch {
      missingFiles.push(path);
    }
  }

  const name = `${person.firstName} ${person.lastName}`;
  const data = {
    _lisez_moi:
      "Export de toutes les données de cette personne dans Binivole (droit d'accès et portabilité, RGPD). Dates au format AAAA-MM-JJ. Les documents sont dans le dossier « documents ».",
    exporte_le: now.toISOString(),
    exporte_par: actor.name,
    personne: {
      _commentaire: "Identité, coordonnées et situation dans l'unité locale.",
      reference: person.ref,
      nivol: person.nivol,
      civilite: person.civility,
      prenom: person.firstName,
      nom: person.lastName,
      nom_de_naissance: person.birthName,
      nom_d_usage: person.usageName,
      email: person.email,
      telephone: person.phone,
      email_professionnel: person.proEmail,
      telephone_professionnel: person.proPhone,
      email_croix_rouge: person.crfEmail,
      statut: PERSON_STATUS_LABELS[person.status],
      date_d_entree: iso(person.entryDate),
      date_de_depart: iso(person.leftAt),
      motif_de_depart: person.leftReason,
      commentaire_de_depart: person.leftComment,
      pause: {
        debut: iso(person.pausedAt),
        reprise_prevue: iso(person.pauseUntil),
        motif: person.pauseReason,
      },
      adherent: person.isMember,
      encadrant_regulier_de_mineurs: person.regularMinorSupervisor,
      formateur: person.isTrainer,
      aptitude: person.aptitude && APTITUDE_LABELS[person.aptitude],
      aptitude_le: iso(person.aptitudeDate),
      autre_association_agreee: person.otherAasc,
      profession: person.profession,
      secteur: person.sector,
      entreprise: person.company,
      notes: person.notes,
      notes_modifiees_le: iso(person.notesUpdatedAt),
      refus_des_messages_d_anniversaire: person.greetingOptOut,
      purge_possible_a_partir_du: iso(person.purgeEligibleAt),
    },
    donnees_sensibles: {
      _commentaire:
        "Données sensibles : naissance, adresse, dernier B3 vu (jamais de copie du casier, ni de résultat), autorisation parentale, personnes à prévenir.",
      ...sensitiveValues,
      ...(addressGone && { adresse: capitalised(addressGone) }),
      ...(birthGone && { naissance: capitalised(birthGone) }),
      ...(contactsGone && { personnes_a_prevenir: capitalised(contactsGone) }),
    },
    verifications_annuelles: {
      _commentaire:
        "Ce qu'un responsable coche une fois par an : B3 vu (ni copie, ni résultat), autorisation de conduite.",
      cases: person.yearlyChecks.map((c) => ({
        verification: YEARLY_CHECK_LABELS[c.kind],
        annee: c.year,
        coche_le: iso(c.checkedOn),
        decoche_le: c.cancelledAt ? iso(toParisDay(c.cancelledAt)) : null,
      })),
    },
    competences_declarees: {
      competences: person.skills.map((s) => ({ libelle: s.label, niveau: declaredLevel(s) })),
      langues: person.languages.map((l) => ({ langue: l.label, niveau: declaredLevel(l) })),
      permis: person.licenses.map((l) => l.category),
      diplomes: person.declaredDiplomas.map((d) => ({
        libelle: d.label,
        code: d.code,
        annee: d.year,
        organisme: d.issuer && DECLARED_DIPLOMA_ISSUER_LABELS[d.issuer],
      })),
      activites_souhaitees: person.wishedActivities.map((a) => a.label),
      annexes: person.annexes.map((a) => ({
        code: a.code,
        libelle: a.label,
        valide_jusqu_au: iso(a.validUntil),
      })),
    },
    formations: person.trainingRecords.map((r) => ({
      reference: r.ref,
      code: r.reference.code,
      libelle: r.reference.label,
      resultat: TRAINING_RESULT_LABELS[r.result],
      date: iso(r.date),
      echeance: iso(r.expiresAt),
      lieu: r.place,
      lien_pegass: r.pegassUrl,
      commentaire: r.comment,
      ...cancelled(r),
    })),
    souhaits_de_formation: person.trainingWishes.map((w) => ({
      code: w.reference.code,
      etat: w.status,
      commentaire: w.comment,
    })),
    nominations: person.appointments.map((a) => ({
      reference: a.ref,
      code: a.reference.code,
      libelle: a.reference.label,
      debut: iso(a.startDate),
      fin: iso(a.endDate),
      decision: a.decisionRef,
      commentaire: a.comment,
      ...cancelled(a),
    })),
    missions: person.attendances.map((a) => ({
      type: MISSION_TYPE_LABELS[a.mission.type],
      nom: a.mission.name,
      date: iso(a.mission.date),
      debut: a.mission.startTime,
      fin: a.mission.endTime,
      duree_minutes: a.mission.durationMinutes,
      pour: organizerText(a.mission),
      lieu: a.mission.place,
      etat: MISSION_ATTENDANCE_STATE_LABELS[a.state],
      role: MISSION_ROLE_LABELS[a.role],
      role_precis: a.roleReference && missionRoleLabel(a),
      debut_de_la_personne: a.startTime,
      fin_de_la_personne: a.endTime,
      minutes_de_la_personne: a.minutes,
      mission_annulee: a.mission.cancelledAt !== null,
      retiree_le: a.removedAt ? iso(toParisDay(a.removedAt)) : null,
    })),
    candidatures: person.candidacies.map((c) => ({
      etape: CANDIDACY_STAGE_LABELS[c.stage],
      creee_le: iso(c.createdAt),
      close_le: iso(c.closedAt),
      origine: c.source,
      interet: c.interest,
      premier_contact_le: iso(c.firstContactAt),
      rencontre_le: iso(c.meetingAt),
      prochaine_action: c.nextAction,
      relance_le: iso(c.followUpAt),
      // Who ticked it is about the responsible: left out.
      creation_gaia: Object.entries(parseCheckedStates(c.gaiaChecklist)).map(([element, s]) => ({
        element,
        coche_le: s.at,
      })),
      motif_d_abandon: c.abandonReason && ABANDON_REASON_LABELS[c.abandonReason],
      precision_sur_l_abandon: c.abandonNote,
      notes: c.notes,
      historique: c.events.map((e) => ({
        le: e.at.toISOString(),
        de: e.fromStage,
        vers: e.toStage,
        note: e.note,
      })),
    })),
    parcours_stagiaire: person.traineeTracks.map((t) => ({
      debut: iso(t.startedOn),
      materiel_prevu: iso(t.gearPlannedOn),
      materiel_fait: iso(t.gearDoneOn),
      fin: iso(t.endedOn),
      motif: t.endReason && TRAINEE_END_REASON_LABELS[t.endReason],
    })),
    points_de_suivi: person.followUps.map((f) => ({
      type: FOLLOW_UP_KIND_LABELS[f.kind],
      prevu_le: iso(f.scheduledAt),
      fait_le: iso(f.doneAt),
      compte_rendu: f.summary,
      prochain_point_le: iso(f.nextDate),
      ...cancelled(f),
    })),
    journal: person.comments.map((c) => ({
      ecrit_le: iso(toParisDay(c.createdAt)),
      texte: c.body,
      retire_le: c.archivedAt ? iso(toParisDay(c.archivedAt)) : null,
    })),
    parrainages: [
      ...person.menteeships.map((m) => ({
        role: "filleul",
        avec: `${m.mentor.firstName} ${m.mentor.lastName}`,
        debut: iso(m.startDate),
        fin: iso(m.endDate),
        note: m.note,
      })),
      ...person.mentorships.map((m) => ({
        role: "parrain",
        avec: `${m.mentee.firstName} ${m.mentee.lastName}`,
        debut: iso(m.startDate),
        fin: iso(m.endDate),
        note: m.note,
      })),
    ],
    taches_liees: { _commentaire: GDPR_PRIVATE_TODOS_NOTICE, taches: todos },
    dossiers_en_ligne: dossiers.map((d) => ({
      statut: d.status,
      envoye_le: d.submittedAt?.toISOString() ?? null,
      signe_le: d.signedAt?.toISOString() ?? null,
      termine_le: d.completedAt?.toISOString() ?? null,
      saisie: d.data,
      pieces_jointes: d.attachments.map((a) => ({ type: a.kind, fichier: a.fileName })),
      signatures: d.signatures.map((s) => ({
        role: s.signerRole,
        nom: s.signerName,
        qualite: s.signerQuality,
        methode: s.method,
        le: s.signedAt.toISOString(),
      })),
    })),
    documents: documents.map((d) => ({
      type: DOCUMENT_KIND_LABELS[d.kind],
      fichier: `documents/${d.fileName}`,
      depose_le: iso(d.createdAt),
      archive: d.archivedAt !== null,
      archive_le: d.archivedAt ? iso(toParisDay(d.archivedAt)) : null,
    })),
    fichiers_absents: missingFiles,
  };

  const pdf = await summaryPdf(`Données personnelles de ${name} (${person.ref})`, [
    {
      heading: "Export",
      lines: [
        `Exporté le ${formatDateTime(now)} par ${actor.name}.`,
        "Le fichier donnees.json contient l'ensemble des données, ce résumé les principales.",
        GDPR_PRIVATE_TODOS_NOTICE,
      ],
    },
    {
      heading: "Identité et coordonnées",
      lines: [
        `Nom : ${name}`,
        `NIVOL : ${person.nivol ?? "aucun"}`,
        `E-mail : ${person.email ?? "non renseigné"} ; téléphone : ${person.phone ?? "non renseigné"}`,
        `Statut : ${PERSON_STATUS_LABELS[person.status]}${person.entryDate ? `, entrée le ${formatDate(person.entryDate)}` : ""}`,
      ],
    },
    {
      heading: "Données sensibles",
      lines: [
        `Naissance : ${sensitive.birthDate ? formatDate(sensitive.birthDate) : (birthGone ?? "non renseignée")}${sensitive.birthCity ? ` à ${sensitive.birthCity}` : ""}`,
        `Adresse : ${address || (addressGone ?? "non renseignée")}`,
        `B3 : ${sensitive.b3CheckedAt ? `vu le ${formatDate(sensitive.b3CheckedAt)}` : "jamais noté comme vu"}`,
        `Personnes à prévenir : ${contactsGone ?? String(sensitive.emergencyContacts.length)}`,
      ],
    },
    {
      heading: "Vérifications annuelles",
      lines: person.yearlyChecks.map(
        (c) =>
          `${yearlyCheckLabel(c.kind, c.year)} : coché le ${formatDate(c.checkedOn)}${c.cancelledAt ? `, décoché le ${formatDate(c.cancelledAt)}` : ""}`,
      ),
    },
    {
      heading: "Formations",
      lines: person.trainingRecords.map(
        (r) =>
          `${r.reference.code} : ${TRAINING_RESULT_LABELS[r.result]}${r.date ? ` le ${formatDate(r.date)}` : ""}${r.expiresAt ? `, échéance ${formatDate(r.expiresAt)}` : ""}`,
      ),
    },
    {
      heading: "Nominations",
      lines: person.appointments.map(
        (a) =>
          `${a.reference.code}${a.startDate ? ` depuis le ${formatDate(a.startDate)}` : ""}${a.endDate ? `, fin le ${formatDate(a.endDate)}` : ""}`,
      ),
    },
    {
      heading: "Missions",
      lines: person.attendances.map(
        (a) =>
          `${MISSION_TYPE_LABELS[a.mission.type]} : ${a.mission.name}, le ${formatDate(a.mission.date)} : ${MISSION_ATTENDANCE_STATE_LABELS[a.state]} (${missionRoleLabel(a)})${a.mission.cancelledAt ? ", mission annulée" : ""}${a.removedAt ? `, retirée de la liste le ${formatDate(a.removedAt)}` : ""}`,
      ),
    },
    {
      heading: "Candidatures et suivi",
      lines: [
        ...person.candidacies.map((c) => `Candidature : ${CANDIDACY_STAGE_LABELS[c.stage]}`),
        ...person.followUps.map(
          (f) =>
            `${FOLLOW_UP_KIND_LABELS[f.kind]} : ${f.doneAt ? `fait le ${formatDate(f.doneAt)}` : "prévu"}`,
        ),
      ],
    },
    {
      heading: "Parcours de stagiaire",
      lines: person.traineeTracks.map((t) =>
        [
          t.endedOn && t.endReason
            ? `Du ${formatDate(t.startedOn)} au ${formatDate(t.endedOn)} (${TRAINEE_END_REASON_LABELS[t.endReason]})`
            : `Depuis le ${formatDate(t.startedOn)}`,
          ...(t.gearPlannedOn ? [`matériel prévu le ${formatDate(t.gearPlannedOn)}`] : []),
          ...(t.gearDoneOn ? [`matériel fait le ${formatDate(t.gearDoneOn)}`] : []),
        ].join(", "),
      ),
    },
    {
      heading: "Journal",
      lines: person.comments.map(
        (c) =>
          `Le ${formatDate(c.createdAt)}${c.archivedAt ? ` (retiré le ${formatDate(c.archivedAt)})` : ""} : ${c.body}`,
      ),
    },
    {
      heading: "Documents",
      lines: [
        ...documents.map((d) => `${DOCUMENT_KIND_LABELS[d.kind]} : ${d.fileName}`),
        ...(missingFiles.length > 0
          ? [`Fichiers absents du stockage : ${String(missingFiles.length)}`]
          : []),
      ],
    },
  ]);

  await db.accessLog.create({
    data: { userId: actor.userId, personId, scope: "EXPORT", context: "export RGPD" },
  });
  const day = iso(toParisDay(now)) ?? "";
  return {
    fileName: `binivol-rgpd-${person.ref}-${day}.zip`,
    zip: createZip([
      { name: "donnees.json", data: Buffer.from(JSON.stringify(data, null, 2), "utf8") },
      { name: "resume.pdf", data: pdf },
      ...files,
    ]),
    missingFiles,
  };
}

/** Same, by the readable reference (route `/api/rgpd/[ref]`). */
export async function gdprExportByRef(
  db: DbOrTx,
  storage: StorageService | null,
  actor: Actor,
  ref: string,
): Promise<GdprExport> {
  const person = await db.person.findUnique({ where: { ref }, select: { id: true } });
  if (!person) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  return gdprExport(db, storage, actor, person.id);
}
