import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrationSql } from "./migrationFile";

/**
 * Prisma commits each statement of a migration on its own, and the previous
 * version writes meanwhile. From lot 13 on, a migration is one statement, a `DO`
 * block when it does several things: all or nothing. With BEGIN and COMMIT
 * instead, Prisma hides why it failed. It also gives up after a few seconds
 * rather than block the site behind a long transaction (docs/deploy.md, « Si une
 * migration échoue »).
 */
const folders = readdirSync("prisma/migrations")
  .filter((name) => /^\d{14}_/.test(name) && name > "20270103")
  .sort();

describe.each(folders)("%s", (folder) => {
  const sql = migrationSql(folder);

  it("is one statement: applied whole or not at all", () => {
    const statements = sql
      .replace(/--.*$/gm, "")
      .replace(/^DO (\$\w*\$)[\s\S]*?\1/gm, "DO")
      .split(";")
      .filter((s) => s.trim() !== "");
    expect(statements).toHaveLength(1);
  });

  it("does not wait for ever for a table or a view that others then wait for", () => {
    if (/^(ALTER TABLE|LOCK TABLE|CREATE |  LOCK TABLE)/m.test(sql))
      expect(sql).toMatch(
        /SET LOCAL lock_timeout = '5s';|set_config\('lock_timeout', '5s', true\)/,
      );
  });
});
