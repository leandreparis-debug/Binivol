/**
 * Clears the sending date of the final e-mails that were only logged
 * (`MAIL_DRIVER=log` before lot 10). Counts, and the internal
 * ids of the dossiers without proof, never a name:
 *
 *   pnpm dossier:mail-dates            simulation, writes nothing
 *   pnpm dossier:mail-dates --write    clears the proved dates
 *
 * Reads DIRECT_URL (or DATABASE_URL). Rules: src/server/maintenance/finalMailDates.ts.
 * On the real data: backup and agreement of the owner first
 * (docs/mise-en-service.md, « Passage au lot 10 »).
 */
import "dotenv/config";
import { getEnv } from "../src/lib/env";
import { createDb } from "../src/server/db";
import { clearLoggedMailDates } from "../src/server/maintenance/finalMailDates";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const write = args.length === 1 && args[0] === "--write";
  if (args.length > 0 && !write) throw new Error("Usage : pnpm dossier:mail-dates [--write]");
  const env = getEnv();
  const url = env.DIRECT_URL ?? env.DATABASE_URL;
  if (!url) throw new Error("DIRECT_URL ou DATABASE_URL est absente (voir .env.example).");
  const db = createDb(url);
  try {
    const r = await clearLoggedMailDates(db, { write });
    process.stdout.write(
      [
        write ? "Correction des dates d'envoi" : "Simulation : rien n'est écrit",
        `Dossiers complets avec une date d'envoi : ${String(r.dated)}`,
        `E-mail seulement consigné, date à vider : ${String(r.logged)}`,
        `Sans preuve, date laissée : ${String(r.unknown.length)}`,
        ...r.unknown.map((id) => `  ${id}`),
        `Dates vidées : ${String(r.cleared)}`,
        "",
      ].join("\n"),
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
