import type { Prisma } from "@/generated/prisma/client";
import type { ReferenceCategory, ReferenceKind } from "@/generated/prisma/enums";
import { normalizeNivol } from "@/lib/nivol";
import { REFERENCE_CATEGORY_LABELS } from "@/lib/labels";
import { diffRecords, withAudit, type AuditRecorder } from "../audit";
import { automationSettings, sensitiveErasureOn } from "../automationSettings";
import type { Tx } from "../db";
import { correctsBirth, isDoubtfulBirth, isMinorsBirth } from "../erasure";
import { computeExpiresAt } from "../reference";
import { settleImportedTracks } from "../services/trainees";
import { numericSettings } from "../settings";
import { purgeEligibleAt } from "../statusRules";
import {
  loadSensitiveForImport,
  lockSensitiveForImport,
  markImported,
  sensitiveChangedSince,
  unknownBirths,
  writeSensitiveForImport,
  type ImportedSensitive,
  type StoredSensitive,
  type UnknownBirth,
} from "../sensitive";
import { IMPORT_ORDER, type SheetName } from "./columns";
import { emptyCounts, type Issue, type SheetCounts } from "./report";
import {
  cellText,
  journalHash,
  maskJournalRow,
  normalizeEmailCell,
  parsePhoneCell,
  journalValueText,
  parisMidnight,
  parseAptitude,
  parseCancellation,
  parseDay,
  parseInstant,
  parseInteger,
  parseResult,
  parseStage,
  parseStatus,
  parseYesNo,
  valueKey,
  type Cell,
  type JournalRow,
  type Parsed,
} from "./values";
import type { ParsedWorkbook, SheetRow } from "./workbook";

/**
 * The import engine. One pass per sheet, in order, computing for every row
 * whether it is created, updated, unchanged, ignored for conflict or
 * rejected. With `apply: false` (simulation) it only reads; with
 * `apply: true` it writes through the same code path, so the simulation
 * report is exactly what the real import will do.
 *
 * - keys: NIVOL for people, the legacy ID (`legacyRef`) for prospects,
 *   trainings and appointments, the code for the reference list, the key for
 *   settings, a SHA-256 for journal rows (`legacyHash`);
 * - it never deletes anything;
 * - at the end, a departure or a PSE passed closes the track of a trainee; no track opens;
 * - conflict: a row whose Binivol entity has a non-IMPORT audit entry since
 *   its last import is not overwritten;
 * - a birth erased, or to be erased, never comes back (ADR-084, `acceptedSensitive`).
 */

export interface ImportContext {
  apply: boolean;
  /** Instant of the import. */
  now: Date;
  /** Paris calendar day of the import (00:00 UTC). */
  today: Date;
  /** Who runs the import (an account, or null from the CLI). */
  actorUserId: string | null;
  /** Test hook: called after each sheet (to provoke a failure in the middle). */
  afterSheet?: (sheet: SheetName) => void | Promise<void>;
}

/** The context of a run, with the setting `SENSITIVE_ERASURE`. */
type RunContext = ImportContext & { erasureOn: boolean };

export interface ImportResult {
  counts: Record<SheetName, SheetCounts>;
  issues: Issue[];
  personCount: number;
}

type Outcome = "created" | "updated" | "unchanged";

class Collector {
  counts = emptyCounts();
  issues: Issue[] = [];
  personCount = 0;

  warn(sheet: SheetName, row: number, key: string | null, message: string) {
    this.issues.push({ sheet, row, key, level: "warning", message });
    this.counts[sheet].warnings += 1;
  }
  reject(sheet: SheetName, row: number, key: string | null, message: string) {
    this.issues.push({ sheet, row, key, level: "rejected", message });
    this.counts[sheet].rejected += 1;
  }
  conflict(sheet: SheetName, row: number, key: string | null, fields: string[]) {
    this.issues.push({
      sheet,
      row,
      key,
      level: "conflict",
      message: `Modifiée dans Binivole depuis le dernier import : non écrasée (champs ${fields.join(", ")}).`,
    });
    this.counts[sheet].conflicts += 1;
  }
  done(sheet: SheetName, outcome: Outcome) {
    this.counts[sheet][outcome] += 1;
  }
  /** Records the warning of a parsed value, if any, and returns the value. */
  take<T>(sheet: SheetName, row: number, key: string | null, column: string, parsed: Parsed<T>): T {
    if (parsed.warning) this.warn(sheet, row, key, `${column} : ${parsed.warning}`);
    return parsed.value;
  }
}

const NO_AUDIT: AuditRecorder = {
  created: () => undefined,
  updated: () => 0,
  cancelled: () => undefined,
  archived: () => undefined,
  log: () => undefined,
};

const lastImportOf = (tx: Tx, entity: string, entityId: string) =>
  tx.auditLog.findFirst({
    where: { entity, entityId, action: "IMPORT" },
    orderBy: { at: "desc" },
    select: { at: true },
  });

/** Same for the sensitive values: what the erasure writes about itself is no local change. */
async function sensitiveModified(tx: Tx, personId: string, rowId: string): Promise<boolean> {
  const lastImport = await lastImportOf(tx, "PersonSensitive", rowId);
  return sensitiveChangedSince(tx, personId, rowId, lastImport?.at ?? null);
}

/** True when the entity was changed in Binivol (non-IMPORT audit) since its last import. */
async function locallyModified(tx: Tx, entity: string, entityId: string): Promise<boolean> {
  const lastImport = await lastImportOf(tx, entity, entityId);
  const local = await tx.auditLog.count({
    where: {
      entity,
      entityId,
      action: { not: "IMPORT" },
      ...(lastImport ? { at: { gt: lastImport.at } } : {}),
    },
  });
  return local > 0;
}

/** Fields of `desired` whose value differs from `current`. */
function changes(
  entity: string,
  current: Record<string, unknown>,
  desired: Record<string, unknown>,
): string[] {
  return diffRecords(entity, current, desired).map((c) => c.field);
}

function pick(row: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
}

const txt = (cells: Record<string, Cell>, column: string) => cellText(cells[column] ?? null);
const cell = (cells: Record<string, Cell>, column: string): Cell => cells[column] ?? null;

interface PersonRef {
  id: string | null;
  birthDate: Date | null;
}

/** Runs the import of a parsed workbook. Call inside a transaction. */
export async function importWorkbook(
  tx: Tx,
  parsed: ParsedWorkbook,
  ctx: ImportContext,
): Promise<ImportResult> {
  const out = new Collector();
  const run = async (db: Tx, audit: AuditRecorder) => {
    // A real import holds the setting until its end: nobody turns the erasure on meanwhile.
    const erasureOn = ctx.apply
      ? await sensitiveErasureOn(db)
      : (await automationSettings(db)).sensitiveErasure === "ON";
    const runContext: RunContext = { ...ctx, erasureOn };
    if (ctx.apply) {
      // The applications before the people, as the screens do: no deadlock with them.
      const refs = (parsed.sheets.Prospects ?? [])
        .map((r) => txt(r.cells, "ID"))
        .filter((v): v is string => v !== null);
      await db.$queryRaw`
        SELECT id FROM candidacies WHERE legacy_ref = ANY(${refs}::text[]) ORDER BY id FOR UPDATE`;
    }
    const people = new Map<string, PersonRef>();
    const existing = await db.person.findMany({
      where: { nivol: { not: null } },
      select: { id: true, nivol: true },
    });
    for (const p of existing) if (p.nivol) people.set(p.nivol, { id: p.id, birthDate: null });

    for (const sheet of IMPORT_ORDER) {
      const rows = parsed.sheets[sheet] ?? [];
      switch (sheet) {
        case "Referentiel":
          await importReference(db, audit, rows, out, ctx);
          break;
        case "Parametres":
          await importSettings(db, audit, rows, out, ctx);
          break;
        case "Benevoles":
          await importVolunteers(db, audit, rows, out, runContext, people);
          break;
        case "Prospects":
          await importProspects(db, audit, rows, out, runContext, people);
          break;
        case "Sessions":
          await importTrainings(db, audit, rows, out, ctx, people);
          break;
        case "Fonctions":
          await importAppointments(db, audit, rows, out, ctx, people);
          break;
        case "Journal":
          await importJournal(db, rows, out, ctx);
          break;
      }
      await ctx.afterSheet?.(sheet);
    }
  };

  if (ctx.apply) {
    await withAudit(tx, { userId: ctx.actorUserId, label: "Import" }, async (db, audit) => {
      await run(db, audit);
      await settleImportedTracks(db, audit, { userId: ctx.actorUserId }, ctx.today);
    });
  } else {
    await run(tx, NO_AUDIT);
  }
  return { counts: out.counts, issues: out.issues, personCount: out.personCount };
}

// ---------------------------------------------------------------------------
// Referentiel: compared with the database, never overwritten.
// ---------------------------------------------------------------------------

const KIND_BY_KEY: Record<string, ReferenceKind> = {
  training: "TRAINING",
  formation: "TRAINING",
  function: "FUNCTION",
  fonction: "FUNCTION",
};
/** Labels of the real workbook (« Formation IS », « Tronc commun », « Secours »). */
const LEGACY_CATEGORY_LABELS: Record<string, ReferenceCategory> = {
  "Formation IS": "FORMATION_IS",
  "Tronc commun": "TRONC_COMMUN",
  Secours: "SECOURS",
};
const CATEGORY_BY_KEY = new Map<string, ReferenceCategory>([
  ...(Object.keys(REFERENCE_CATEGORY_LABELS) as ReferenceCategory[]).flatMap(
    (c): [string, ReferenceCategory][] => [
      [valueKey(c), c],
      [valueKey(c.replace("_", " ")), c],
      [valueKey(REFERENCE_CATEGORY_LABELS[c]), c],
    ],
  ),
  ...Object.entries(LEGACY_CATEGORY_LABELS).map(([label, c]): [string, ReferenceCategory] => [
    valueKey(label),
    c,
  ]),
]);

/** Category and kind of a Referentiel row, from codes or legacy labels (exported for tests). */
export function legacyCategory(text: string): ReferenceCategory | undefined {
  return CATEGORY_BY_KEY.get(valueKey(text));
}
export function legacyKind(text: string): ReferenceKind | undefined {
  return KIND_BY_KEY[valueKey(text)];
}

async function importReference(
  db: Tx,
  audit: AuditRecorder,
  rows: SheetRow[],
  out: Collector,
  ctx: ImportContext,
) {
  const S = "Referentiel";
  const items = new Map((await db.referenceItem.findMany()).map((i) => [i.code, i]));
  const seen = new Set<string>();
  for (const { row, cells } of rows) {
    const code = txt(cells, "Code")?.toUpperCase().replace(/\s+/g, "_") ?? null;
    if (!code) {
      out.reject(S, row, null, "Code manquant.");
      continue;
    }
    if (seen.has(code)) {
      out.reject(S, row, code, "Code en double dans l'onglet.");
      continue;
    }
    seen.add(code);
    const label = txt(cells, "Libellé");
    const categoryText = txt(cells, "Catégorie");
    const category = categoryText ? CATEGORY_BY_KEY.get(valueKey(categoryText)) : undefined;
    const kindText = txt(cells, "Type");
    const kind = kindText ? KIND_BY_KEY[valueKey(kindText)] : undefined;
    const endOfYear = out.take(
      S,
      row,
      code,
      "Échéance au 31/12",
      parseYesNo(cell(cells, "Échéance au 31/12")),
    );
    const minors = out.take(
      S,
      row,
      code,
      "Interdite aux mineurs",
      parseYesNo(cell(cells, "Interdite aux mineurs")),
    );
    const item = items.get(code);

    if (!item) {
      out.warn(S, row, code, "Code absent de Binivole : créé inactif, à vérifier.");
      if (ctx.apply) {
        const created = await db.referenceItem.create({
          data: {
            code,
            label: label ?? code,
            category: category ?? "AUTRE",
            kind: kind ?? "TRAINING",
            sortOrder: out.take(S, row, code, "Ordre", parseInteger(cell(cells, "Ordre"))) ?? 999,
            expiresEndOfYear: endOfYear ?? false,
            forbiddenForMinors: minors ?? false,
            active: false,
            note: txt(cells, "Source / commentaire"),
            createdById: ctx.actorUserId,
            updatedById: ctx.actorUserId,
          },
        });
        audit.created("ReferenceItem", created.id, created, { action: "IMPORT" });
      }
      out.done(S, "created");
      continue;
    }
    const diffs: string[] = [];
    if (label && label !== item.label)
      diffs.push(`libellé « ${label} » (Binivole : « ${item.label} »)`);
    if (categoryText && category !== item.category)
      diffs.push(`catégorie « ${categoryText} » (Binivole : ${item.category})`);
    if (kindText && kind !== item.kind)
      diffs.push(`type « ${kindText} » (Binivole : ${item.kind})`);
    if (endOfYear !== null && endOfYear !== item.expiresEndOfYear) {
      diffs.push(
        `échéance au 31/12 ${endOfYear ? "OUI" : "NON"} (Binivole : ${item.expiresEndOfYear ? "OUI" : "NON"})`,
      );
    }
    if (minors !== null && minors !== item.forbiddenForMinors) {
      diffs.push(
        `interdite aux mineurs ${minors ? "OUI" : "NON"} (Binivole : ${item.forbiddenForMinors ? "OUI" : "NON"})`,
      );
    }
    if (diffs.length > 0)
      out.warn(
        S,
        row,
        code,
        `Différent du référentiel de Binivole, non écrasé : ${diffs.join(" ; ")}.`,
      );
    out.done(S, "unchanged");
  }
}

// ---------------------------------------------------------------------------
// Parametres
// ---------------------------------------------------------------------------

const PARAMETERS: Record<string, { key: string; type: "int" | "text" | "bool" }> = {
  DELAI_ALERTE_JOURS: { key: "ALERT_DAYS_BEFORE_EXPIRY", type: "int" },
  CONSERVATION_ANS: { key: "RETENTION_YEARS_AFTER_LEAVE", type: "int" },
  SAUVEGARDES_A_GARDER: { key: "BACKUPS_TO_KEEP", type: "int" },
  CLASSIFICATION: { key: "DATA_CLASSIFICATION", type: "text" },
  MAILS_VOEUX_ACTIFS: { key: "GREETING_EMAILS_ENABLED", type: "bool" },
};

export const NOT_IMPORTED_PARAMETERS: Record<string, string> = {
  EMAILS_ALERTES:
    "non repris : les destinataires des rappels sont définis par fonction dans Binivole.",
  EDITEURS: "non repris : comptes à créer depuis l'administration.",
  DOSSIER_SAUVEGARDE_ID: "non repris : dossier Google Drive, remplacé par le stockage de Binivole.",
  DOSSIER_BENEVOLES_ID: "non repris : dossier Google Drive, remplacé par le stockage de Binivole.",
  VERSION: "non repris : version de l'ancien outil.",
};

async function importSettings(
  db: Tx,
  audit: AuditRecorder,
  rows: SheetRow[],
  out: Collector,
  ctx: ImportContext,
) {
  const S = "Parametres";
  const settings = new Map((await db.setting.findMany()).map((s) => [s.key, s]));
  for (const { row, cells } of rows) {
    const legacyKey = txt(cells, "Clé")?.toUpperCase() ?? null;
    if (!legacyKey) {
      out.reject(S, row, null, "Clé manquante.");
      continue;
    }
    const skipped = NOT_IMPORTED_PARAMETERS[legacyKey];
    if (skipped) {
      out.warn(S, row, legacyKey, `Paramètre ${skipped}`);
      continue;
    }
    const target = PARAMETERS[legacyKey];
    if (!target) {
      out.warn(S, row, legacyKey, "Paramètre inconnu, non repris.");
      continue;
    }
    const raw = cell(cells, "Valeur");
    const parsedValue: Parsed<number | boolean | string | null> =
      target.type === "int"
        ? parseInteger(raw)
        : target.type === "bool"
          ? parseYesNo(raw)
          : { value: cellText(raw) };
    const value = out.take(S, row, legacyKey, "Valeur", parsedValue);
    if (value === null) {
      out.reject(S, row, legacyKey, "Valeur absente ou illisible.");
      continue;
    }
    const current = settings.get(target.key);
    if (!current) {
      if (ctx.apply) {
        const created = await db.setting.create({
          data: {
            key: target.key,
            value,
            description: txt(cells, "Description"),
            createdById: ctx.actorUserId,
          },
        });
        audit.created("Setting", created.id, created, { action: "IMPORT" });
      }
      out.done(S, "created");
      continue;
    }
    if (JSON.stringify(current.value) === JSON.stringify(value)) {
      out.done(S, "unchanged");
      continue;
    }
    if (await locallyModified(db, "Setting", current.id)) {
      out.conflict(S, row, legacyKey, ["value"]);
      continue;
    }
    if (ctx.apply) {
      await db.setting.update({
        where: { id: current.id },
        data: { value, updatedById: ctx.actorUserId },
      });
      audit.updated(
        "Setting",
        current.id,
        { value: current.value },
        { value },
        { action: "IMPORT" },
      );
    }
    out.done(S, "updated");
  }
}

// ---------------------------------------------------------------------------
// Birth and erasure (ADR-084). With the setting OFF and nothing erased, a birth
// is imported like any other value.
// ---------------------------------------------------------------------------

/** What decides on a birth: the NIVOL, and what the page holds. */
interface BirthHolder {
  hasNivol: boolean;
  stored: StoredSensitive | undefined;
  /** Setting ON, something is held but no birth is known anywhere (`unknownBirths`). */
  unknownBirth: UnknownBirth | undefined;
}

const isRealBirth = (birth: Date | null | undefined, today: Date) =>
  !!birth && !isDoubtfulBirth(birth, today);

const NOBODY: ReadonlyMap<string, UnknownBirth> = new Map();

const isErased = (stored: StoredSensitive | undefined) =>
  Boolean(stored?.addressErasedAt ?? stored?.birthErasedAt);

/** The birth no longer enters by the workbook, unless it is a minor's. */
const birthClosed = (holder: BirthHolder, ctx: RunContext) =>
  isErased(holder.stored) || (ctx.erasureOn && holder.hasNivol);

/** The birth of a row. Its text is not quoted in the report once births may be erased. */
function takeBirth(
  out: Collector,
  sheet: SheetName,
  row: number,
  key: string,
  value: Cell,
  holder: BirthHolder,
  ctx: RunContext,
): Date | null {
  const column = "Date de naissance";
  const parsed = parseDay(value);
  if (!ctx.erasureOn && !isErased(holder.stored)) return out.take(sheet, row, key, column, parsed);
  const closed = birthClosed(holder, ctx);
  const doubtful = closed && parsed.value !== null && isDoubtfulBirth(parsed.value, ctx.today);
  if (!parsed.warning && !doubtful) return parsed.value;
  out.warn(
    sheet,
    row,
    key,
    `${column} : Date illisible, ${closed ? "non reprise" : "laissée vide"}.`,
  );
  return null;
}

/**
 * The values of a row without the birth, when it must not enter: absent, never
 * null. A minor's enters, and with the setting ON a date that corrects the page
 * or that nobody knew.
 */
function acceptedSensitive(
  desired: ImportedSensitive,
  holder: BirthHolder,
  ctx: RunContext,
): ImportedSensitive {
  const next = desired.birthDate;
  if (!birthClosed(holder, ctx) || isMinorsBirth(next, ctx.today)) return desired;
  if (ctx.erasureOn && correctsBirth(holder.stored?.birthDate, next, ctx.today)) return desired;
  if (holder.unknownBirth && isRealBirth(desired.birthDate, ctx.today)) return desired;
  const { birthDate: _, ...others } = desired;
  return others;
}

const NO_SENSITIVE = {
  birthDate: null,
  b3CheckedAt: null,
  parentalAuthorization: null,
  parentalAuthorizationDate: null,
};

const sensitiveChanges = (stored: StoredSensitive | undefined, desired: ImportedSensitive) =>
  changes("PersonSensitive", stored ? { ...stored } : NO_SENSITIVE, desired);

/**
 * Setting ON, an adult's birth is about to enter for somebody who was, or may be, a
 * minor: her birth would then be erased. Somebody has to look, so the report says
 * it, without any value.
 */
function warnMaybeMinor(
  out: Collector,
  sheet: SheetName,
  row: number,
  key: string,
  diff: string[],
  desired: ImportedSensitive,
  { stored, unknownBirth }: BirthHolder,
  ctx: RunContext,
): void {
  if (!ctx.erasureOn || !diff.includes("birthDate") || !desired.birthDate) return;
  // The authorisation may come with the same line.
  const authorised = desired.parentalAuthorization === true || !!desired.parentalAuthorizationDate;
  const mayBeMinor = unknownBirth && (unknownBirth.parentInvolved || authorised);
  if (!mayBeMinor && !isMinorsBirth(stored?.birthDate, ctx.today)) return;
  if (isMinorsBirth(desired.birthDate, ctx.today)) return;
  if (isDoubtfulBirth(desired.birthDate, ctx.today)) return;
  out.warn(
    sheet,
    row,
    key,
    mayBeMinor
      ? "Naissance inconnue jusqu'ici, un parent a signé ou donné son autorisation, et le classeur donne une personne majeure : à vérifier."
      : "Naissance d'une personne mineure remplacée par celle d'une personne majeure : à vérifier.",
  );
}

/**
 * Writes the sensitive values of a row (`desired`: as in the workbook). Setting
 * ON, the person is locked and everything is decided again: an erasure may have
 * been committed since the comparison. The birth of a minor who has a NIVOL is
 * marked only if this import created her (`isNew`) or something was already erased:
 * the people already there belong to the command.
 */
async function writeSensitive(
  db: Tx,
  audit: AuditRecorder,
  ctx: RunContext,
  personId: string,
  desired: ImportedSensitive,
  compared: BirthHolder,
  isNew = false,
): Promise<void> {
  const holder = ctx.erasureOn ? await lockSensitiveForImport(db, personId) : compared;
  const { stored } = holder;
  const accepted = acceptedSensitive(desired, holder, ctx);
  const diff = sensitiveChanges(stored, accepted);
  if (stored && diff.length === 0) return;
  const birthWritten = diff.includes("birthDate") && Boolean(accepted.birthDate);
  await writeSensitiveForImport(
    db,
    audit,
    ctx.actorUserId,
    personId,
    // A birth that is there is not erased.
    birthWritten && stored?.birthErasedAt ? { ...accepted, birthErasedAt: null } : accepted,
    stored,
  );
  const mayMark = holder.hasNivol && (isNew || isErased(stored));
  if (birthWritten && mayMark && isMinorsBirth(accepted.birthDate, ctx.today)) {
    await markImported(db, audit, personId, ctx.now);
  }
}

// ---------------------------------------------------------------------------
// Benevoles → Person + PersonSensitive (key: NIVOL)
// ---------------------------------------------------------------------------

async function importVolunteers(
  db: Tx,
  audit: AuditRecorder,
  rows: SheetRow[],
  out: Collector,
  ctx: RunContext,
  people: Map<string, PersonRef>,
) {
  const S = "Benevoles";
  const { retentionYears } = await numericSettings(db);
  const seen = new Map<string, number>();
  const nivols = rows
    .map((r) => normalizeNivol(txt(r.cells, "NIVOL")))
    .filter((n): n is string => n !== null);
  const current = new Map(
    (await db.person.findMany({ where: { nivol: { in: nivols } } })).map((p) => [p.nivol ?? "", p]),
  );
  const sensitive = await loadSensitiveForImport(
    db,
    [...current.values()].map((p) => p.id),
  );
  const unknown = ctx.erasureOn ? await unknownBirths(db, [...sensitive.keys()]) : NOBODY;

  for (const { row, cells } of rows) {
    const rawNivol = txt(cells, "NIVOL");
    const nivol = normalizeNivol(rawNivol);
    if (!rawNivol) {
      out.reject(S, row, null, "NIVOL manquant.");
      continue;
    }
    if (!nivol) {
      out.reject(
        S,
        row,
        rawNivol,
        `NIVOL invalide « ${rawNivol} » (11 chiffres suivis d'une lettre attendus).`,
      );
      continue;
    }
    const firstSeen = seen.get(nivol);
    if (firstSeen !== undefined) {
      out.reject(S, row, nivol, `NIVOL en double : déjà présent ligne ${firstSeen}.`);
      continue;
    }
    seen.set(nivol, row);
    const firstName = txt(cells, "Prénom");
    const lastName = txt(cells, "Nom");
    if (!firstName || !lastName) {
      out.reject(S, row, nivol, "Prénom ou nom manquant.");
      continue;
    }
    const statusParsed = parseStatus(cell(cells, "Statut"));
    if (!statusParsed.value) {
      out.reject(S, row, nivol, statusParsed.warning ?? "Statut manquant.");
      continue;
    }
    const take = <T>(column: string, parsed: Parsed<T>) => out.take(S, row, nivol, column, parsed);
    const modifiedAt = take("Modifié le", parseDay(cell(cells, "Modifié le")));
    let leftAt = take("Date de départ", parseDay(cell(cells, "Date de départ")));
    if (statusParsed.value === "LEFT" && !leftAt) {
      leftAt = modifiedAt ?? ctx.today;
      out.warn(
        S,
        row,
        nivol,
        `Parti(e) sans date de départ : date de départ fixée au ${modifiedAt ? "« Modifié le »" : "jour de l'import"}.`,
      );
    }
    const person = current.get(nivol);
    // The same departure imported again keeps its purge date, as in the app when the setting
    // changes. A date still missing is filled by `pnpm purge:dates`.
    const sameDeparture =
      person?.status === "LEFT" && person.leftAt?.getTime() === leftAt?.getTime();
    const purgeDate =
      statusParsed.value !== "LEFT" || !leftAt
        ? null
        : sameDeparture
          ? person.purgeEligibleAt
          : purgeEligibleAt(leftAt, retentionYears);
    const desired = {
      nivol,
      firstName,
      lastName,
      email: normalizeEmailCell(cell(cells, "E-mail")),
      phone: take("Téléphone", parsePhoneCell(cell(cells, "Téléphone"))),
      status: statusParsed.value,
      entryDate: take("Date d'entrée", parseDay(cell(cells, "Date d'entrée"))),
      leftAt,
      purgeEligibleAt: purgeDate,
      isMember: take("Adhérent", parseYesNo(cell(cells, "Adhérent"))),
      aptitude: take("Aptitude (Pegass)", parseAptitude(cell(cells, "Aptitude (Pegass)"))),
      aptitudeDate: take("Date aptitude", parseDay(cell(cells, "Date aptitude"))),
      otherAasc: take("Autre AASC", parseYesNo(cell(cells, "Autre AASC"))),
      isTrainer: take("Formateur", parseYesNo(cell(cells, "Formateur"))),
      regularMinorSupervisor: take(
        "Encadrant régulier mineurs",
        parseYesNo(cell(cells, "Encadrant régulier mineurs")),
      ),
      notes: txt(cells, "Notes"),
      legacyDriveFolderId: txt(cells, "Dossier Drive"),
      legacyImport: true,
    } satisfies Prisma.PersonUncheckedCreateInput;
    const holder: BirthHolder = {
      hasNivol: true,
      stored: person ? sensitive.get(person.id) : undefined,
      unknownBirth: person ? unknown.get(person.id) : undefined,
    };
    const birthCell = cell(cells, "Date de naissance");
    const desiredSensitive: ImportedSensitive = {
      birthDate: takeBirth(out, S, row, nivol, birthCell, holder, ctx),
      b3CheckedAt: take("Date vérif. B3", parseDay(cell(cells, "Date vérif. B3"))),
      parentalAuthorization: take(
        "Autorisation parentale",
        parseYesNo(cell(cells, "Autorisation parentale")),
      ),
      parentalAuthorizationDate: take(
        "Date autorisation",
        parseDay(cell(cells, "Date autorisation")),
      ),
    };
    const legacy = {
      modifiedAt: modifiedAt?.toISOString().slice(0, 10) ?? null,
      modifiedBy: txt(cells, "Modifié par"),
    };

    const outcome = await upsertPerson(
      db,
      audit,
      ctx,
      S,
      row,
      nivol,
      out,
      person,
      desired,
      desiredSensitive,
      holder,
      legacy,
    );
    const birthDate = acceptedSensitive(desiredSensitive, holder, ctx).birthDate ?? null;
    if (outcome === null) {
      people.set(nivol, { id: person?.id ?? null, birthDate });
      continue;
    }
    people.set(nivol, { id: outcome.id, birthDate });
    out.done(S, outcome.outcome);
    if (outcome.outcome !== "unchanged") out.personCount += 1;
  }
}

type PersonRow = Prisma.PersonGetPayload<object>;

/**
 * Creates or updates a person and her sensitive values. Returns null on a
 * conflict (already reported), else the outcome and id (null in simulation
 * for a new person).
 */
async function upsertPerson(
  db: Tx,
  audit: AuditRecorder,
  ctx: RunContext,
  sheet: SheetName,
  row: number,
  key: string,
  out: Collector,
  person: PersonRow | undefined,
  desired: Prisma.PersonUncheckedCreateInput & Record<string, unknown>,
  desiredSensitive: ImportedSensitive,
  holder: BirthHolder,
  legacy: Record<string, string | null>,
): Promise<{ outcome: Outcome; id: string | null } | null> {
  if (!person) {
    if (!ctx.apply) return { outcome: "created", id: null };
    const created = await db.person.create({
      data: { ...desired, createdById: ctx.actorUserId, updatedById: ctx.actorUserId },
    });
    audit.created("Person", created.id, { ...created, legacy }, { action: "IMPORT" });
    await writeSensitive(db, audit, ctx, created.id, desiredSensitive, holder, true);
    return { outcome: "created", id: created.id };
  }
  const { stored } = holder;
  const personDiff = changes("Person", pick(person, Object.keys(desired)), desired);
  const sensitiveDiff = sensitiveChanges(stored, acceptedSensitive(desiredSensitive, holder, ctx));
  if (personDiff.length === 0 && sensitiveDiff.length === 0)
    return { outcome: "unchanged", id: person.id };
  const conflict =
    (personDiff.length > 0 && (await locallyModified(db, "Person", person.id))) ||
    (sensitiveDiff.length > 0 &&
      stored !== undefined &&
      (await sensitiveModified(db, person.id, stored.id)));
  if (conflict) {
    out.conflict(sheet, row, key, [...personDiff, ...sensitiveDiff]);
    return null;
  }
  warnMaybeMinor(out, sheet, row, key, sensitiveDiff, desiredSensitive, holder, ctx);
  if (ctx.apply) {
    if (personDiff.length > 0) {
      const data = Object.fromEntries(personDiff.map((f) => [f, desired[f]]));
      const after = await db.person.update({
        where: { id: person.id },
        data: { ...data, updatedById: ctx.actorUserId },
      });
      audit.updated("Person", person.id, person, pick(after, personDiff), { action: "IMPORT" });
      audit.log({
        action: "IMPORT",
        entity: "Person",
        entityId: person.id,
        field: "legacy",
        newValue: legacy,
      });
    }
    if (sensitiveDiff.length > 0) {
      await writeSensitive(db, audit, ctx, person.id, desiredSensitive, holder);
    }
  }
  return { outcome: "updated", id: person.id };
}

// ---------------------------------------------------------------------------
// Prospects → Person (CANDIDATE) + Candidacy (key: ID → Candidacy.legacyRef)
// ---------------------------------------------------------------------------

const CANDIDACY_FIELDS = [
  "stage",
  "source",
  "interest",
  "firstContactAt",
  "nextAction",
  "followUpAt",
  "closedAt",
];

async function importProspects(
  db: Tx,
  audit: AuditRecorder,
  rows: SheetRow[],
  out: Collector,
  ctx: RunContext,
  people: Map<string, PersonRef>,
) {
  const S = "Prospects";
  const ids = rows.map((r) => txt(r.cells, "ID")).filter((v): v is string => v !== null);
  const candidacies = new Map(
    (
      await db.candidacy.findMany({ where: { legacyRef: { in: ids } }, include: { person: true } })
    ).map((c) => [c.legacyRef ?? "", c]),
  );
  const sensitive = await loadSensitiveForImport(
    db,
    [...candidacies.values()].map((c) => c.personId),
  );
  const unknown = ctx.erasureOn ? await unknownBirths(db, [...sensitive.keys()]) : NOBODY;
  const seen = new Map<string, number>();

  for (const { row, cells } of rows) {
    const id = txt(cells, "ID");
    if (!id) {
      out.reject(S, row, null, "ID manquant.");
      continue;
    }
    const first = seen.get(id);
    if (first !== undefined) {
      out.reject(S, row, id, `ID en double : déjà présent ligne ${first}.`);
      continue;
    }
    seen.set(id, row);
    const take = <T>(column: string, parsed: Parsed<T>) => out.take(S, row, id, column, parsed);
    const firstName = txt(cells, "Prénom");
    const lastName = txt(cells, "Nom");
    if (!firstName || !lastName) {
      out.reject(S, row, id, "Prénom ou nom manquant.");
      continue;
    }
    const rawNivol = txt(cells, "NIVOL attribué");
    const nivol = normalizeNivol(rawNivol);
    if (rawNivol && !nivol)
      out.warn(S, row, id, `NIVOL attribué invalide « ${rawNivol} », ignoré.`);
    const linked = nivol ? people.get(nivol) : undefined;
    if (nivol && !linked)
      out.warn(
        S,
        row,
        id,
        `NIVOL attribué ${nivol} absent de l'onglet Benevoles : rattachement impossible.`,
      );

    const stageText = txt(cells, "Étape");
    const stageParsed = parseStage(cell(cells, "Étape"));
    if (stageText && !stageParsed.value)
      out.warn(S, row, id, `Étape inconnue « ${stageText} » : « Premier contact » retenu.`);
    const modifiedAt = take("Modifié le", parseInstant(cell(cells, "Modifié le")));
    const savedAt = take("Saisi le", parseInstant(cell(cells, "Saisi le")));
    const firstContactDay = take(
      "Date de premier contact",
      parseDay(cell(cells, "Date de premier contact")),
    );
    const desired = {
      stage: linked ? ("DONE" as const) : (stageParsed.value ?? "FIRST_CONTACT"),
      source: txt(cells, "Source"),
      interest: txt(cells, "Intérêt"),
      firstContactAt: firstContactDay ? parisMidnight(firstContactDay) : null,
      nextAction: txt(cells, "Prochaine action"),
      followUpAt: take("Date de relance", parseDay(cell(cells, "Date de relance"))),
      closedAt: linked ? (modifiedAt ?? savedAt ?? ctx.now) : null,
    };
    const desiredPerson = {
      firstName,
      lastName,
      email: normalizeEmailCell(cell(cells, "E-mail")),
      phone: take("Téléphone", parsePhoneCell(cell(cells, "Téléphone"))),
      notes: txt(cells, "Notes"),
    };
    const existing = candidacies.get(id);
    const holder: BirthHolder = {
      hasNivol: existing ? existing.person.nivol !== null : linked !== undefined,
      stored: existing ? sensitive.get(existing.personId) : undefined,
      unknownBirth: existing ? unknown.get(existing.personId) : undefined,
    };
    const birthCell = cell(cells, "Date de naissance");
    const desiredSensitive: ImportedSensitive = {
      birthDate: takeBirth(out, S, row, id, birthCell, holder, ctx),
    };
    const legacy = {
      savedAt: savedAt?.toISOString() ?? null,
      savedBy: txt(cells, "Saisi par"),
      modifiedAt: modifiedAt?.toISOString() ?? null,
      modifiedBy: txt(cells, "Modifié par"),
    };
    if (!existing) {
      if (ctx.apply) {
        let personId = linked?.id ?? null;
        if (!personId) {
          const person = await db.person.create({
            data: {
              ...desiredPerson,
              status: "CANDIDATE",
              legacyImport: true,
              createdById: ctx.actorUserId,
              updatedById: ctx.actorUserId,
            },
          });
          audit.created("Person", person.id, { ...person, legacy }, { action: "IMPORT" });
          await writeSensitive(db, audit, ctx, person.id, desiredSensitive, holder, true);
          personId = person.id;
        }
        const candidacy = await db.candidacy.create({
          data: {
            ...desired,
            personId,
            legacyRef: id,
            createdAt: savedAt ?? ctx.now,
            createdById: ctx.actorUserId,
            updatedById: ctx.actorUserId,
          },
        });
        audit.created("Candidacy", candidacy.id, { ...candidacy, legacy }, { action: "IMPORT" });
      }
      if (!linked) out.personCount += 1;
      out.done(S, "created");
      continue;
    }

    const candidacyDiff = changes("Candidacy", pick(existing, CANDIDACY_FIELDS), desired);
    // The person of a linked prospect comes from Benevoles: never overwritten from here.
    const ownPerson = existing.person.nivol === null;
    const personDiff = ownPerson
      ? changes("Person", pick(existing.person, Object.keys(desiredPerson)), desiredPerson)
      : [];
    const sensitiveDiff = ownPerson
      ? sensitiveChanges(holder.stored, acceptedSensitive(desiredSensitive, holder, ctx))
      : [];
    if (candidacyDiff.length + personDiff.length + sensitiveDiff.length === 0) {
      out.done(S, "unchanged");
      continue;
    }
    const page = sensitive.get(existing.personId);
    const conflict =
      (candidacyDiff.length > 0 && (await locallyModified(db, "Candidacy", existing.id))) ||
      (personDiff.length > 0 && (await locallyModified(db, "Person", existing.personId))) ||
      (sensitiveDiff.length > 0 &&
        page !== undefined &&
        (await sensitiveModified(db, existing.personId, page.id)));
    if (conflict) {
      out.conflict(S, row, id, [...candidacyDiff, ...personDiff, ...sensitiveDiff]);
      continue;
    }
    warnMaybeMinor(out, S, row, id, sensitiveDiff, desiredSensitive, holder, ctx);
    if (ctx.apply) {
      if (candidacyDiff.length > 0) {
        const data = Object.fromEntries(
          candidacyDiff.map((f) => [f, desired[f as keyof typeof desired]]),
        );
        await db.candidacy.update({
          where: { id: existing.id },
          data: { ...data, updatedById: ctx.actorUserId },
        });
        audit.updated("Candidacy", existing.id, existing, data, { action: "IMPORT" });
      }
      if (personDiff.length > 0) {
        const data = Object.fromEntries(
          personDiff.map((f) => [f, desiredPerson[f as keyof typeof desiredPerson]]),
        );
        await db.person.update({
          where: { id: existing.personId },
          data: { ...data, updatedById: ctx.actorUserId },
        });
        audit.updated("Person", existing.personId, existing.person, data, { action: "IMPORT" });
      }
      if (sensitiveDiff.length > 0) {
        await writeSensitive(db, audit, ctx, existing.personId, desiredSensitive, holder);
      }
    }
    if (personDiff.length + sensitiveDiff.length > 0) out.personCount += 1;
    out.done(S, "updated");
  }
}

// ---------------------------------------------------------------------------
// Sessions → TrainingRecord (key: ID → legacyRef)
// ---------------------------------------------------------------------------

const RECORD_FIELDS = [
  "personId",
  "referenceId",
  "date",
  "result",
  "place",
  "pegassUrl",
  "comment",
  "expiresAt",
];

async function importTrainings(
  db: Tx,
  audit: AuditRecorder,
  rows: SheetRow[],
  out: Collector,
  ctx: ImportContext,
  people: Map<string, PersonRef>,
) {
  const S = "Sessions";
  const references = new Map((await db.referenceItem.findMany()).map((r) => [r.code, r]));
  const ids = rows.map((r) => txt(r.cells, "ID")).filter((v): v is string => v !== null);
  const records = new Map(
    (await db.trainingRecord.findMany({ where: { legacyRef: { in: ids } } })).map((r) => [
      r.legacyRef ?? "",
      r,
    ]),
  );
  const seen = new Map<string, number>();

  for (const { row, cells } of rows) {
    const id = txt(cells, "ID");
    if (!id) {
      out.reject(S, row, null, "ID manquant.");
      continue;
    }
    const first = seen.get(id);
    if (first !== undefined) {
      out.reject(S, row, id, `ID en double : déjà présent ligne ${first}.`);
      continue;
    }
    seen.set(id, row);
    const rawNivol = txt(cells, "NIVOL");
    const nivol = normalizeNivol(rawNivol);
    if (!nivol) {
      out.reject(S, row, id, rawNivol ? `NIVOL invalide « ${rawNivol} ».` : "NIVOL manquant.");
      continue;
    }
    const person = people.get(nivol);
    if (!person) {
      out.reject(
        S,
        row,
        id,
        `NIVOL inconnu ${nivol} (absent de l'onglet Benevoles et de Binivole).`,
      );
      continue;
    }
    const code = txt(cells, "Code")?.toUpperCase() ?? null;
    const reference = code ? references.get(code) : undefined;
    if (!reference) {
      out.reject(
        S,
        row,
        id,
        code ? `Code inconnu « ${code} » (absent du référentiel).` : "Code manquant.",
      );
      continue;
    }
    if (reference.kind === "FUNCTION") {
      out.reject(
        S,
        row,
        id,
        `Le code ${code ?? ""} est une fonction : à saisir dans l'onglet Formations de la fiche.`,
      );
      continue;
    }
    const take = <T>(column: string, parsed: Parsed<T>) => out.take(S, row, id, column, parsed);
    const date = take("Date", parseDay(cell(cells, "Date")));
    const resultText = txt(cells, "Résultat");
    const resultParsed = parseResult(cell(cells, "Résultat"));
    if (resultText && !resultParsed.value)
      out.warn(S, row, id, `Résultat inconnu « ${resultText} » : « À confirmer » retenu.`);
    const result = resultParsed.value ?? "TO_CONFIRM";
    const savedAt = take("Saisi le", parseInstant(cell(cells, "Saisi le")));
    const desired = {
      personId: person.id ?? `pending:${nivol}`,
      referenceId: reference.id,
      date,
      result,
      place: txt(cells, "Organisme / lieu"),
      pegassUrl: txt(cells, "Lien Pegass"),
      comment: txt(cells, "Commentaire"),
      expiresAt:
        result === "PASSED"
          ? computeExpiresAt(
              {
                validityMonths: reference.validityMonths,
                expiresEndOfYear: reference.expiresEndOfYear,
              },
              date,
            )
          : null,
    };
    const legacy = { savedAt: savedAt?.toISOString() ?? null, savedBy: txt(cells, "Saisi par") };
    const existing = records.get(id);
    if (!existing) {
      if (ctx.apply && person.id) {
        const created = await db.trainingRecord.create({
          data: {
            ...desired,
            personId: person.id,
            legacyRef: id,
            createdAt: savedAt ?? ctx.now,
            createdById: ctx.actorUserId,
            updatedById: ctx.actorUserId,
          },
        });
        audit.created("TrainingRecord", created.id, { ...created, legacy }, { action: "IMPORT" });
      }
      out.done(S, "created");
      continue;
    }
    const diff = changes("TrainingRecord", pick(existing, RECORD_FIELDS), desired);
    if (diff.length === 0) {
      out.done(S, "unchanged");
      continue;
    }
    if (await locallyModified(db, "TrainingRecord", existing.id)) {
      out.conflict(S, row, id, diff);
      continue;
    }
    if (ctx.apply) {
      const data = Object.fromEntries(diff.map((f) => [f, desired[f as keyof typeof desired]]));
      await db.trainingRecord.update({
        where: { id: existing.id },
        data: { ...data, updatedById: ctx.actorUserId },
      });
      audit.updated("TrainingRecord", existing.id, existing, data, { action: "IMPORT" });
    }
    out.done(S, "updated");
  }
}

// ---------------------------------------------------------------------------
// Fonctions → Appointment (key: ID → legacyRef)
// ---------------------------------------------------------------------------

const APPOINTMENT_FIELDS = [
  "personId",
  "referenceId",
  "startDate",
  "endDate",
  "authorizedBy",
  "decisionRef",
  "comment",
  "cancelledAt",
  "cancelledById",
  "cancelReason",
];

function ageOn(birthDate: Date, day: Date): number {
  let age = day.getUTCFullYear() - birthDate.getUTCFullYear();
  const beforeBirthday =
    day.getUTCMonth() < birthDate.getUTCMonth() ||
    (day.getUTCMonth() === birthDate.getUTCMonth() && day.getUTCDate() < birthDate.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

async function importAppointments(
  db: Tx,
  audit: AuditRecorder,
  rows: SheetRow[],
  out: Collector,
  ctx: ImportContext,
  people: Map<string, PersonRef>,
) {
  const S = "Fonctions";
  const references = new Map((await db.referenceItem.findMany()).map((r) => [r.code, r]));
  const users = new Map(
    (await db.user.findMany({ select: { id: true, email: true } })).map((u) => [u.email, u.id]),
  );
  const ids = rows.map((r) => txt(r.cells, "ID")).filter((v): v is string => v !== null);
  const appointments = new Map(
    (await db.appointment.findMany({ where: { legacyRef: { in: ids } } })).map((a) => [
      a.legacyRef ?? "",
      a,
    ]),
  );
  const sensitiveBirth = await loadSensitiveForImport(
    db,
    [...people.values()].map((p) => p.id).filter((v): v is string => v !== null),
  );
  const seen = new Map<string, number>();

  for (const { row, cells } of rows) {
    const id = txt(cells, "ID");
    if (!id) {
      out.reject(S, row, null, "ID manquant.");
      continue;
    }
    const first = seen.get(id);
    if (first !== undefined) {
      out.reject(S, row, id, `ID en double : déjà présent ligne ${first}.`);
      continue;
    }
    seen.set(id, row);
    const rawNivol = txt(cells, "NIVOL");
    const nivol = normalizeNivol(rawNivol);
    if (!nivol) {
      out.reject(S, row, id, rawNivol ? `NIVOL invalide « ${rawNivol} ».` : "NIVOL manquant.");
      continue;
    }
    const person = people.get(nivol);
    if (!person) {
      out.reject(
        S,
        row,
        id,
        `NIVOL inconnu ${nivol} (absent de l'onglet Benevoles et de Binivole).`,
      );
      continue;
    }
    const code = txt(cells, "Fonction")?.toUpperCase() ?? null;
    const reference = code ? references.get(code) : undefined;
    if (!reference) {
      out.reject(
        S,
        row,
        id,
        code ? `Fonction inconnue « ${code} » (absente du référentiel).` : "Fonction manquante.",
      );
      continue;
    }
    if (reference.kind !== "FUNCTION") {
      out.reject(S, row, id, `Le code ${code ?? ""} est une formation, pas une fonction.`);
      continue;
    }
    const take = <T>(column: string, parsed: Parsed<T>) => out.take(S, row, id, column, parsed);
    const startDate = take("Date de début", parseDay(cell(cells, "Date de début")));
    const cancellation = take("Annulée", parseCancellation(cell(cells, "Annulée"), ctx.today));
    let cancelledById: string | null = null;
    let cancelReason: string | null = null;
    if (cancellation) {
      cancelledById = cancellation.email ? (users.get(cancellation.email) ?? null) : null;
      cancelReason =
        cancellation.email && !cancelledById
          ? `${cancellation.email} : ${cancellation.reason}`
          : cancellation.reason;
    }
    const birthDate =
      person.birthDate ?? (person.id ? (sensitiveBirth.get(person.id)?.birthDate ?? null) : null);
    if (
      reference.forbiddenForMinors &&
      birthDate &&
      ageOn(birthDate, startDate ?? ctx.today) < 18
    ) {
      out.warn(
        S,
        row,
        id,
        `Nomination d'un mineur à ${reference.code}, fonction interdite aux mineurs : historique repris tel quel, à vérifier.`,
      );
    }
    const savedAt = take("Saisi le", parseInstant(cell(cells, "Saisi le")));
    const desired = {
      personId: person.id ?? `pending:${nivol}`,
      referenceId: reference.id,
      startDate,
      endDate: take("Date de fin", parseDay(cell(cells, "Date de fin"))),
      authorizedBy: txt(cells, "Autorisée par"),
      decisionRef: txt(cells, "Référence décision"),
      comment: txt(cells, "Commentaire"),
      cancelledAt: cancellation?.at ?? null,
      cancelledById,
      cancelReason,
    };
    const legacy = { savedAt: savedAt?.toISOString() ?? null, savedBy: txt(cells, "Saisi par") };
    const existing = appointments.get(id);
    if (!existing) {
      if (ctx.apply && person.id) {
        const created = await db.appointment.create({
          data: {
            ...desired,
            personId: person.id,
            legacyRef: id,
            createdAt: savedAt ?? ctx.now,
            createdById: ctx.actorUserId,
            updatedById: ctx.actorUserId,
          },
        });
        audit.created("Appointment", created.id, { ...created, legacy }, { action: "IMPORT" });
      }
      out.done(S, "created");
      continue;
    }
    const diff = changes("Appointment", pick(existing, APPOINTMENT_FIELDS), desired);
    if (diff.length === 0) {
      out.done(S, "unchanged");
      continue;
    }
    if (await locallyModified(db, "Appointment", existing.id)) {
      out.conflict(S, row, id, diff);
      continue;
    }
    if (ctx.apply) {
      const data = Object.fromEntries(diff.map((f) => [f, desired[f as keyof typeof desired]]));
      await db.appointment.update({
        where: { id: existing.id },
        data: { ...data, updatedById: ctx.actorUserId },
      });
      audit.updated("Appointment", existing.id, existing, data, { action: "IMPORT" });
    }
    out.done(S, "updated");
  }
}

// ---------------------------------------------------------------------------
// Journal → AuditLog (key: SHA-256 of the masked row → legacyHash)
// ---------------------------------------------------------------------------

async function importJournal(db: Tx, rows: SheetRow[], out: Collector, ctx: ImportContext) {
  const S = "Journal";
  const prepared = rows.map(({ row, cells }) => {
    const at = parseInstant(cell(cells, "Horodatage"));
    const journal: JournalRow = {
      at: at.value?.toISOString() ?? txt(cells, "Horodatage"),
      user: txt(cells, "Utilisateur"),
      action: txt(cells, "Action"),
      table: txt(cells, "Table"),
      key: txt(cells, "Clé"),
      field: txt(cells, "Champ"),
      oldValue: journalValueText(cell(cells, "Ancienne valeur"), txt(cells, "Champ")),
      newValue: journalValueText(cell(cells, "Nouvelle valeur"), txt(cells, "Champ")),
    };
    return { row, at, journal, hash: journalHash(journal) };
  });
  const known = new Set(
    (
      await db.auditLog.findMany({
        where: { legacyHash: { in: prepared.map((p) => p.hash) } },
        select: { legacyHash: true },
      })
    ).map((a) => a.legacyHash),
  );
  for (const { row, at, journal, hash } of prepared) {
    if (at.warning || !at.value)
      out.warn(S, row, null, `Horodatage : ${at.warning ?? "absent"} Date de l'import retenue.`);
    if (known.has(hash)) {
      out.done(S, "unchanged");
      continue;
    }
    known.add(hash);
    const masked = maskJournalRow(journal);
    if (ctx.apply) {
      await db.auditLog.create({
        data: {
          at: at.value ?? ctx.now,
          actorId: null,
          actorLabel: masked.user ?? "Import",
          action: "IMPORT",
          legacyAction: masked.action,
          // System actions (« Sauvegarde »…) have no table nor key: entity stays null.
          entity: masked.table,
          entityId: masked.key,
          field: masked.field,
          oldValue: masked.oldValue ?? undefined,
          newValue: masked.newValue ?? undefined,
          legacyHash: hash,
        },
      });
    }
    out.done(S, "created");
  }
}
