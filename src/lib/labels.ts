/**
 * French labels of every database enum. The single place where an enum value
 * becomes user-facing text. A test checks that each value has a label.
 *
 * Imports only `enums.ts` from the generated client, which is browser-safe.
 */
import type {
  AutomatedMessageKind,
  AutomatedMessageStatus,
  JobRunStatus,
  AbandonReason,
  AccessScope,
  AccountTokenPurpose,
  Aptitude,
  AuditAction,
  CandidacyStage,
  Civility,
  DocumentCopy,
  DocumentKind,
  DossierLinkMode,
  FollowUpKind,
  ImportStatus,
  LanguageLevel,
  LeftReason,
  MissionAttendanceState,
  MissionOrganizer,
  MissionRole,
  MissionType,
  NotificationChannel,
  Perimeter,
  PersonStatus,
  Profile,
  ReferenceCategory,
  ReferenceKind,
  ReminderTrigger,
  SignerRole,
  SignatureMethod,
  SkillLevel,
  SubmissionStatus,
  TraineeEndReason,
  TrainingResult,
  TrainingWishStatus,
  TodoProjectColor,
  TodoProjectRole,
  DeclaredDiplomaIssuer,
  YearlyCheckKind,
} from "@/generated/prisma/enums";
import type { PolicyAction } from "@/lib/actions";
import { DIPLOMA_ISSUER_LABELS } from "@/lib/diplomas";
import { PROJECT_COLOR_LABELS } from "@/lib/todos";

export const PROFILE_LABELS: Record<Profile, string> = {
  TOPAZE: "TOPAZE · DLUS",
  ACTION: "ACTION · Missions de secours",
  LASER: "LASER · Urgence",
  FORMAT: "FORMAT · Formation interne",
  FORMAT_GP: "FORMAT GP · Formation grand public",
  DIAMANT: "DIAMANT · Animation des équipes",
};

export const PERIMETER_LABELS: Record<Perimeter, string> = {
  ACTION: "Postes de secours (ACTION)",
  LASER: "Urgence (LASER)",
  FORMAT_GP: "Formation grand public (FORMAT GP)",
};

export const CIVILITY_LABELS: Record<Civility, string> = {
  MME: "Mme",
  M: "M.",
};

export const PERSON_STATUS_LABELS: Record<PersonStatus, string> = {
  CANDIDATE: "Candidat",
  ACTIVE: "Actif",
  PAUSED: "En pause",
  SUSPENDED: "Suspendu",
  INACTIVE: "Inactif",
  LEFT: "Parti(e)",
};

export const LEFT_REASON_LABELS: Record<LeftReason, string> = {
  MOVED: "Déménagement",
  AVAILABILITY: "Manque de disponibilité",
  PERSONAL: "Raisons personnelles",
  TRANSFER: "Mutation vers une autre unité locale",
  EXCLUDED: "Exclusion",
  DECEASED: "Décès",
  OTHER: "Autre",
};

export const APTITUDE_LABELS: Record<Aptitude, string> = {
  FIT: "Apte",
  UNFIT: "Inapte",
  WITHDRAWN: "Retrait temporaire",
  TO_CHECK: "À vérifier",
};

export const YEARLY_CHECK_LABELS: Record<YearlyCheckKind, string> = {
  B3: "B3 vu",
  DRIVING: "Autorisation de conduite",
};

/** The box of one year. */
export const yearlyCheckLabel = (kind: YearlyCheckKind, year: number) =>
  kind === "B3" ? `B3 vu en ${String(year)}` : `Autorisation de conduite ${String(year)}`;

export const SKILL_LEVEL_LABELS: Record<SkillLevel, string> = {
  BEGINNER: "Débutant",
  CONFIRMED: "Confirmé",
  EXPERT: "Expert",
};

export const LANGUAGE_LEVEL_LABELS: Record<LanguageLevel, string> = {
  NOTIONS: "Notions",
  FLUENT: "Courant",
  BILINGUAL: "Bilingue",
};

export const REFERENCE_CATEGORY_LABELS: Record<ReferenceCategory, string> = {
  TRONC_COMMUN: "Tronc commun",
  FORMATION_IS: "Formation interne secours",
  SECOURS: "Secours",
  FORMATION_GP: "Formation grand public",
  AUTRE: "Autre",
};

export const REFERENCE_KIND_LABELS: Record<ReferenceKind, string> = {
  TRAINING: "Formation",
  FUNCTION: "Fonction",
};

export const TRAINING_RESULT_LABELS: Record<TrainingResult, string> = {
  REGISTERED: "Inscrit",
  PASSED: "Obtenue",
  FAILED: "Pas obtenue",
  ABSENT: "Absence",
  TO_CONFIRM: "À confirmer",
};

export const TRAINING_WISH_STATUS_LABELS: Record<TrainingWishStatus, string> = {
  OPEN: "Ouverte",
  WAITLISTED: "En attente",
  SCHEDULED: "Planifiée",
  DONE: "Réalisée",
  CANCELLED: "Annulée",
};

export const CANDIDACY_STAGE_LABELS: Record<CandidacyStage, string> = {
  FIRST_CONTACT: "Premier contact",
  MEETING: "Rencontre",
  CONFIRMED: "Engagement confirmé",
  FILE: "Dossier",
  GAIA: "Création Gaia",
  DONE: "Intégré",
  ABANDONED: "Abandon",
};

/** One change of stage, in words, for the histories. */
export const stageChange = (from: CandidacyStage | null, to: CandidacyStage) =>
  from
    ? `De « ${CANDIDACY_STAGE_LABELS[from]} » à « ${CANDIDACY_STAGE_LABELS[to]} »`
    : CANDIDACY_STAGE_LABELS[to];

export const ABANDON_REASON_LABELS: Record<AbandonReason, string> = {
  NO_RESPONSE: "Ne répond plus",
  NOT_INTERESTED: "N'est plus intéressé(e)",
  UNAVAILABLE: "Pas disponible",
  REDIRECTED: "Orienté(e) ailleurs",
  OTHER: "Autre motif",
};

export const FOLLOW_UP_KIND_LABELS: Record<FollowUpKind, string> = {
  THREE_MONTHS: "Point à 3 mois",
  ANNUAL: "Point annuel",
  OTHER: "Point de suivi",
};

export const MISSION_TYPE_LABELS: Record<MissionType, string> = {
  POSTE: "Poste",
  RESEAU: "Réseau",
  URGENCE: "Urgence",
  AUTRE: "Autre",
};

export const MISSION_ORGANIZER_LABELS: Record<MissionOrganizer, string> = {
  UL_VERSAILLES: "UL Versailles",
  DT78: "DT78",
  AUTRE: "Autre",
};

export const MISSION_ATTENDANCE_STATE_LABELS: Record<MissionAttendanceState, string> = {
  REGISTERED: "Inscrit",
  PRESENT: "Présent",
  ABSENT: "Absent",
};

export const MISSION_ROLE_LABELS: Record<MissionRole, string> = {
  VOLUNTEER: "Bénévole",
  TRAINEE: "Stagiaire",
};

export const TRAINEE_END_REASON_LABELS: Record<TraineeEndReason, string> = {
  PSE_OBTAINED: "PSE obtenu",
  NOT_AIMING: "Ne vise pas le PSE",
  LEFT: "Départ",
  INTEGRATION_UNDONE: "Arrivée annulée",
};

export const DOSSIER_LINK_MODE_LABELS: Record<DossierLinkMode, string> = {
  REMOTE: "À distance",
  ON_SITE: "Sur place",
};

export const SUBMISSION_STATUS_LABELS: Record<SubmissionStatus, string> = {
  DRAFT: "Brouillon",
  SUBMITTED: "Envoyé, à signer",
  SIGNED: "Signé, à contresigner",
  COMPLETE: "Complet",
  VOID: "Annulé",
};

export const SIGNATURE_METHOD_LABELS: Record<SignatureMethod, string> = {
  OTP_EMAIL: "Code reçu par e-mail",
  DOSSIER_LINK: "Lien personnel du dossier",
  IN_PERSON: "Identité vérifiée en présence",
  SESSION: "Session du responsable",
};

export const SIGNER_ROLE_LABELS: Record<SignerRole, string> = {
  VOLUNTEER: "Bénévole",
  PARENT: "Représentant légal",
  CRF_REPRESENTATIVE: "Représentant de la Croix-Rouge",
};

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  DOSSIER: "Dossier d'engagement",
  CHARTE: "Charte du bénévole",
  APTITUDE: "Certificat d'aptitude",
  DIPLOMA_COPY: "Copie de diplôme",
  PARENTAL_AUTH: "Autorisation parentale",
  B3_ATTESTATION: "Attestation B3",
  ADHESION: "Bulletin d'adhésion",
  OTHER: "Autre document",
};

export const DOCUMENT_COPY_LABELS: Record<DocumentCopy, string> = {
  VOLUNTEER: "Exemplaire bénévole",
  UL: "Exemplaire unité locale",
  NONE: "Sans exemplaire",
};

export const REMINDER_TRIGGER_LABELS: Record<ReminderTrigger, string> = {
  CANDIDACY_IDLE: "Candidature sans action",
  DOSSIER_UNSIGNED: "Dossier non signé",
  TRAINING_EXPIRING: "Formation arrivant à échéance",
  FOLLOWUP_DUE: "Point de suivi à faire",
  PERSON_INACTIVE: "Bénévole sans activité",
  B3_ANNUAL: "Vérification annuelle du B3",
  PAUSE_RETURN: "Reprise de pause arrivée",
  GREETINGS_REVIEW: "Relecture des textes d'anniversaire",
};

export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannel, string> = {
  IN_APP: "Dans l'application",
  EMAIL_DIGEST: "Récapitulatif par e-mail",
};

export const ACCOUNT_TOKEN_PURPOSE_LABELS: Record<AccountTokenPurpose, string> = {
  INVITE: "Invitation",
  RESET: "Nouveau mot de passe",
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  CREATE: "Création",
  UPDATE: "Modification",
  CANCEL: "Annulation",
  ARCHIVE: "Archivage",
  IMPORT: "Import",
  PURGE: "Purge",
  LOGIN: "Connexion",
  LOGIN_DENIED: "Connexion refusée",
  LOGOUT: "Déconnexion",
  EXPORT: "Export",
};

export const ACCESS_SCOPE_LABELS: Record<AccessScope, string> = {
  SENSITIVE_VIEW: "Consultation de données sensibles",
  DOCUMENT_VIEW: "Consultation d'un document",
  EXPORT: "Export",
};

export const IMPORT_STATUS_LABELS: Record<ImportStatus, string> = {
  RUNNING: "En cours",
  SUCCEEDED: "Terminé",
  FAILED: "Échec",
};

export const JOB_RUN_STATUS_LABELS: Record<JobRunStatus, string> = {
  RUNNING: "En cours",
  DONE: "Terminée",
  FAILED: "Échec",
};

export const AUTOMATED_MESSAGE_KIND_LABELS: Record<AutomatedMessageKind, string> = {
  DIGEST: "Récapitulatif des alertes",
  URGENCE_NOTICE: "Prévenance du pôle Urgence",
  URGENCE_SUMMARY: "Récapitulatif Urgence",
  BIRTHDAY: "Anniversaire",
  ENGAGEMENT_ANNIVERSARY: "Anniversaire d'engagement",
  DOSSIER_REMINDER: "Relance de dossier",
};

export const AUTOMATED_MESSAGE_STATUS_LABELS: Record<AutomatedMessageStatus, string> = {
  SENT: "Envoyé",
  FAILED: "Échec",
  SKIPPED: "Non envoyé",
};

export const TODO_PROJECT_COLOR_LABELS: Record<TodoProjectColor, string> = PROJECT_COLOR_LABELS;

export const TODO_PROJECT_ROLE_LABELS: Record<TodoProjectRole, string> = {
  OWNER: "Responsable du projet",
  MEMBER: "Membre",
};

export const DECLARED_DIPLOMA_ISSUER_LABELS: Record<DeclaredDiplomaIssuer, string> =
  DIPLOMA_ISSUER_LABELS;

/** Every label table, keyed by the enum name in `prisma/schema.prisma`. */
export const ENUM_LABELS = {
  Profile: PROFILE_LABELS,
  Perimeter: PERIMETER_LABELS,
  Civility: CIVILITY_LABELS,
  PersonStatus: PERSON_STATUS_LABELS,
  LeftReason: LEFT_REASON_LABELS,
  Aptitude: APTITUDE_LABELS,
  YearlyCheckKind: YEARLY_CHECK_LABELS,
  SkillLevel: SKILL_LEVEL_LABELS,
  LanguageLevel: LANGUAGE_LEVEL_LABELS,
  ReferenceCategory: REFERENCE_CATEGORY_LABELS,
  ReferenceKind: REFERENCE_KIND_LABELS,
  TrainingResult: TRAINING_RESULT_LABELS,
  TrainingWishStatus: TRAINING_WISH_STATUS_LABELS,
  CandidacyStage: CANDIDACY_STAGE_LABELS,
  FollowUpKind: FOLLOW_UP_KIND_LABELS,
  MissionType: MISSION_TYPE_LABELS,
  MissionOrganizer: MISSION_ORGANIZER_LABELS,
  MissionAttendanceState: MISSION_ATTENDANCE_STATE_LABELS,
  MissionRole: MISSION_ROLE_LABELS,
  TraineeEndReason: TRAINEE_END_REASON_LABELS,
  AbandonReason: ABANDON_REASON_LABELS,
  DossierLinkMode: DOSSIER_LINK_MODE_LABELS,
  SubmissionStatus: SUBMISSION_STATUS_LABELS,
  SignerRole: SIGNER_ROLE_LABELS,
  SignatureMethod: SIGNATURE_METHOD_LABELS,
  DocumentKind: DOCUMENT_KIND_LABELS,
  DocumentCopy: DOCUMENT_COPY_LABELS,
  ReminderTrigger: REMINDER_TRIGGER_LABELS,
  NotificationChannel: NOTIFICATION_CHANNEL_LABELS,
  AuditAction: AUDIT_ACTION_LABELS,
  AccountTokenPurpose: ACCOUNT_TOKEN_PURPOSE_LABELS,
  AccessScope: ACCESS_SCOPE_LABELS,
  ImportStatus: IMPORT_STATUS_LABELS,
  JobRunStatus: JOB_RUN_STATUS_LABELS,
  AutomatedMessageKind: AUTOMATED_MESSAGE_KIND_LABELS,
  AutomatedMessageStatus: AUTOMATED_MESSAGE_STATUS_LABELS,
  TodoProjectColor: TODO_PROJECT_COLOR_LABELS,
  TodoProjectRole: TODO_PROJECT_ROLE_LABELS,
  DeclaredDiplomaIssuer: DECLARED_DIPLOMA_ISSUER_LABELS,
} as const;

/** French label of every action of the access policy (`src/lib/actions.ts`). */
export const POLICY_ACTION_LABELS: Record<PolicyAction, string> = {
  "person.directory.read": "Consulter l'annuaire (nom, NIVOL, statut, e-mail, téléphone)",
  "person.full.read": "Consulter la fiche complète (hors données sensibles)",
  "person.sensitive.read":
    "Consulter les données sensibles (naissance, adresse, personnes à prévenir, B3, autorisation parentale)",
  "person.update": "Modifier l'identité et les coordonnées",
  "person.status.change": "Changer le statut d'une personne",
  "person.nivol.correct": "Corriger le NIVOL (motif obligatoire)",
  "training.read": "Consulter les formations suivies et les demandes",
  "training.write": "Saisir et modifier les formations suivies",
  "trainingSession.manage": "Gérer les dates de formation",
  "trainingWish.manage": "Gérer les demandes de formation",
  "mission.manage": "Gérer les missions et les présences",
  "appointment.read": "Consulter les nominations",
  "appointment.write": "Nommer à une fonction ou annuler une nomination",
  "candidacy.manage": "Gérer les candidatures",
  "candidacy.create": "Créer un candidat ou réengager une personne",
  "b3.manage": "Cocher le B3 vu et l'autorisation de conduite de l'année",
  "person.return": "Enregistrer le retour d'un ancien bénévole",
  "alert.training.read": "Voir les alertes formations et nominations d'une personne",
  "alert.integration.read":
    "Voir les alertes d'intégration et de suivi d'une personne (relances, points, pauses, fiche)",
  "alert.admin.read": "Voir les alertes administratives (B3, purge, NIVOL, référentiel)",
  "training.matrix.export": "Exporter la matrice des compétences",
  "person.purge": "Purger les fiches arrivées au terme de leur conservation (RGPD)",
  "person.gdprExport": "Exporter toutes les données d'une personne (droit d'accès, RGPD)",
  "candidacy.finalize.undo": "Annuler une intégration finalisée par erreur (7 jours)",
  "dossier.manage": "Gérer les dossiers en ligne",
  "followUp.manage": "Gérer les points de suivi",
  "journal.write": "Écrire dans le journal",
  "trainee.manage": "Suivre un stagiaire jusqu'au PSE",
  "document.read": "Consulter les documents",
  "document.upload": "Déposer et archiver des documents",
  "document.archived.read": "Consulter les documents archivés",
  "user.manage": "Gérer les comptes et leurs fonctions",
  "reference.manage": "Gérer le référentiel des formations et fonctions",
  "setting.manage": "Gérer les paramètres",
  "reminderRule.manage": "Gérer les règles de rappel",
  "audit.read": "Consulter le journal d'audit",
  "accessLog.read": "Consulter le journal des consultations sensibles",
  "person.export": "Exporter les données des personnes",
  "import.run": "Importer l'ancien classeur",
  "mail.log.read": "Consulter les e-mails du pilote de démonstration",
  "notification.readOwn": "Consulter ses notifications",
  "todo.read": "Voir une tâche ou un projet « À faire »",
  "todo.write": "Ajouter, cocher, commenter une tâche, ou se retirer d'une tâche",
  "todo.manage": "Modifier, réattribuer ou archiver une tâche",
  "todo.project.manage": "Gérer un projet : membres, rôles, nom, archivage",
  "dashboard.dlus.read": "Voir le tableau de bord DLUS (effectifs, inscriptions, arrivées)",
};
