/**
 * Purge date of the people imported as « Parti(e) » (docs/rgpd.md):
 *
 *   pnpm purge:dates            counts only, writes nothing
 *   pnpm purge:dates --write    fills the missing dates (audited, « CLI »)
 *
 * Reads DIRECT_URL (or DATABASE_URL). Prints numbers, never a name. Purges nobody.
 */
import "dotenv/config";
import { getEnv } from "../src/lib/env";
import { createDb } from "../src/server/db";
import { fillPurgeDates } from "../src/server/maintenance/purgeDates";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== "--write")) throw new Error("Usage : pnpm purge:dates [--write]");
  const write = args.includes("--write");
  const env = getEnv();
  const url = env.DIRECT_URL ?? env.DATABASE_URL;
  if (!url) throw new Error("DIRECT_URL ou DATABASE_URL est absente (voir .env.example).");
  const db = createDb(url);
  try {
    const r = await fillPurgeDates(db, { write });
    process.stdout.write(
      [
        write ? "Dates de purge : écriture" : "Dates de purge : simulation, rien n'est écrit",
        `Fiches parties sans date de purge : ${String(r.missing)}`,
        `  dont conservation déjà échue : ${String(r.alreadyDue)}`,
        `Dates écrites : ${String(r.written)}`,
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
