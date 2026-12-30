/**
 * Run by `effacement.spec.ts` (tsx e2e/erasureSetup.ts ON | OFF | people): turns
 * the setting of ADR-084, or makes fictional arrivals at « Création Gaia » and
 * prints their references. Local database only, recreated before each run.
 */
import "dotenv/config";
import { seedUserEmail } from "../prisma/seed/index";
import { loadActor } from "../src/server/auth/loadActor";
import { createDb } from "../src/server/db";
import { checkFreshTarget } from "../src/server/maintenance/freshGuard";
import { localStorage } from "../src/server/storage";
import { signedAtGaia } from "../src/test/db/arrivals";

async function main() {
  const url = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
  const target = checkFreshTarget(url, process.env.NODE_ENV);
  if (!target.ok) throw new Error(target.reason);
  const db = createDb(url);
  try {
    const mode = process.argv[2];
    if (mode === "ON" || mode === "OFF") {
      await db.setting.update({ where: { key: "SENSITIVE_ERASURE" }, data: { value: mode } });
      return;
    }
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail("diamant") } });
    const actor = await loadActor(db, user.id);
    if (!actor) throw new Error("actor");
    const storage = localStorage("./storage/e2e");
    const minorBirth = `${String(new Date().getUTCFullYear() - 16)}-01-01`;
    const refs: Record<string, string> = {};
    for (const [name, options] of Object.entries({
      adult: { birthDate: "1990-05-04" },
      minor: { birthDate: minorBirth, minor: true },
    })) {
      const { personId } = await signedAtGaia(db, storage, actor, options);
      refs[name] = (await db.person.findUniqueOrThrow({ where: { id: personId } })).ref;
    }
    process.stdout.write(JSON.stringify(refs));
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
