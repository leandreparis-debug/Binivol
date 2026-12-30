import { beforeEach, describe, expect, it } from "vitest";
import {
  makeComment,
  makeMission,
  makePerson,
  makeReference,
  makeUser,
  testNivol,
} from "./factories";
import { getTestDb, resetDatabase } from "./testDatabase";

/**
 * `binivol_share`: the read-only views Binitenue reads (docs/binivol-share.md). The checks run
 * as `binivol_share_reader`, the role Binitenue's `binitenue_app` is a member of.
 */
const db = getTestDb();

/** Runs `query` as the reader role, in a transaction rolled back afterwards. */
async function asReader<T>(
  query: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0]) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE binivol_share_reader");
    return query(tx);
  });
}

beforeEach(async () => {
  await resetDatabase(db);
});

describe("binivol_share", () => {
  it("publishes volunteers without candidates nor archived people, and no address", async () => {
    const volunteer = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await makePerson(db, { status: "CANDIDATE" });
    await makePerson(db, { status: "ACTIVE", nivol: testNivol(), archivedAt: new Date() });

    const rows = await asReader(
      (tx) =>
        tx.$queryRaw<{ id: string; status: string; city: string | null }[]>`
        SELECT id, status, city FROM binivol_share.volunteers`,
    );
    expect(rows).toEqual([{ id: volunteer.id, status: "ACTIVE", city: null }]);
  });

  it("publishes appointments with the function code, and passed or ongoing trainings", async () => {
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const fn = await makeReference(db, { kind: "FUNCTION", code: "CI_TEST" });
    const training = await makeReference(db, { kind: "TRAINING", code: "PSE_TEST" });
    await db.appointment.create({ data: { personId: person.id, referenceId: fn.id } });
    await db.trainingRecord.create({
      data: { personId: person.id, referenceId: training.id, result: "PASSED" },
    });
    await db.trainingRecord.create({
      data: { personId: person.id, referenceId: training.id, result: "FAILED" },
    });

    const [appointments, qualifications] = await asReader(async (tx) => [
      await tx.$queryRaw<{ function_code: string; cancelled: boolean }[]>`
        SELECT function_code, cancelled FROM binivol_share.appointments`,
      await tx.$queryRaw<{ code: string; status: string }[]>`
        SELECT code, status FROM binivol_share.qualifications`,
    ]);
    expect(appointments).toEqual([{ function_code: "CI_TEST", cancelled: false }]);
    expect(qualifications).toEqual([{ code: "PSE_TEST", status: "VALID" }]);
  });

  it("publishes an FCPSE for who passed the FCFPSE, never the reverse", async () => {
    const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
    const fcpse = await makeReference(db, { code: "FCPSE", label: "Formation continue PSE" });
    const fcfpse = await makeReference(db, { code: "FCFPSE" });
    const pse = await makeReference(db, { code: "PSE" });
    const add = async (...lines: { of: { id: string }; result?: "FAILED"; date?: string }[]) => {
      const { id } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
      for (const { of, result = "PASSED", date } of lines)
        await db.trainingRecord.create({
          data: {
            personId: id,
            referenceId: of.id,
            result,
            date: date ? at(date) : null,
            expiresAt: date ? at("2099-12-31") : null,
          },
        });
      const rows = await asReader(
        (tx) => tx.$queryRaw<{ id: string; code: string; label: string; valid_until: Date }[]>`
          SELECT id, code, label, status, valid_until FROM binivol_share.qualifications
          WHERE person_id = ${id} AND code <> 'PSE' ORDER BY code`,
      );
      expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
      return rows;
    };
    expect(await add({ of: pse }, { of: fcfpse, date: "2026-05-01" })).toMatchObject([
      { code: "FCFPSE", status: "VALID", valid_until: at("2099-12-31") },
      {
        code: "FCPSE",
        label: "Formation continue PSE",
        status: "VALID",
        valid_until: at("2099-12-31"),
      },
    ]);
    const codes = async (...lines: Parameters<typeof add>) =>
      (await add(...lines)).map((r) => r.code);
    expect(await codes({ of: fcpse, date: "2026-05-01" })).toEqual(["FCPSE"]);
    expect(await codes({ of: fcfpse, result: "FAILED", date: "2026-05-01" })).toEqual([]);
    // Without a PSE, it keeps nothing alive: no FCPSE.
    expect(await codes({ of: fcfpse, date: "2026-05-01" })).toEqual(["FCFPSE"]);
    // Undated: counts only when nothing is dated, as in the app.
    expect(await codes({ of: pse }, { of: fcfpse })).toEqual(["FCFPSE", "FCPSE"]);
    expect(await codes({ of: pse }, { of: fcfpse }, { of: fcpse, date: "2020-05-01" })).toEqual([
      "FCFPSE",
      "FCPSE",
    ]);
  });

  it("one FCPSE line counts, never an expired one beside that of the FCFPSE", async () => {
    const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
    const refs = {
      PSE: await makeReference(db, { code: "PSE" }),
      FCPSE: await makeReference(db, { code: "FCPSE" }),
      FCFPSE: await makeReference(db, { code: "FCFPSE" }),
    };
    type Line = [code: "FCPSE" | "FCFPSE", date: string | null, until: string | null];
    const lines = async (own: Line[], more: { registered?: boolean; pse?: boolean } = {}) => {
      const { id: personId } = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
      const add = (code: keyof typeof refs, data: object) =>
        db.trainingRecord.create({
          data: { personId, referenceId: refs[code].id, result: "PASSED", ...data },
        });
      if (more.pse !== false) await add("PSE", {});
      for (const [code, date, until] of own)
        await add(code, { date: date && at(date), expiresAt: until && at(until) });
      if (more.registered) await add("FCPSE", { result: "REGISTERED", date: at("2099-01-01") });
      const rows = await asReader(
        (tx) => tx.$queryRaw<{ status: string; day: string | null; until: string | null }[]>`
          SELECT status, obtained_at::text AS day, valid_until::text AS until
          FROM binivol_share.qualifications
          WHERE person_id = ${personId} AND code = 'FCPSE' ORDER BY obtained_at, valid_until`,
      );
      return rows.map((r) => `${r.status} ${r.day ?? "-"} ${r.until ?? "-"}`);
    };
    const FCF: Line = ["FCFPSE", "2026-05-12", "2099-12-31"];
    const best = "VALID 2026-05-12 2099-12-31";
    expect(await lines([["FCPSE", "2019-03-01", "2019-12-31"], FCF])).toEqual([best]);
    // The day of the case that would mislead: an FCPSE later in the year, over first.
    expect(await lines([["FCPSE", "2026-10-01", "2020-12-31"], FCF])).toEqual([best]);
    expect(await lines([["FCPSE", "2026-10-01", "2098-12-31"], FCF])).toEqual([best]);
    expect(
      await lines([["FCPSE", "2018-03-01", "2018-12-31"], ["FCPSE", null, null], FCF]),
    ).toEqual([best]);
    // Two FCFPSE: the one that counts only.
    expect(await lines([["FCFPSE", "2017-05-12", "2018-12-31"], FCF])).toEqual([best]);
    // Her own FCPSE is the best one: her lines, as they are written.
    const own: Line = ["FCPSE", "2026-10-01", "2099-12-31"];
    expect(await lines([own, FCF])).toEqual(["VALID 2026-10-01 2099-12-31"]);
    expect(await lines([["FCPSE", "2026-10-01", null], FCF])).toEqual(["VALID 2026-10-01 -"]);
    // Both over: one line, with the best expiry.
    expect(
      await lines([
        ["FCPSE", "2018-03-01", "2018-12-31"],
        ["FCFPSE", "2018-05-01", "2019-12-31"],
      ]),
    ).toEqual(["EXPIRED 2018-05-01 2019-12-31"]);
    // Other cases, as before: a date taken, several FCPSE without an FCFPSE, no PSE.
    expect(await lines([FCF], { registered: true })).toEqual([best, "IN_PROGRESS 2099-01-01 -"]);
    const two: Line[] = [["FCPSE", "2019-03-01", "2019-12-31"], own];
    const asWritten = ["EXPIRED 2019-03-01 2019-12-31", "VALID 2026-10-01 2099-12-31"];
    expect(await lines(two)).toEqual(asWritten);
    expect(await lines([...two, FCF], { pse: false })).toEqual(asWritten);
  });

  it("lists an account without function, with an empty array", async () => {
    const user = await makeUser(db);
    const accounts = await asReader(
      (tx) => tx.$queryRaw`SELECT id, active, profiles FROM binivol_share.accounts`,
    );
    expect(accounts).toEqual([{ id: user.id, active: true, profiles: [] }]);
  });

  it("keeps the same views and columns, and gives no mission nor comment to the reader", async () => {
    const columns = await db.$queryRaw<{ view: string; columns: string[] }[]>`
      SELECT table_name::text AS view, array_agg(column_name::text ORDER BY ordinal_position) AS columns
      FROM information_schema.columns WHERE table_schema = 'binivol_share'
      GROUP BY table_name ORDER BY table_name`;
    expect(Object.fromEntries(columns.map((c) => [c.view, c.columns.join(" ")]))).toEqual({
      accounts: "id email name active username profiles",
      appointments:
        "id person_id function_code function_label start_date end_date cancelled updated_at",
      qualifications: "id person_id code label status obtained_at valid_until updated_at",
      volunteers:
        "id nivol civility first_name last_name email phone address_line postal_code city status is_trainer entry_date left_at last_activity_at updated_at",
    });

    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const mission = await makeMission(db);
    await db.missionAttendance.create({ data: { missionId: mission.id, personId: person.id } });
    await expect(asReader((tx) => tx.$queryRaw`SELECT id FROM public.missions`)).rejects.toThrow(
      /42501|permission denied/,
    );
    await expect(
      asReader((tx) => tx.$queryRaw`SELECT id FROM public.mission_attendances`),
    ).rejects.toThrow(/42501|permission denied/);
    await makeComment(db, { personId: person.id, authorId: (await makeUser(db)).id });
    await expect(
      asReader((tx) => tx.$queryRaw`SELECT id FROM public.person_comments`),
    ).rejects.toThrow(/42501|permission denied/);
  });

  it("gives the hash of one exact identifier only, and no table to the reader", async () => {
    const user = await makeUser(db, {
      username: "fictif.test",
      passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$ZmljdGlm$ZmljdGlm",
      passwordChangedAt: new Date(),
    });
    await db.userProfile.create({ data: { userId: user.id, profile: "TOPAZE" } });

    const [found, other, accounts] = await asReader(async (tx) => [
      await tx.$queryRaw<{ account_id: string }[]>`
        SELECT account_id FROM binivol_share.account_password_hash(${" Fictif.Test "})`,
      await tx.$queryRaw<{ account_id: string }[]>`
        SELECT account_id FROM binivol_share.account_password_hash(${"fictif"})`,
      await tx.$queryRaw<{ profiles: string[] }[]>`SELECT profiles FROM binivol_share.accounts`,
    ]);
    expect(found).toEqual([{ account_id: user.id }]);
    expect(other).toEqual([]);
    expect(accounts).toEqual([{ profiles: ["TOPAZE"] }]);

    await expect(
      asReader((tx) => tx.$queryRaw`SELECT password_hash FROM public.users`),
    ).rejects.toThrow(/42501|permission denied/);
  });
});
