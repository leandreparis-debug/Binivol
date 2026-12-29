/**
 * Replaces old texts by codes in the audit entries of the accepted warnings
 * (ADR-075, docs/mise-en-service.md, « Passage au lot 3 »):
 *
 *   pnpm audit:clean-warnings            counts, writes nothing
 *   pnpm audit:clean-warnings --write    replaces the texts by codes
 *
 * With a text it does not know (UNKNOWN), --write refuses and writes nothing.
 *
 * Reads DIRECT_URL (or DATABASE_URL). Prints counts only. Running it again
 * finds nothing left. Audited with actorLabel « CLI ».
 */
import "dotenv/config";
import { getEnv } from "../src/lib/env";
import { createDb } from "../src/server/db";
import { rewriteAcceptedWarnings } from "../src/server/services/acceptedWarningsCleanup";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== "--write"))
    throw new Error("Usage : pnpm audit:clean-warnings [--write]");
  const env = getEnv();
  const url = env.DIRECT_URL ?? env.DATABASE_URL;
  if (!url) throw new Error("DIRECT_URL ou DATABASE_URL est absente (voir .env.example).");
  const db = createDb(url);
  try {
    const { entries, codes, written } = await rewriteAcceptedWarnings(
      db,
      { userId: null, label: "CLI" },
      { write: args.includes("--write") },
    );
    const lines = [
      written ? `Entrées réécrites : ${entries}` : `Entrées à réécrire : ${entries}`,
      ...Object.entries(codes).map(([code, n]) => `  ${code} : ${n}`),
      ...(entries > 0 && !written
        ? [
            codes.UNKNOWN
              ? "Rien n'est écrit. Des textes ne sont pas reconnus : --write refusera."
              : "Rien n'est écrit. Ajoute --write pour les réécrire.",
          ]
        : []),
    ];
    process.stdout.write(`${lines.join("\n")}\n`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  // The message of a database error may quote a row: only its kind is printed.
  const known = error instanceof Error && error.constructor === Error;
  console.error(known ? error.message : "Échec, rien n'est écrit.");
  process.exitCode = 1;
});
