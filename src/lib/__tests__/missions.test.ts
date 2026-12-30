import { describe, expect, it } from "vitest";
import {
  attendanceSchema,
  cancelMissionSchema,
  canBePresent,
  canJoinMission,
  createMissionSchema,
  defaultAttendanceState,
  endsNextDay,
  engagementMinutes,
  formatDuration,
  formatHours,
  formatMissionWhen,
  missionSchema,
  missionStatus,
  organizerText,
  registerSchema,
  removeSchema,
  outsideMission,
  updateMissionSchema,
} from "@/lib/missions";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
const YESTERDAY = day("2026-11-05");
const TOMORROW = day("2026-11-07");

const input = {
  type: "POSTE",
  name: "Poste du parc",
  date: "2026-11-07",
  startTime: "08:30",
  endTime: "16:30",
  organizer: "UL_VERSAILLES",
  organizerOther: "",
  place: "Parc (fictif)",
};

/** The mission as the page showed it. */
const seen = {
  ...input,
  date: day("2026-11-07"),
  organizerOther: null,
};

/** Messages of a refused input, by field. */
function errors(
  schema: {
    safeParse: (v: unknown) => {
      error?: { issues: { path: PropertyKey[]; message: string }[] };
    };
  },
  value: unknown,
) {
  return (schema.safeParse(value).error?.issues ?? []).map((i) => [i.path.join("."), i.message]);
}

describe("missionStatus", () => {
  const status = (
    date: Date,
    counts: Partial<{ registered: number; present: number; absent: number }> = {},
    cancelledAt: Date | null = null,
  ) => missionStatus({ date, cancelledAt, registered: 0, present: 0, absent: 0, ...counts }, TODAY);

  it.each([
    ["tomorrow, nobody", TOMORROW, {}, "UPCOMING"],
    ["tomorrow, registered people", TOMORROW, { registered: 2 }, "UPCOMING"],
    ["today, nobody", TODAY, {}, "UPCOMING"],
    ["today, registered people", TODAY, { registered: 1, present: 3 }, "TO_CONFIRM"],
    ["today, everybody confirmed", TODAY, { present: 1, absent: 1 }, "DONE"],
    ["today, everybody absent", TODAY, { absent: 1 }, "DONE"],
    ["yesterday, nobody", YESTERDAY, {}, "DONE"],
    ["yesterday, one still registered", YESTERDAY, { registered: 1, present: 3 }, "TO_CONFIRM"],
    ["yesterday, confirmed", YESTERDAY, { present: 3 }, "DONE"],
  ])("%s", (_label, date, counts, expected) => {
    expect(status(date, counts)).toBe(expected);
  });

  it("a cancelled mission is only cancelled", () => {
    for (const date of [YESTERDAY, TODAY, TOMORROW]) {
      expect(status(date, { registered: 2 }, TODAY)).toBe("CANCELLED");
    }
  });
});

describe("defaultAttendanceState", () => {
  it("present for a past mission, registered from today", () => {
    expect(defaultAttendanceState(YESTERDAY, TODAY)).toBe("PRESENT");
    expect(defaultAttendanceState(TODAY, TODAY)).toBe("REGISTERED");
    expect(defaultAttendanceState(TOMORROW, TODAY)).toBe("REGISTERED");
  });
});

describe("canJoinMission", () => {
  const person = { status: "ACTIVE", archived: false, leftAt: null } as const;

  it("everybody but a candidate, an archived person and somebody who left before", () => {
    for (const status of ["ACTIVE", "PAUSED", "SUSPENDED", "INACTIVE"] as const) {
      expect(canJoinMission({ ...person, status }, TODAY), status).toBe(true);
    }
    expect(canJoinMission({ ...person, status: "CANDIDATE" }, TODAY)).toBe(false);
    expect(canJoinMission({ ...person, archived: true }, TODAY)).toBe(false);
  });

  it("a person who left, until the day she left", () => {
    const left = { ...person, status: "LEFT", leftAt: TODAY } as const;
    expect(canJoinMission(left, YESTERDAY)).toBe(true);
    expect(canJoinMission(left, TODAY)).toBe(true);
    expect(canJoinMission(left, TOMORROW)).toBe(false);
    expect(canJoinMission({ ...left, leftAt: null }, YESTERDAY)).toBe(false);
  });
});

describe("canBePresent", () => {
  it("not a candidate, nor somebody gone before the mission", () => {
    expect(canBePresent({ status: "ACTIVE", leftAt: null }, TODAY)).toBe(true);
    expect(canBePresent({ status: "CANDIDATE", leftAt: null }, TODAY)).toBe(false);
    expect(canBePresent({ status: "LEFT", leftAt: TODAY }, TODAY)).toBe(true);
    expect(canBePresent({ status: "LEFT", leftAt: YESTERDAY }, TODAY)).toBe(false);
  });
});

describe("the commitment time", () => {
  it.each([
    ["09:00", "15:30", 390],
    ["00:00", "23:59", 1439],
    ["08:00", "08:01", 1],
    // An end before the start is the next day.
    ["19:00", "07:00", 720],
    ["23:59", "00:00", 1],
    ["08:01", "08:00", 1439],
  ])("from %s to %s: %i minutes", (start, end, minutes) => {
    expect(engagementMinutes(start, end)).toBe(minutes);
    expect(endsNextDay(start, end)).toBe(end < start);
  });

  it.each([
    ["08:00", "08:00"],
    ["", "08:00"],
    ["08:00", ""],
    ["8:00", "09:00"],
    ["08:00", "24:00"],
    [null, "08:00"],
    ["08:00", null],
  ])("nothing from %j to %j", (start, end) => {
    expect(engagementMinutes(start, end)).toBeNull();
  });

  it("is written in hours and minutes", () => {
    expect(formatDuration(480)).toBe("8 h");
    expect(formatDuration(90)).toBe("1 h 30");
    expect(formatDuration(65)).toBe("1 h 05");
    expect(formatDuration(45)).toBe("45 min");
  });
});

describe("texts", () => {
  it("says the hours, and the next day", () => {
    expect(formatHours("09:00", "12:00")).toBe("09:00 à 12:00");
    expect(formatHours("19:00", "07:00")).toBe("19:00 à 07:00 le lendemain");
  });

  it("says when a mission is, with the hours known", () => {
    const date = day("2026-10-24");
    const when = (startTime: string | null, endTime: string | null) =>
      formatMissionWhen({ date, startTime, endTime });
    expect(when("09:00", "15:30")).toBe("Samedi 24 octobre 2026 de 09:00 à 15:30");
    expect(when("19:00", "07:00")).toBe("Samedi 24 octobre 2026 de 19:00 à 07:00 le lendemain");
    expect(when("09:00", null)).toBe("Samedi 24 octobre 2026 à 09:00");
    expect(when(null, null)).toBe("Samedi 24 octobre 2026");
  });

  it("says whose mission it is, or nothing", () => {
    expect(organizerText({ organizer: "UL_VERSAILLES", organizerOther: null })).toBe(
      "UL Versailles",
    );
    expect(organizerText({ organizer: "DT78", organizerOther: null })).toBe("DT78");
    expect(organizerText({ organizer: "AUTRE", organizerOther: "UL fictive" })).toBe("UL fictive");
    expect(organizerText({ organizer: null, organizerOther: null })).toBeNull();
  });
});

describe("missionSchema", () => {
  it("reads a full form", () => {
    expect(missionSchema.parse(input)).toEqual({
      type: "POSTE",
      name: "Poste du parc",
      date: TOMORROW,
      startTime: "08:30",
      endTime: "16:30",
      organizer: "UL_VERSAILLES",
      organizerOther: null,
      place: "Parc (fictif)",
    });
  });

  it("the place is optional", () => {
    expect(missionSchema.parse({ ...input, place: "  " })).toMatchObject({ place: null });
    const { place: _p, ...rest } = input;
    expect(missionSchema.parse(rest)).toMatchObject({ place: null });
  });

  it("asks for both hours, and refuses an end equal to the start", () => {
    expect(errors(missionSchema, { ...input, startTime: "", endTime: "" })).toEqual([
      ["startTime", "Donne l'heure de début."],
      ["endTime", "Donne l'heure de fin."],
    ]);
    expect(errors(missionSchema, { ...input, endTime: undefined })).toEqual([
      ["endTime", "Donne l'heure de fin."],
    ]);
    expect(errors(missionSchema, { ...input, endTime: "08:30" })).toEqual([
      ["endTime", "La fin est à la même heure que le début."],
    ]);
    expect(missionSchema.safeParse({ ...input, endTime: "02:00" }).success).toBe(true);
  });

  it("asks whose mission it is, and which other", () => {
    expect(errors(missionSchema, { ...input, organizer: "" })).toEqual([
      ["organizer", "Choisis pour qui est la mission."],
    ]);
    expect(errors(missionSchema, { ...input, organizer: "AUTRE", organizerOther: " " })).toEqual([
      ["organizerOther", "Précise pour qui est la mission."],
    ]);
    expect(
      errors(missionSchema, { ...input, organizer: "AUTRE", organizerOther: "N".repeat(61) }),
    ).toEqual([["organizerOther", "60 caractères au maximum."]]);
    expect(
      missionSchema.parse({ ...input, organizer: "AUTRE", organizerOther: " UL\tfictive " }),
    ).toMatchObject({ organizer: "AUTRE", organizerOther: "UL fictive" });
    // A text left from « Autre » is not kept with another choice.
    expect(
      missionSchema.parse({ ...input, organizer: "DT78", organizerOther: "UL fictive" }),
    ).toMatchObject({ organizer: "DT78", organizerOther: null });
  });

  it("says every error at once", () => {
    expect(
      errors(missionSchema, {
        ...input,
        name: "",
        endTime: "08:30",
        organizer: "AUTRE",
        organizerOther: "",
      }).map(([field]) => field),
    ).toEqual(["name", "endTime", "organizerOther"]);
  });

  it("tabs, line breaks and runs of spaces become one space", () => {
    expect(
      missionSchema.parse({ ...input, name: " Poste\tdu  parc\n", place: "Parc\u0000\r\n nord" }),
    ).toMatchObject({ name: "Poste du parc", place: "Parc nord" });
  });

  it("refuses a blank name, even made only of tabs and line breaks", () => {
    for (const name of ["", "   ", "\t\n\r\n", "\u0000\u001f"]) {
      expect(errors(missionSchema, { ...input, name })).toEqual([
        ["name", "Le nom est obligatoire."],
      ]);
    }
  });

  it("counts 120 characters once cleaned, and never cuts the text", () => {
    const long = "N".repeat(120);
    expect(missionSchema.parse({ ...input, name: `  ${long}  `, place: long })).toMatchObject({
      name: long,
      place: long,
    });
    expect(errors(missionSchema, { ...input, name: `${long}N`, place: `${long}N` })).toEqual([
      ["name", "120 caractères au maximum."],
      ["place", "120 caractères au maximum."],
    ]);
  });

  it.each(["2026-02-31", "2027-02-29", "2026-13-01", "31/02/2026", ""])(
    "refuses the date « %s » instead of moving it",
    (date) => {
      expect(errors(missionSchema, { ...input, date })).toEqual([
        ["date", "Date invalide (JJ/MM/AAAA)."],
      ]);
    },
  );

  it("keeps the 29th of February of a leap year", () => {
    expect(missionSchema.parse({ ...input, date: "2028-02-29" }).date).toEqual(day("2028-02-29"));
  });

  it("asks to check a year outside 2020 to 2100", () => {
    for (const date of ["2019-12-31", "2101-01-01", "0026-11-07"]) {
      expect(errors(missionSchema, { ...input, date })).toEqual([["date", "Vérifie l'année."]]);
    }
    for (const date of ["2020-01-01", "2100-12-31"]) {
      expect(errors(missionSchema, { ...input, date })).toEqual([]);
    }
  });

  it("refuses a wrong time or type, and never reads a duration", () => {
    for (const wrong of ["25:00", "9:30", "12:60"]) {
      for (const field of ["startTime", "endTime"]) {
        expect(errors(missionSchema, { ...input, [field]: wrong })).toEqual([
          [field, "Heure invalide. Exemple : 08:30."],
        ]);
      }
    }
    expect(missionSchema.parse({ ...input, durationMinutes: 5 })).not.toHaveProperty(
      "durationMinutes",
    );
    expect(errors(missionSchema, { ...input, type: "FETE" })).toEqual([
      ["type", "Choisis un type de mission."],
    ]);
  });
});

describe("the other inputs", () => {
  it("a new mission takes 0 to 100 people", () => {
    const people = (n: number) => Array.from({ length: n }, (_, i) => `p${String(i)}`);
    expect(createMissionSchema.parse({ ...input, personIds: [] }).personIds).toEqual([]);
    expect(createMissionSchema.safeParse({ ...input, personIds: people(100) }).success).toBe(true);
    expect(createMissionSchema.safeParse({ ...input, personIds: people(101) }).success).toBe(false);
    expect(registerSchema.safeParse({ missionId: "m", personIds: people(100) }).success).toBe(true);
    expect(registerSchema.safeParse({ missionId: "m", personIds: people(101) }).success).toBe(
      false,
    );
    expect(errors(registerSchema, { missionId: "m", personIds: [] })).toEqual([
      ["personIds", "Choisis au moins une personne."],
    ]);
  });

  it("a change and a removal name the mission", () => {
    expect(updateMissionSchema.parse({ ...input, missionId: "m", seen }).missionId).toBe("m");
    expect(updateMissionSchema.safeParse({ ...input, seen }).success).toBe(false);
    expect(updateMissionSchema.safeParse({ ...input, missionId: "m" }).success).toBe(false);
    expect(removeSchema.safeParse({ missionId: "m", attendanceId: "a" }).success).toBe(true);
    expect(removeSchema.safeParse({ attendanceId: "a" }).success).toBe(false);
  });

  it("a change may leave out what an old mission does not say: both hours, or for whom", () => {
    const old = { ...input, missionId: "m", seen, startTime: "", endTime: "", organizer: null };
    expect(updateMissionSchema.parse(old)).toMatchObject({
      startTime: null,
      endTime: null,
      organizer: null,
      organizerOther: null,
    });
    expect(errors(updateMissionSchema, { ...old, startTime: "08:00" })).toEqual([
      ["endTime", "Donne l'heure de fin."],
    ]);
    expect(errors(updateMissionSchema, { ...old, endTime: "08:00" })).toEqual([
      ["startTime", "Donne l'heure de début."],
    ]);
  });

  it("a cancellation needs a reason, cleaned, of 500 characters at most", () => {
    const parse = (reason: string) => cancelMissionSchema.safeParse({ missionId: "m", reason });
    expect(parse(" Alerte\n\nmétéo ").data?.reason).toBe("Alerte météo");
    expect(parse("M".repeat(500)).success).toBe(true);
    expect(parse("M".repeat(501)).success).toBe(false);
    for (const reason of ["", "  ", "\t\n"]) {
      expect(errors(cancelMissionSchema, { missionId: "m", reason })).toEqual([
        ["reason", "Le motif est obligatoire."],
      ]);
    }
  });

  const line = {
    attendanceId: "a",
    from: "PRESENT",
    fromRole: "VOLUNTEER",
    fromRoleReferenceId: null,
    fromStartTime: null,
    fromEndTime: null,
    fromMinutes: 90,
    state: "PRESENT",
    role: "TRAINEE",
    roleReferenceId: null,
    startTime: null,
    endTime: null,
  };

  it("own hours are a start and an end, or neither", () => {
    const hours = (startTime: unknown, endTime: unknown) => ({
      missionId: "m",
      lines: [{ ...line, startTime, endTime }],
    });
    expect(attendanceSchema.parse(hours("22:00", "06:00")).lines[0]).toMatchObject({
      startTime: "22:00",
      endTime: "06:00",
    });
    for (const none of ["", null, undefined])
      expect(attendanceSchema.parse(hours(none, none)).lines[0]).toMatchObject({
        startTime: null,
        endTime: null,
      });
    expect(errors(attendanceSchema, hours("08:00", ""))).toEqual([
      ["lines.0.endTime", "Donne l'heure de fin."],
    ]);
    expect(errors(attendanceSchema, hours("", "08:00"))).toEqual([
      ["lines.0.startTime", "Donne l'heure de début."],
    ]);
    expect(errors(attendanceSchema, hours("08:00", "08:00"))).toEqual([
      ["lines.0.endTime", "La fin est à la même heure que le début."],
    ]);
  });

  it("a line says everything that was loaded", () => {
    const parse = (value: unknown) =>
      attendanceSchema.safeParse({ missionId: "m", lines: [value] });
    expect(parse(line).data?.lines[0]).toEqual(line);
    for (const key of ["from", "fromRole", "fromStartTime", "fromEndTime", "fromMinutes"]) {
      expect(parse({ ...line, [key]: undefined }).success, key).toBe(false);
    }
  });

  it("saves at most 200 lines", () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...line, attendanceId: `a${String(i)}` }));
    expect(attendanceSchema.safeParse({ missionId: "m", lines: lines(200) }).success).toBe(true);
    expect(attendanceSchema.safeParse({ missionId: "m", lines: lines(201) }).success).toBe(false);
  });
});

describe("own hours outside the mission", () => {
  const hours = (startTime: string | null, endTime: string | null, durationMinutes = 0) => ({
    startTime,
    endTime,
    durationMinutes: engagementMinutes(startTime, endTime) ?? durationMinutes,
  });
  const morning = hours("08:00", "12:00");
  const night = hours("19:00", "07:00");
  const old = hours(null, null, 300);

  it.each([
    ["the start and the end exchanged", "14:00", "10:00", morning, true],
    ["another time of the day", "14:00", "16:00", morning, true],
    ["more than an hour before", "06:59", "12:00", morning, true],
    ["more than an hour after", "08:00", "13:01", morning, true],
    ["an hour around", "07:00", "13:00", morning, false],
    ["inside", "09:00", "10:00", morning, false],
    ["the end of a night", "02:00", "07:00", night, false],
    ["the start of a night", "18:30", "23:00", night, false],
    ["the afternoon before a night", "14:00", "18:00", night, true],
    ["around midnight", "23:30", "01:00", hours("00:15", "02:00"), false],
    ["no longer than the old mission", "20:00", "02:00", old, false],
    ["longer than the old mission", "20:00", "02:01", old, true],
    ["one hour missing", "14:00", null, morning, false],
  ])("%s", (_label, startTime, endTime, mission, expected) => {
    expect(outsideMission({ startTime, endTime }, mission)).toBe(expected);
  });
});
