import { describe, expect, it } from "vitest";
import {
  attendanceSchema,
  cancelMissionSchema,
  canBePresent,
  canJoinMission,
  createMissionSchema,
  defaultAttendanceState,
  formatDuration,
  missionSchema,
  missionStatus,
  parseDuration,
  registerSchema,
  removeSchema,
  updateMissionSchema,
} from "@/lib/missions";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-11-06");
const YESTERDAY = day("2026-11-05");
const TOMORROW = day("2026-11-07");

const DURATION_MESSAGE = "Durée invalide. Exemple : 8 h ou 1 h 30.";

const input = {
  type: "POSTE",
  name: "Poste du parc",
  date: "2026-11-07",
  startTime: "08:30",
  durationMinutes: "8 h",
  place: "Parc (fictif)",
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

describe("durations", () => {
  it.each([
    ["8", 480],
    ["8 h", 480],
    [" 8H ", 480],
    ["8,5", 510],
    ["8.5 h", 510],
    ["1 h 30", 90],
    ["1h30", 90],
    ["1 h 30 min", 90],
    ["1 h 05", 65],
    ["45 min", 45],
    ["90 min", 90],
    ["168 h", 10_080],
  ])("reads « %s »", (raw, minutes) => {
    expect(parseDuration(raw)).toBe(minutes);
  });

  it.each(["", "0", "0 h", "abc", "200 h", "168 h 01", "1 h 60", "-1", "8 h 5,5", "8 9", "0,001"])(
    "refuses « %s »",
    (raw) => {
      expect(parseDuration(raw)).toBeNull();
    },
  );

  it("writes them, and reads back every one it writes", () => {
    expect(formatDuration(480)).toBe("8 h");
    expect(formatDuration(90)).toBe("1 h 30");
    expect(formatDuration(65)).toBe("1 h 05");
    expect(formatDuration(45)).toBe("45 min");
    for (let m = 1; m <= 10_080; m += 1) {
      if (parseDuration(formatDuration(m)) !== m) throw new Error(String(m));
    }
  });
});

describe("missionSchema", () => {
  it("reads a full form", () => {
    expect(missionSchema.parse(input)).toEqual({
      type: "POSTE",
      name: "Poste du parc",
      date: TOMORROW,
      startTime: "08:30",
      durationMinutes: 480,
      place: "Parc (fictif)",
    });
  });

  it("the start time and the place are optional", () => {
    expect(missionSchema.parse({ ...input, startTime: "", place: "  " })).toMatchObject({
      startTime: null,
      place: null,
    });
    const { startTime: _s, place: _p, ...rest } = input;
    expect(missionSchema.parse(rest)).toMatchObject({ startTime: null, place: null });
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

  it("refuses a wrong duration, time or type", () => {
    for (const durationMinutes of ["", "0", "abc", "200 h"]) {
      expect(errors(missionSchema, { ...input, durationMinutes })).toEqual([
        ["durationMinutes", DURATION_MESSAGE],
      ]);
    }
    for (const startTime of ["25:00", "9:30", "12:60"]) {
      expect(errors(missionSchema, { ...input, startTime })).toEqual([
        ["startTime", "Heure invalide. Exemple : 08:30."],
      ]);
    }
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
    expect(updateMissionSchema.parse({ ...input, missionId: "m" }).missionId).toBe("m");
    expect(updateMissionSchema.safeParse(input).success).toBe(false);
    expect(removeSchema.safeParse({ missionId: "m", attendanceId: "a" }).success).toBe(true);
    expect(removeSchema.safeParse({ attendanceId: "a" }).success).toBe(false);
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

  it("own hours are typed as text, or sent back as the minutes loaded", () => {
    const line = {
      attendanceId: "a",
      from: "REGISTERED",
      fromRole: "VOLUNTEER",
      fromMinutes: null,
      state: "PRESENT",
      role: "TRAINEE",
    };
    const minutes = (value: unknown) =>
      attendanceSchema.parse({ missionId: "m", lines: [{ ...line, minutes: value }] }).lines[0]
        ?.minutes;
    expect(minutes("1 h 30")).toBe(90);
    expect(minutes(90)).toBe(90);
    expect(minutes("")).toBeNull();
    expect(minutes(null)).toBeNull();
    expect(minutes(undefined)).toBeNull();
    for (const wrong of ["abc", "200 h", 0, 10_081, 1.5]) {
      expect(
        errors(attendanceSchema, { missionId: "m", lines: [{ ...line, minutes: wrong }] }),
      ).toEqual([["lines.0.minutes", DURATION_MESSAGE]]);
    }
  });

  it("a line says everything that was loaded", () => {
    const line = {
      attendanceId: "a",
      from: "PRESENT",
      fromRole: "VOLUNTEER",
      fromMinutes: 90,
      state: "PRESENT",
      role: "VOLUNTEER",
      minutes: null,
    };
    const parse = (value: unknown) =>
      attendanceSchema.safeParse({ missionId: "m", lines: [value] });
    expect(parse(line).data?.lines[0]).toEqual(line);
    for (const key of ["from", "fromRole", "fromMinutes"]) {
      expect(parse({ ...line, [key]: undefined }).success, key).toBe(false);
    }
  });

  it("saves at most 200 lines", () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        attendanceId: `a${String(i)}`,
        from: "REGISTERED",
        fromRole: "VOLUNTEER",
        fromMinutes: 90,
        state: "ABSENT",
        role: "VOLUNTEER",
        minutes: null,
      }));
    expect(attendanceSchema.safeParse({ missionId: "m", lines: lines(200) }).success).toBe(true);
    expect(attendanceSchema.safeParse({ missionId: "m", lines: lines(201) }).success).toBe(false);
  });
});
