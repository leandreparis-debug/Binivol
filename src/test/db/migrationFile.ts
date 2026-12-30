import { readdirSync, readFileSync } from "node:fs";

/** The SQL of the migration whose folder ends with `name`. */
export function migrationSql(name: string): string {
  const folder = readdirSync("prisma/migrations").find((n) => n.endsWith(name));
  return readFileSync(`prisma/migrations/${folder ?? "missing"}/migration.sql`, "utf8");
}
