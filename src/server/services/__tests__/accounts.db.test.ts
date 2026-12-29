import { execFileSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createAccount,
  grantAccount,
  revokeAccount,
  setActive,
  setProfiles,
} from "@/server/services/accounts";
import { getTestDb, resetDatabase, resolveTestDatabaseUrl } from "@/test/db/testDatabase";

const db = getTestDb();
const cli = { userId: null, label: "CLI" };

beforeEach(async () => {
  await resetDatabase(db);
});

async function topaze(email = "dlus@croix-rouge.fr") {
  return createAccount(db, cli, { email, name: "DLUS fictif", profiles: ["TOPAZE"] });
}

describe("createAccount", () => {
  it("accepts any domain (ADR-070) and an identifier fixed in lower case", async () => {
    const account = await createAccount(db, cli, {
      email: "camille@exemple.org",
      name: "Camille",
      profiles: ["ACTION"],
      username: " Camille.D ",
    });
    expect(account).toMatchObject({ username: "camille.d", hasPassword: false });
    await expect(
      createAccount(db, cli, {
        email: "autre@exemple.org",
        name: "",
        profiles: ["ACTION"],
        username: "camille.d",
      }),
    ).rejects.toMatchObject({ code: "USERNAME_TAKEN" });
  });

  it("creates an account in lower case, with its profiles and an audit entry", async () => {
    const account = await createAccount(db, cli, {
      email: " Camille.Demo@Croix-Rouge.fr ",
      name: "Camille",
      profiles: ["DIAMANT", "FORMAT"],
    });
    expect(account).toMatchObject({
      email: "camille.demo@croix-rouge.fr",
      active: true,
      profiles: ["FORMAT", "DIAMANT"],
    });
    const entry = await db.auditLog.findFirstOrThrow({ where: { entityId: account.id } });
    expect(entry).toMatchObject({ action: "CREATE", entity: "User", actorLabel: "CLI" });
  });

  it.each([
    ["a malformed address", "camille@", ["ACTION"], "INVALID_EMAIL"],
    ["a malformed identifier", "camille@exemple.org", ["ACTION"], "INVALID_USERNAME"],
  ] as const)("refuses %s", async (_label, email, profiles, code) => {
    await expect(
      createAccount(db, cli, {
        email,
        name: "",
        profiles: [...profiles],
        username: code === "INVALID_USERNAME" ? "É!" : null,
      }),
    ).rejects.toMatchObject({ code });
  });

  it("creates an active account without any function", async () => {
    await expect(
      createAccount(db, cli, { email: "camille@exemple.org", name: "Camille", profiles: [] }),
    ).resolves.toMatchObject({ active: true, profiles: [] });
  });

  it("refuses a duplicate address", async () => {
    await topaze();
    await expect(topaze("DLUS@croix-rouge.fr")).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
  });
});

describe("guard on the last active account", () => {
  const LAST = {
    code: "LAST_ACTIVE_ACCOUNT",
    message: "Impossible : c'est le dernier compte actif.",
  };
  const activeCount = () => db.user.count({ where: { active: true } });

  it("refuses to deactivate the last active account, whatever its functions", async () => {
    const only = await topaze();
    await expect(setActive(db, cli, { userId: only.id, active: false })).rejects.toMatchObject(
      LAST,
    );
    await setProfiles(db, cli, { userId: only.id, profiles: [] });
    await expect(setActive(db, cli, { userId: only.id, active: false })).rejects.toMatchObject(
      LAST,
    );
    expect(await activeCount()).toBe(1);
  });

  it("the last TOPAZE can go while another account is active, even without a function", async () => {
    const first = await topaze();
    await createAccount(db, cli, { email: "noa@croix-rouge.fr", name: "Noa", profiles: [] });
    await expect(setActive(db, cli, { userId: first.id, active: false })).resolves.toMatchObject({
      active: false,
    });
  });

  it("counts only the active accounts", async () => {
    const first = await topaze();
    const second = await topaze("adjoint@croix-rouge.fr");
    await setActive(db, cli, { userId: second.id, active: false });
    await expect(setActive(db, cli, { userId: first.id, active: false })).rejects.toMatchObject(
      LAST,
    );
  });

  it("nobody deactivates their own account", async () => {
    const me = await topaze();
    await topaze("adjoint@croix-rouge.fr");
    await expect(
      setActive(db, { userId: me.id, label: "DLUS fictif" }, { userId: me.id, active: false }),
    ).rejects.toMatchObject({ code: "SELF_DEACTIVATION" });
    expect(await activeCount()).toBe(2);
  });

  it("does not let two concurrent deactivations close the last two accounts", async () => {
    const a = await topaze("a@croix-rouge.fr");
    const b = await topaze("b@croix-rouge.fr");
    // Each one deactivates the other, one from the screen and one from the command line.
    const results = await Promise.allSettled([
      setActive(db, { userId: b.id, label: "B" }, { userId: a.id, active: false }),
      revokeAccount(db, cli, "b@croix-rouge.fr"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: LAST });
    expect(await activeCount()).toBe(1);
  });
});

describe("functions", () => {
  it("all of them can be removed, one's own and those of another", async () => {
    const me = await topaze();
    const other = await topaze("adjoint@croix-rouge.fr");
    const self = { userId: me.id, label: "DLUS fictif" };
    for (const userId of [me.id, other.id]) {
      await expect(setProfiles(db, self, { userId, profiles: [] })).resolves.toMatchObject({
        active: true,
        profiles: [],
      });
    }
  });
});

describe("audit of changes", () => {
  it("records profiles and activity before and after", async () => {
    await topaze();
    const account = await createAccount(db, cli, {
      email: "noa@croix-rouge.fr",
      name: "Noa",
      profiles: ["ACTION"],
    });
    await setProfiles(db, cli, { userId: account.id, profiles: ["ACTION", "LASER"] });
    await setActive(db, cli, { userId: account.id, active: false });
    const updates = await db.auditLog.findMany({
      where: { entityId: account.id, action: "UPDATE" },
      orderBy: { at: "asc" },
    });
    expect(updates.map((u) => [u.field, u.oldValue, u.newValue])).toEqual([
      ["profiles", ["ACTION"], ["ACTION", "LASER"]],
      ["active", true, false],
    ]);
  });
});

describe("grantAccount and revokeAccount (pnpm admin:*)", () => {
  it("creates, then updates and reactivates, then deactivates", async () => {
    await topaze();
    const first = await grantAccount(db, cli, {
      email: "sacha@croix-rouge.fr",
      profiles: ["LASER"],
    });
    expect(first).toMatchObject({ created: true, account: { profiles: ["LASER"], active: true } });
    await revokeAccount(db, cli, "SACHA@croix-rouge.fr");
    const again = await grantAccount(db, cli, {
      email: "sacha@croix-rouge.fr",
      profiles: ["ACTION", "LASER"],
    });
    expect(again).toMatchObject({
      created: false,
      account: { profiles: ["ACTION", "LASER"], active: true },
    });
  });

  it("without any function listed, an existing account keeps its own", async () => {
    await topaze();
    const email = "sacha@croix-rouge.fr";
    await createAccount(db, cli, { email, name: "Sacha", profiles: ["ACTION", "LASER"] });
    await revokeAccount(db, cli, email);
    expect(await grantAccount(db, cli, { email, profiles: [] })).toMatchObject({
      created: false,
      account: { active: true, profiles: ["ACTION", "LASER"] },
    });
    // Listed: exactly these.
    expect(await grantAccount(db, cli, { email, profiles: ["FORMAT"] })).toMatchObject({
      account: { active: true, profiles: ["FORMAT"] },
    });
  });

  it("accepts no function at all, for a new and for an existing account", async () => {
    await topaze();
    const input = { email: "sacha@croix-rouge.fr", profiles: [] };
    expect(await grantAccount(db, cli, input)).toMatchObject({
      created: true,
      account: { active: true, profiles: [] },
    });
    await revokeAccount(db, cli, input.email);
    expect(await grantAccount(db, cli, input)).toMatchObject({
      created: false,
      account: { active: true, profiles: [] },
    });
  });

  it("refuses to revoke the last active account and an unknown address", async () => {
    await topaze();
    await expect(revokeAccount(db, cli, "dlus@croix-rouge.fr")).rejects.toMatchObject({
      code: "LAST_ACTIVE_ACCOUNT",
    });
    await expect(revokeAccount(db, cli, "absent@croix-rouge.fr")).rejects.toMatchObject({
      code: "ACCOUNT_NOT_FOUND",
    });
  });

  it("the CLI creates the first account with an audit entry labelled CLI", async () => {
    const url = resolveTestDatabaseUrl();
    const env = {
      ...process.env,
      DATABASE_URL: url,
      DIRECT_URL: url,
      APP_URL: "https://binivol.exemple.org",
    };
    const out = execFileSync(
      "pnpm",
      [
        "--silent",
        "admin:grant",
        "premier.dlus@croix-rouge.fr",
        "TOPAZE",
        "--name",
        "Premier DLUS",
      ],
      {
        env,
        encoding: "utf8",
      },
    );
    expect(out).toMatch(/Compte créé : premier\.dlus@croix-rouge\.fr \(TOPAZE\)/);
    // The CLI prints an invitation link (token in the fragment), stored hashed only.
    const token = /https:\/\/binivol\.exemple\.org\/acces#([A-Za-z0-9_-]{43})/.exec(out)?.[1];
    expect(token).toBeDefined();
    const links = await db.accountToken.findMany();
    expect(links).toHaveLength(1);
    expect(links[0]?.purpose).toBe("INVITE");
    expect(JSON.stringify(links)).not.toContain(token ?? "none");
    const created = await db.user.findUniqueOrThrow({
      where: { email: "premier.dlus@croix-rouge.fr" },
    });
    expect(created.name).toBe("Premier DLUS");
    expect(
      await db.auditLog.count({
        where: { entityId: created.id, actorLabel: "CLI", action: "CREATE" },
      }),
    ).toBe(1);
    expect(() =>
      execFileSync("pnpm", ["--silent", "admin:grant", "x@exemple.org", "INCONNU"], {
        env,
        encoding: "utf8",
        stdio: "pipe",
      }),
    ).toThrow(/Fonction inconnue/);
    expect(() =>
      execFileSync("pnpm", ["--silent", "admin:revoke", "premier.dlus@croix-rouge.fr"], {
        env,
        encoding: "utf8",
        stdio: "pipe",
      }),
    ).toThrow(/dernier compte actif/);
    const bare = execFileSync("pnpm", ["--silent", "admin:grant", "sans@exemple.org"], {
      env,
      encoding: "utf8",
    });
    expect(bare).toContain("Compte créé : sans@exemple.org (aucune fonction), actif.");
  });
});
