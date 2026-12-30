import { withAudit, type Actor, type AuditRecorder } from "../audit";
import { erasureSwitch } from "../automationSettings";
import type { Db, DbOrTx, Tx } from "../db";
import { attestationFiled, type FiledAttestation } from "../dossier/signing";
import type { WaitReason } from "../erasure";
import { errorKind } from "../errors";
import { countQuotedBirths, maskQuotedBirths } from "../import/quotedBirths";
import { lockArrival } from "../locks";
import {
  eraseIfReady,
  erasureForecast,
  hasOldMark,
  lockPerson,
  markedOldestFirst,
  markForErasure,
  unmarkErasure,
  type ErasureForecast,
} from "../sensitive";
import type { StorageService } from "../storage/types";

/**
 * `pnpm sensitive:erase` (ADR-084, docs/rgpd.md): the address, the
 * birth and the people to notify of those who had their NIVOL before the setting
 * was ON, or who were erased before the people to notify were (ADR-093). **Final: only a backup
 * gives them back.** No screen, deployment, migration, seed nor daily task runs it.
 *
 * Without `--write` it only counts, in a transaction the database itself keeps
 * read-only. To write, it needs the setting ON, `--write`, the exact number in
 * `--count`, and the same number typed once more after it has said which database
 * it is connected to. It then counts again under the locks of these people, and
 * erases one person per transaction, through `markForErasure` and `eraseIfReady`
 * only. It stops at the first error; run again, it does what is left.
 *
 * `--births-only` narrows both the count and the erasure to the births (page and
 * dossiers): addresses, people to notify and marks stay as they are.
 *
 * What goes is what was counted: somebody who holds something more by then is
 * left alone, or everything is refused. The import reports to mask are part of it.
 *
 * Minors are never touched, nor anybody without a birth date or with something
 * missing or unreadable.
 * Prints numbers and reasons: never a name, a reference, a date or a value.
 */

export interface ErasureCommandIo {
  /** Connection address: only its host is shown. */
  url: string;
  storage: () => StorageService;
  print: (line: string) => void;
  ask: (question: string) => Promise<string>;
}

const CLI: Actor = { userId: null, label: "CLI" };
const USAGE =
  "Usage : pnpm sensitive:erase [--old-marks | --births-only] [--write --count=NOMBRE]. Rien n'est écrit.";
/** Counting a few hundred people takes seconds; a slow storage takes longer. */
const COUNTING = { timeout: 600_000, maxWait: 10_000 };

interface Options {
  oldMarks: boolean;
  birthsOnly: boolean;
  /** Null: only count. */
  count: number | null;
}

function parseOptions(args: readonly string[]): Options | null {
  const counts = args.filter((a) => /^--count=\d{1,9}$/.test(a));
  const flags = args.filter((a) => ["--write", "--old-marks", "--births-only"].includes(a));
  const write = flags.includes("--write");
  if (
    counts.length + flags.length !== args.length ||
    new Set(flags).size !== flags.length ||
    (flags.includes("--old-marks") && flags.includes("--births-only")) ||
    counts.length !== (write ? 1 : 0)
  )
    return null;
  return {
    oldMarks: flags.includes("--old-marks"),
    birthsOnly: flags.includes("--births-only"),
    count: write ? Number(counts[0]?.slice("--count=".length)) : null,
  };
}

/** Returns the exit code: 0 when everything asked for was done. */
export async function sensitiveErasureCommand(
  db: Db,
  args: readonly string[],
  io: ErasureCommandIo,
): Promise<number> {
  const options = parseOptions(args);
  if (!options) {
    io.print(USAGE);
    return 1;
  }
  const [server] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  io.print(`Base : ${server?.name ?? "inconnue"}, sur l'hôte ${new URL(io.url).hostname}`);
  return options.oldMarks ? clearOldMarks(db, options, io) : erasePeople(db, options, io);
}

const readOnly = <T>(db: Db, fn: (tx: Tx) => Promise<T>) =>
  db.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return fn(tx);
  }, COUNTING);

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

const refuse = (io: ErasureCommandIo, why: string) => {
  io.print(`Refusé : ${why} Rien n'est écrit.`);
  return 1;
};

const CHANGED = "Les fiches concernées ont changé depuis le comptage. Relance sans option.";
const WRONG_NUMBER = "ce n'est pas le nombre trouvé.";

/** The number, typed after everything above has been read. */
const confirmed = async (io: ErasureCommandIo, count: number) =>
  (await io.ask("Tape le nombre de fiches pour confirmer : ")).trim() === String(count);

/** One transaction per person. Stops at the first error, which leaves that person as she was. */
async function oneByOne(
  io: ErasureCommandIo,
  ids: readonly string[],
  what: string,
  one: (personId: string) => Promise<boolean>,
): Promise<boolean> {
  let done = 0;
  let left = 0;
  let complete = true;
  for (const personId of ids) {
    try {
      if (await one(personId)) done += 1;
      else left += 1;
    } catch (error) {
      io.print(
        error instanceof SwitchedOff
          ? "Arrêt : le réglage n'est plus activé."
          : `Arrêt : une erreur est survenue (${errorKind(error)}).`,
      );
      complete = false;
      break;
    }
  }
  io.print(`${what} : ${String(done)} sur ${String(ids.length)}.`);
  if (left > 0) io.print(`Laissées, elles ont changé entre-temps : ${String(left)}`);
  if (!complete) io.print("Relance sans option pour recompter avant de continuer.");
  return complete;
}

class SwitchedOff extends Error {}
/** Thrown to mask no report: more of them than what was agreed. */
class MoreReports extends Error {}
/** Thrown to cancel the transaction of a person who turned out not to be ready. */
class NotReady extends Error {}

// --- People already here -------------------------------------------------------

const WAIT_LABELS: [WaitReason | "ATTESTATION_FILE", string][] = [
  ["OPEN_CANDIDACY", "Candidature en cours"],
  ["DOSSIER_IN_PROGRESS", "Dossier en cours"],
  ["ATTESTATION", "Attestation pas encore rangée"],
  ["ATTESTATION_FILE", "Fichier de l'attestation introuvable ou différent"],
  ["ATTESTATION_BIRTH", "Dossier signé sans date de naissance"],
  ["UNREADABLE", "Date de naissance illisible, à regarder à la main"],
];

const REPORTS = "Rapports d'import qui citent une naissance";

type Filed = Map<string, FiledAttestation | null>;

const peopleWithNivol = async (db: DbOrTx) =>
  (
    await db.person.findMany({
      where: { nivol: { not: null } },
      orderBy: { id: "asc" },
      select: { id: true },
    })
  ).map((p) => p.id);

async function forecasts(db: DbOrTx, ids: readonly string[], filed: Filed) {
  const now = new Date();
  const all: { id: string; forecast: ErasureForecast }[] = [];
  for (const id of ids)
    all.push({ id, forecast: await erasureForecast(db, id, filed.get(id) ?? null, now) });
  return all;
}

type Ready = Extract<ErasureForecast, { status: "READY" }>;
/** What would go, one name per kind and place. Empty: nothing for this person. */
const goes = ({ places }: Ready, birthsOnly: boolean): string[] =>
  (["page", "dossiers"] as const).flatMap((place) =>
    (birthsOnly ? (["birth"] as const) : (["address", "birth", "contacts"] as const)).flatMap(
      (kind) => (places[place][kind] ? [`${place}.${kind}`] : []),
    ),
  );

/** The people concerned and what each would lose: what is agreed. */
type Agreed = { id: string; goes: string }[];
const agreed = (all: Awaited<ReturnType<typeof forecasts>>, birthsOnly: boolean): Agreed =>
  all.flatMap(({ id, forecast }) => {
    const what = forecast.status === "READY" ? goes(forecast, birthsOnly).join() : "";
    return what ? [{ id, goes: what }] : [];
  });
const asLines = (people: Agreed) => people.map((p) => `${p.id} ${p.goes}`);

function printPeople(
  io: ErasureCommandIo,
  all: Awaited<ReturnType<typeof forecasts>>,
  reports: number,
  birthsOnly: boolean,
) {
  const count = (keep: (f: ErasureForecast) => boolean) =>
    String(all.filter((p) => keep(p.forecast)).length);
  const ready = agreed(all, birthsOnly).length;
  const kind = (label: string, name: "address" | "birth" | "contacts") => [
    `  ${label} : ${count((f) => f.status === "READY" && f[name])}`,
    `    Sur la fiche : ${count((f) => f.status === "READY" && f.places.page[name])}`,
    `    Dans un dossier en ligne : ${count((f) => f.status === "READY" && f.places.dossiers[name])}`,
  ];
  for (const line of [
    `Fiches avec un NIVOL : ${String(all.length)}`,
    `  Déjà sans adresse, naissance ni personne à prévenir : ${count((f) => f.status === "EMPTY")}`,
    "Laissées telles quelles :",
    `  Mineurs, rien n'est touché : ${count((f) => f.status === "MINOR")}`,
    `  Naissance inconnue : ${count((f) => f.status === "BIRTH_UNKNOWN")}`,
    "    Saisis-la, ou décide à part avec le responsable du projet.",
    ...WAIT_LABELS.map(
      ([reason, label]) =>
        `  ${label} : ${count((f) => f.status === "WAITING" && f.reason === reason)}`,
    ),
    ...(birthsOnly ? ["Seulement les naissances : ni adresse, ni personne à prévenir."] : []),
    "À effacer (une personne peut compter sur la fiche et dans un dossier) :",
    ...(birthsOnly ? [] : kind("Adresses", "address")),
    ...kind("Naissances", "birth"),
    ...(birthsOnly ? [] : kind("Personnes à prévenir", "contacts")),
    `  Sans dossier en ligne, donc sans attestation à ranger : ${count((f) => f.status === "READY" && f.onPaper && goes(f, birthsOnly).length > 0)}`,
    `${REPORTS} : ${String(reports)}`,
    ready === 1 ? "1 fiche serait modifiée." : `${String(ready)} fiches seraient modifiées.`,
  ])
    io.print(line);
}

async function erasePeople(
  db: Db,
  { count, birthsOnly }: Options,
  io: ErasureCommandIo,
): Promise<number> {
  const filed: Filed = new Map();
  const { all, reports } = await readOnly(db, async (tx) => {
    const ids = await peopleWithNivol(tx);
    for (const id of ids) filed.set(id, await attestationFiled(tx, io.storage(), id));
    return { all: await forecasts(tx, ids, filed), reports: await countQuotedBirths(tx) };
  });
  printPeople(io, all, reports, birthsOnly);
  if (count === null) {
    io.print("Rien n'est écrit.");
    return 0;
  }

  const counted = agreed(all, birthsOnly);
  const on = await db.$transaction(async (tx) => (await erasureSwitch(tx)).on);
  if (!on)
    return refuse(
      io,
      "le réglage « Effacer l'adresse, la naissance et les personnes à prévenir » n'est pas activé.",
    );
  if (count !== counted.length) return refuse(io, WRONG_NUMBER);
  if (counted.length === 0 && reports === 0) {
    io.print("Rien à faire.");
    return 0;
  }
  io.print("ATTENTION : l'effacement est définitif.");
  io.print("Il faut une sauvegarde de la base, faite juste avant et vérifiée.");
  io.print("Sans elle, rien ne pourra être récupéré.");
  if (!(await confirmed(io, count))) return refuse(io, WRONG_NUMBER);

  const locked = await countUnderLock(db, filed, birthsOnly);
  if (typeof locked === "string") return refuse(io, locked);
  if (!sameIds(asLines(locked.people), asLines(counted))) return refuse(io, CHANGED);
  if (locked.reports !== reports)
    return refuse(
      io,
      `${REPORTS} : ${String(reports)} au comptage, ${String(locked.reports)} maintenant. Relance sans option.`,
    );

  const what = new Map(locked.people.map((p) => [p.id, p.goes]));
  const complete = await oneByOne(io, [...what.keys()], "Fiches effacées", (id) =>
    eraseOne(db, io.storage(), id, what.get(id) ?? "", birthsOnly),
  );
  if (!complete) return 1;
  const masked = await withAudit(db, CLI, async (tx, audit) => {
    if (!(await erasureSwitch(tx)).on) return null;
    const done = await maskQuotedBirths(tx, audit);
    if (done > reports) throw new MoreReports();
    return done;
  }).catch((error: unknown) => {
    if (error instanceof MoreReports) return "more" as const;
    throw error;
  });
  if (masked === "more") {
    io.print("Arrêt : un import vient d'en ajouter. Les rapports d'import ne sont pas masqués.");
    io.print("Relance sans option pour recompter avant de continuer.");
    return 1;
  }
  if (masked === null) {
    io.print("Arrêt : le réglage n'est plus activé. Les rapports d'import ne sont pas masqués.");
    return 1;
  }
  io.print(`Rapports d'import masqués : ${String(masked)}.`);
  return 0;
}

/**
 * Counts again while nobody can change these people nor add them anything. Never
 * waits for somebody who is saving: refuses. Returns what would go, or why not.
 */
function countUnderLock(
  db: Db,
  filed: Filed,
  birthsOnly: boolean,
): Promise<{ people: Agreed; reports: number } | string> {
  return db.$transaction(async (tx) => {
    if (!(await erasureSwitch(tx)).on) return "le réglage n'est plus activé.";
    const expected = await peopleWithNivol(tx);
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM persons WHERE nivol IS NOT NULL ORDER BY id FOR UPDATE SKIP LOCKED`;
    if (rows.length < expected.length)
      return "Quelqu'un enregistre en ce moment sur une de ces fiches. Recommence.";
    // The ids in the order of the first count.
    return {
      people: agreed(await forecasts(tx, await peopleWithNivol(tx), filed), birthsOnly),
      reports: await countQuotedBirths(tx),
    };
  }, COUNTING);
}

/** Marks then erases, or changes nothing at all: false. */
async function eraseOne(
  db: Db,
  storage: StorageService,
  personId: string,
  what: string,
  birthsOnly: boolean,
): Promise<boolean> {
  const filed = await attestationFiled(db, storage, personId);
  try {
    await withAudit(db, CLI, (tx, audit) =>
      eraseReady(tx, audit, personId, filed, what, birthsOnly),
    );
    return true;
  } catch (error) {
    if (error instanceof NotReady) return false;
    throw error;
  }
}

async function eraseReady(
  tx: Tx,
  audit: AuditRecorder,
  personId: string,
  filed: FiledAttestation | null,
  what: string,
  birthsOnly: boolean,
): Promise<void> {
  const setting = await erasureSwitch(tx);
  if (!setting.on) throw new SwitchedOff();
  const { page } = await lockPerson(tx, personId);
  const now = new Date();
  // Before the mark: a minor, or somebody who waits, must not even be marked. Nor
  // somebody who holds something else than what was agreed.
  const forecast = await erasureForecast(tx, personId, filed, now);
  if (forecast.status !== "READY" || goes(forecast, birthsOnly).join() !== what)
    throw new NotReady();
  await markForErasure(tx, audit, personId, now, setting);
  const outcome = await eraseIfReady(
    tx,
    audit,
    personId,
    filed,
    now,
    setting,
    birthsOnly ? { mark: page?.erasureDueAt ?? null } : undefined,
  );
  if (
    outcome.status !== "DONE" ||
    outcome.keepUntil ||
    !(outcome.address || outcome.birth || outcome.contacts)
  )
    throw new NotReady();
}

// --- Old marks, after a rollback -------------------------------------------------

const oldMarks = async (db: DbOrTx) => {
  const marked = await markedOldestFirst(db);
  const old: string[] = [];
  for (const id of marked) if (await hasOldMark(db, id)) old.push(id);
  return { marked: marked.length, old };
};

/**
 * To run before the setting is ON again, once a version without marks has served:
 * a mark older than an application covers nothing any more. Whatever the setting:
 * it erases nothing, and what is still owed belongs to the command above.
 */
async function clearOldMarks(db: Db, { count }: Options, io: ErasureCommandIo): Promise<number> {
  const { marked, old } = await readOnly(db, oldMarks);
  io.print(`Fiches marquées : ${String(marked)}`);
  io.print(`Marques anciennes à retirer : ${String(old.length)}`);
  if (count === null) {
    io.print("Rien n'est écrit.");
    return 0;
  }
  if (count !== old.length) return refuse(io, WRONG_NUMBER);
  if (old.length === 0) {
    io.print("Rien à faire.");
    return 0;
  }
  io.print("Cette étape retire des marques. Elle n'efface aucune donnée.");
  io.print("Fais quand même une sauvegarde de la base avant.");
  if (!(await confirmed(io, count))) return refuse(io, WRONG_NUMBER);
  if (!sameIds((await oldMarks(db)).old, old)) return refuse(io, CHANGED);
  const complete = await oneByOne(io, old, "Marques retirées", (personId) =>
    withAudit(db, CLI, async (tx, audit) => {
      await lockArrival(tx, personId);
      await lockPerson(tx, personId);
      if (!(await hasOldMark(tx, personId))) return false;
      await unmarkErasure(tx, audit, personId);
      return true;
    }),
  );
  return complete ? 0 : 1;
}
