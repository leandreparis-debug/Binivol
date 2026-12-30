/**
 * Erases the address, the birth and the people to notify of those who already
 * had their NIVOL when the setting was turned ON (ADR-084, ADR-093, docs/rgpd.md). FINAL: a backup first.
 *
 *   pnpm sensitive:erase                               counts only, writes nothing
 *   pnpm sensitive:erase --write --count=12            erases, after one more question
 *   pnpm sensitive:erase --births-only                 the births alone, to count or with --write
 *   pnpm sensitive:erase --old-marks                   after a rollback: counts the old marks
 *   pnpm sensitive:erase --old-marks --write --count=3 clears them, erases nothing
 *
 * Reads DIRECT_URL (or DATABASE_URL). Rules: src/server/maintenance/sensitiveErasure.ts.
 * On the real data: the agreement of the owner that very day.
 */
import "dotenv/config";
import { createInterface } from "node:readline";
import { getEnv } from "../src/lib/env";
import { createDb } from "../src/server/db";
import { errorKind } from "../src/server/errors";
import { sensitiveErasureCommand } from "../src/server/maintenance/sensitiveErasure";
import { getStorage } from "../src/server/storage";

const print = (line: string) => process.stdout.write(`${line}\n`);

/** Only somebody at a terminal can answer: never a pipe, a task or a deployment. */
function ask(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    print("Il faut un terminal : quelqu'un doit taper le nombre.");
    return Promise.resolve("");
  }
  return new Promise((resolve) => {
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    terminal.on("close", () => {
      resolve("");
    });
    terminal.question(question, (answer) => {
      resolve(answer);
      terminal.close();
    });
  });
}

async function main(): Promise<number> {
  const env = getEnv();
  const url = env.DIRECT_URL ?? env.DATABASE_URL;
  if (!url) {
    print("DIRECT_URL ou DATABASE_URL est absente (voir .env.example).");
    return 1;
  }
  const db = createDb(url);
  try {
    return await sensitiveErasureCommand(db, process.argv.slice(2), {
      url,
      storage: getStorage,
      print,
      ask,
    });
  } finally {
    await db.$disconnect();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    // Its message may quote a row, or the connection address: only its kind is printed.
    console.error(`Échec (${errorKind(error)}). Relance sans option pour recompter.`);
    process.exitCode = 1;
  });
