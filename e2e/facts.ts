import pg from "pg";
import { E2E_DATABASE_URL } from "../playwright.config";
import { demoAccount } from "./helpers";

/*
 * Facts written straight in the e2e database: late things « Aujourd'hui » has
 * to show, about fictitious people made for one test. `pg` and not Prisma,
 * whose client Playwright cannot load.
 */

export const unique = () => Math.random().toString(36).slice(2, 8);

/** The Paris day, moved by `days`, `AAAA-MM-JJ`. */
export const isoIn = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", {
    timeZone: "Europe/Paris",
  });

export async function query<T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) {
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query<T>(sql, values)).rows;
  } finally {
    await db.end();
  }
}

/** One row. The names of tables and columns are those of this file and of the specs. */
export async function insert(table: string, row: Record<string, unknown>): Promise<string> {
  const id = `e2e_${unique()}${unique()}`;
  const all: Record<string, unknown> = { id, updated_at: new Date(), ...row };
  const columns = Object.keys(all);
  await query(
    `INSERT INTO ${table} (${columns.join(", ")})
     VALUES (${columns.map((_, i) => `$${String(i + 1)}`).join(", ")})`,
    Object.values(all),
  );
  return id;
}

export async function somebody(
  firstName: string,
  status: "ACTIVE" | "PAUSED" | "CANDIDATE" = "ACTIVE",
  more: Record<string, unknown> = {},
) {
  const lastName = `Essai ${unique()}`;
  const id = await insert("persons", {
    first_name: firstName,
    last_name: lastName,
    status,
    nivol: status === "CANDIDATE" ? null : `9${String(Math.random()).slice(2, 12)}E`,
    ...more,
  });
  return { id, name: `${firstName} ${lastName}` };
}

/** A task of the account `key`, due yesterday. */
export async function lateTask(key: string, title = `Ranger le local ${unique()}`) {
  const [user] = await query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    demoAccount(key).email,
  ]);
  const todoId = await insert("todos", { title, due_date: isoIn(-1), owner_id: user?.id });
  await query(
    "INSERT INTO todo_assignees (id, todo_id, user_id, assigned_by_id) VALUES ($1, $1, $2, $2)",
    [todoId, user?.id],
  );
  return title;
}

/** A candidate to call since yesterday. */
export async function lateCandidate() {
  const person = await somebody("Capucine", "CANDIDATE");
  await insert("candidacies", {
    person_id: person.id,
    stage: "MEETING",
    next_action: "Proposer une rencontre",
    follow_up_at: isoIn(-1),
  });
  return person;
}
