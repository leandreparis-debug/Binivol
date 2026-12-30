import { describe, expect, it } from "vitest";
import { makeMission, makePerson, testNivol } from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";

/** Rules of the missions enforced by the database (docs/data-model.md). */
const db = getTestDb();
const volunteer = () => makePerson(db, { status: "ACTIVE", nivol: testNivol() });
const removal = { removedAt: new Date(), removedById: "user_test" };
const cancellation = {
  cancelledAt: new Date(),
  cancelledById: "user_test",
  cancelReason: "Météo (fictif)",
};

describe("missions", () => {
  it("accepts a complete mission and the bounds", async () => {
    await expect(
      makeMission(db, {
        name: "N".repeat(120),
        place: "P".repeat(120),
        startTime: "23:59",
        durationMinutes: 10_080,
        ...cancellation,
      }),
    ).resolves.toBeTruthy();
    await expect(
      makeMission(db, { name: "N", startTime: "00:00", durationMinutes: 1 }),
    ).resolves.toMatchObject({ cancelledAt: null, place: null });
  });

  it.each([
    ["an empty name", { name: "" }, /missions_name_length/],
    ["a blank name", { name: "   " }, /missions_name_length/],
    ["a name of 121 characters", { name: "N".repeat(121) }, /missions_name_length/],
    ["a place of 121 characters", { place: "P".repeat(121) }, /missions_place_length/],
    ["25:00", { startTime: "25:00" }, /missions_start_time_format/],
    ["24:00", { startTime: "24:00" }, /missions_start_time_format/],
    ["12:60", { startTime: "12:60" }, /missions_start_time_format/],
    ["9:30", { startTime: "9:30" }, /missions_start_time_format/],
    ["an end at 24:00", { startTime: "08:00", endTime: "24:00" }, /missions_end_time_format/],
    ["an end without a start", { endTime: "12:00" }, /missions_end_needs_start/],
    ["an end equal to the start", { startTime: "08:00", endTime: "08:00" }, /missions_engagement/],
    ["« Autre » without its text", { organizer: "AUTRE" }, /missions_organizer_other/],
    [
      "« Autre » with a blank text",
      { organizer: "AUTRE", organizerOther: "  " },
      /missions_organizer_other/,
    ],
    [
      "a text of 61 characters",
      { organizer: "AUTRE", organizerOther: "N".repeat(61) },
      /missions_organizer_other/,
    ],
    [
      "a text with another choice",
      { organizer: "DT78", organizerOther: "UL fictive" },
      /missions_organizer_other/,
    ],
    ["a text without a choice", { organizerOther: "UL fictive" }, /missions_organizer_other/],
    ["a duration of 0", { durationMinutes: 0 }, /missions_duration_range/],
    ["a duration of 10 081", { durationMinutes: 10_081 }, /missions_duration_range/],
    [
      "a cancellation without reason",
      { ...cancellation, cancelReason: null },
      /missions_cancelled_complete/,
    ],
    [
      "a cancellation without author",
      { ...cancellation, cancelledById: null },
      /missions_cancelled_complete/,
    ],
    ["a reason without date", { cancelReason: "Météo (fictif)" }, /missions_cancelled_complete/],
  ] as const)("refuses %s", async (_label, data, constraint) => {
    await expect(makeMission(db, data)).rejects.toThrow(constraint);
  });
});

describe("mission attendances", () => {
  it("allows one line per person and mission, even when the first is removed", async () => {
    const [mission, other, person] = [
      await makeMission(db),
      await makeMission(db),
      await volunteer(),
    ];
    const line = { missionId: mission.id, personId: person.id };
    const first = await db.missionAttendance.create({ data: line });
    expect(first).toMatchObject({ state: "REGISTERED", role: "VOLUNTEER", minutes: null });
    await expect(db.missionAttendance.create({ data: line })).rejects.toMatchObject({
      code: "P2002",
    });
    await db.missionAttendance.update({ where: { id: first.id }, data: removal });
    await expect(db.missionAttendance.create({ data: line })).rejects.toMatchObject({
      code: "P2002",
    });
    await expect(
      db.missionAttendance.create({ data: { ...line, missionId: other.id } }),
    ).resolves.toBeTruthy();
  });

  it.each([
    ["on a registered line", { state: "REGISTERED", minutes: 60 }],
    ["on an absent line", { state: "ABSENT", minutes: 60 }],
    ["of 0", { state: "PRESENT", minutes: 0 }],
    ["of 10 081", { state: "PRESENT", minutes: 10_081 }],
  ] as const)("refuses own hours %s", async (_label, data) => {
    const [mission, person] = [await makeMission(db), await volunteer()];
    await expect(
      db.missionAttendance.create({
        data: { missionId: mission.id, personId: person.id, ...data },
      }),
    ).rejects.toThrow(/mission_attendances_minutes/);
  });

  it.each([
    [{ startTime: "08:00", minutes: 60 }, /mission_attendances_hours_complete/],
    [{ startTime: "08:00", endTime: "9:00", minutes: 60 }, /mission_attendances_time_format/],
    [{ startTime: "08:00", endTime: "10:00", minutes: 60 }, /mission_attendances_engagement/],
    [{ startTime: "08:00", endTime: "10:00" }, /mission_attendances_engagement/],
  ])("refuses own hours %j", async (data, constraint) => {
    const [mission, person] = [await makeMission(db), await volunteer()];
    await expect(
      db.missionAttendance.create({
        data: { missionId: mission.id, personId: person.id, state: "PRESENT", ...data },
      }),
    ).rejects.toThrow(constraint);
  });

  it("accepts own hours on a present line", async () => {
    const [mission, person] = [await makeMission(db), await volunteer()];
    await expect(
      db.missionAttendance.create({
        data: { missionId: mission.id, personId: person.id, state: "PRESENT", minutes: 60 },
      }),
    ).resolves.toMatchObject({ minutes: 60 });
  });

  it("refuses a removal without its date or its author", async () => {
    const [mission, person] = [await makeMission(db), await volunteer()];
    const line = { missionId: mission.id, personId: person.id };
    for (const half of [{ removedAt: new Date() }, { removedById: "user_test" }])
      await expect(db.missionAttendance.create({ data: { ...line, ...half } })).rejects.toThrow(
        /mission_attendances_removed_complete/,
      );
  });

  it("goes with the person, and the mission stays", async () => {
    const [mission, gone, stays] = [await makeMission(db), await volunteer(), await volunteer()];
    for (const personId of [gone.id, stays.id])
      await db.missionAttendance.create({ data: { missionId: mission.id, personId } });
    await db.person.delete({ where: { id: gone.id } });
    expect(await db.missionAttendance.findMany({ where: { missionId: mission.id } })).toMatchObject(
      [{ personId: stays.id }],
    );
    expect(await db.mission.count({ where: { id: mission.id } })).toBe(1);
  });

  it("keeps a mission that has lines from being deleted", async () => {
    const [mission, person] = [await makeMission(db), await volunteer()];
    await db.missionAttendance.create({ data: { missionId: mission.id, personId: person.id } });
    await expect(db.mission.delete({ where: { id: mission.id } })).rejects.toMatchObject({
      code: "P2003",
    });
  });
});
