import { describe, expect, it } from "vitest";
import type { PersonStatus } from "@/generated/prisma/enums";
import { isValidState, trainingState } from "@/server/qualification";
import {
  awaitsConfirmation,
  returnsAfter,
  trainingNeeds,
  type NeedPerson,
  type NeedRecord,
  type NeedTraining,
  type NeedWish,
} from "@/server/trainingNeeds";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = d("2026-11-06");
const config = { day, alertDays: 60 };

/** An instant when a date was cancelled, and another one. */
const CANCELLED = new Date("2026-10-01T09:00:00.000Z");
const OTHER = new Date("2026-09-20T09:00:00.000Z");

const line = (extra: Partial<NeedRecord>): NeedRecord => ({
  result: "REGISTERED",
  date: null,
  expiresAt: null,
  cancelledAt: null,
  createdAt: d("2026-01-01"),
  session: null,
  ...extra,
});
const passed = (date: string | null, expires: string | null = null, extra = {}) =>
  line({
    result: "PASSED",
    date: date ? d(date) : null,
    expiresAt: expires ? d(expires) : null,
    ...extra,
  });
const failed = (date: string | null) => line({ result: "FAILED", date: date ? d(date) : null });
const absent = (date: string | null) => line({ result: "ABSENT", date: date ? d(date) : null });
const toConfirm = (date: string | null) =>
  line({ result: "TO_CONFIRM", date: date ? d(date) : null });
const toConfirmOnCancelledDate = (date: string) => ({
  ...toConfirm(date),
  session: { startDate: d(date), endDate: null, cancelledAt: CANCELLED },
});
/** A result to confirm on a date of several days. */
const toConfirmOver = (start: string, end: string) => ({
  ...toConfirm(start),
  session: { startDate: d(start), endDate: d(end), cancelledAt: null },
});
/** A registration on a date; `session` and `own`: when each was cancelled. */
const registered = (
  date: string | null,
  { session = null, own = null }: { session?: Date | null; own?: Date | null } = {},
) =>
  line({
    date: date ? d(date) : null,
    cancelledAt: own,
    session: date ? { startDate: d(date), endDate: null, cancelledAt: session } : null,
  });
/** A registration cancelled together with its date. */
const dateCancelled = (date: string, at = CANCELLED) => registered(date, { session: at, own: at });
/** The old version cancelled the date and left the line. */
const leftBehind = (date: string) => registered(date, { session: CANCELLED });

const wish = (extra: Partial<NeedWish> = {}): NeedWish => ({
  id: "w1",
  status: "OPEN",
  priority: 0,
  comment: null,
  createdAt: d("2026-05-01"),
  ...extra,
});

function person(
  training: Partial<NeedTraining>,
  { id = "p1", status = "ACTIVE" }: { id?: string; status?: PersonStatus } = {},
): NeedPerson {
  return {
    id,
    status,
    trainings: [
      { referenceId: "pse", referenceActive: true, records: [], wishes: [], ...training },
    ],
  };
}

/** Kind and day of each reason. */
function reasons(p: NeedPerson): string[] {
  return trainingNeeds([p], config).flatMap((n) =>
    n.reasons.map((r) =>
      "at" in r ? `${r.kind} ${r.at?.toISOString().slice(0, 10) ?? "?"}` : r.kind,
    ),
  );
}

const WISH = "WISH 2026-05-01";

it.each<[string, Partial<NeedTraining>, true | undefined]>([
  ["valid", { records: [passed("2026-01-10", "2027-12-31")] }, true],
  ["passed without a date", { records: [passed(null)] }, true],
  ["never passed", {}, undefined],
  ["expired", { records: [passed("2022-01-10", "2025-12-31")] }, undefined],
  // The other reason says until when.
  ["expiring soon", { records: [passed("2024-12-01", "2026-12-01")] }, undefined],
  [
    "valid, its date cancelled",
    { records: [passed("2026-01-10"), leftBehind("2026-11-20")] },
    true,
  ],
])("a request says that the training is still valid: %s", (_name, training, expected) => {
  const [need] = trainingNeeds([person({ wishes: [wish()], ...training })], config);
  const asked = need?.reasons.find((r) => r.kind === "WISH");
  expect(asked).toBeDefined();
  expect(asked?.stillValid).toBe(expected);
});

describe("trainingNeeds, the table of the rule", () => {
  it.each<[string, Partial<NeedTraining>, string[]]>([
    ["nothing known", {}, []],

    // Requests
    ["an open request", { wishes: [wish()] }, [WISH]],
    ["a waiting request", { wishes: [wish({ status: "WAITLISTED" })] }, [WISH]],
    ["a planned request without registration", { wishes: [wish({ status: "SCHEDULED" })] }, [WISH]],
    [
      "a planned request whose registration was cancelled alone",
      {
        wishes: [wish({ status: "SCHEDULED" })],
        records: [registered("2026-12-01", { own: OTHER })],
      },
      [WISH],
    ],
    ["a request that is done", { wishes: [wish({ status: "DONE" })] }, []],
    ["a request withdrawn", { wishes: [wish({ status: "CANCELLED" })] }, []],
    [
      "a request withdrawn, then made again",
      { wishes: [wish({ id: "w0", status: "CANCELLED" }), wish()] },
      [WISH],
    ],
    // Entered by a manager on purpose: never hidden, valid or not.
    [
      "a request for a renewal, the training being valid",
      { wishes: [wish()], records: [passed("2026-01-10", "2027-12-31")] },
      [WISH],
    ],
    [
      "a request for a training passed without a date",
      { wishes: [wish()], records: [passed(null)] },
      [WISH],
    ],
    [
      "a request for a renewal, the training expiring soon",
      { wishes: [wish()], records: [passed("2024-12-01", "2026-12-01")] },
      [WISH, "EXPIRING 2026-12-01"],
    ],
    [
      "a request for a renewal, passed on an unknown day and expiring soon",
      { wishes: [wish()], records: [passed(null, "2026-12-01")] },
      [WISH],
    ],
    [
      "a request for a renewal, the training having expired",
      { wishes: [wish()], records: [passed("2022-01-10", "2025-12-31")] },
      [WISH, "EXPIRED 2025-12-31"],
    ],
    [
      "a request and a failure after a valid pass",
      { wishes: [wish()], records: [passed("2026-01-10", "2027-12-31"), failed("2026-06-01")] },
      [WISH, "FAILED 2026-06-01"],
    ],

    // Registered on a date: out, whatever the other reasons are
    [
      "registered on a date to come",
      { wishes: [wish()], records: [registered("2026-12-01"), passed("2024-01-10", "2025-12-31")] },
      [],
    ],
    ["registered today", { wishes: [wish()], records: [registered("2026-11-06")] }, []],
    [
      "a past date that waits for its result",
      { wishes: [wish()], records: [registered("2026-10-10"), failed("2026-06-01")] },
      [],
    ],
    [
      "an imported line: a date and no session",
      { wishes: [wish()], records: [line({ date: d("2026-12-01") })] },
      [],
    ],
    [
      "one date cancelled, registered on another",
      { records: [dateCancelled("2026-11-20"), registered("2026-12-01")] },
      [],
    ],

    // Failed, absent
    ["failed", { records: [failed("2026-06-01")] }, ["FAILED 2026-06-01"]],
    ["absent", { records: [absent("2026-06-01")] }, ["ABSENT 2026-06-01"]],
    [
      "only the latest result counts",
      { records: [absent("2026-08-01"), failed("2026-06-01")] },
      ["ABSENT 2026-08-01"],
    ],
    ["failed, then passed", { records: [failed("2026-06-01"), passed("2026-08-01")] }, []],
    [
      "failed and passed the same day",
      { records: [failed("2026-06-01"), passed("2026-06-01")] },
      [],
    ],
    [
      "passed, then absent from the renewal",
      { records: [passed("2024-06-01", "2027-12-31"), absent("2026-06-01")] },
      ["ABSENT 2026-06-01"],
    ],
    ["failed, and a pass without date", { records: [failed("2026-06-01"), passed(null)] }, []],
    [
      "failed, then a result to confirm",
      { records: [failed("2026-06-01"), toConfirm("2026-08-01")] },
      [],
    ],
    // Imported without a date: kept until something valid or planned covers it.
    ["failed without date", { records: [failed(null)] }, ["FAILED ?"]],
    ["absent without date", { records: [absent(null)] }, ["ABSENT ?"]],
    ["failed and absent without date", { records: [absent(null), failed(null)] }, ["FAILED ?"]],
    [
      "failed without date, valid",
      { records: [failed(null), passed("2026-01-10", "2027-12-31")] },
      [],
    ],
    ["failed without date, a pass without date", { records: [failed(null), passed(null)] }, []],
    [
      "failed without date, a pass that expires soon",
      { records: [failed(null), passed("2024-01-10", "2026-12-31")] },
      ["EXPIRING 2026-12-31"],
    ],
    [
      "failed without date, expired",
      { records: [failed(null), passed("2024-01-10", "2025-12-31")] },
      ["FAILED ?", "EXPIRED 2025-12-31"],
    ],
    [
      "failed without date, registered on a date",
      { records: [failed(null), registered("2026-12-01")] },
      [],
    ],
    [
      "failed without date, a result to confirm",
      { records: [failed(null), toConfirm("2026-10-01")] },
      [],
    ],
    [
      "failed without date, absent since",
      { records: [failed(null), absent("2026-06-01")] },
      ["ABSENT 2026-06-01"],
    ],
    [
      "failed without date, absent more than 12 months ago",
      { records: [failed(null), absent("2025-06-01")] },
      ["FAILED ?"],
    ],
    [
      "failed without its own date, on a known date",
      {
        records: [
          {
            ...failed(null),
            session: { startDate: d("2026-06-01"), endDate: null, cancelledAt: null },
          },
        ],
      },
      ["FAILED 2026-06-01"],
    ],
    [
      "failed without date, entered by mistake and cancelled",
      { records: [{ ...failed(null), cancelledAt: OTHER }] },
      [],
    ],
    [
      "failed one day less than 12 months ago",
      { records: [failed("2025-11-07")] },
      ["FAILED 2025-11-07"],
    ],
    ["failed exactly 12 months ago", { records: [failed("2025-11-06")] }, []],
    ["absent more than 12 months ago", { records: [absent("2025-11-05")] }, []],
    [
      "a failure entered by mistake, cancelled",
      { records: [{ ...failed("2026-06-01"), cancelledAt: OTHER }] },
      [],
    ],

    // Date cancelled
    [
      "date cancelled with its lines",
      { records: [dateCancelled("2026-11-20")] },
      ["DATE_CANCELLED 2026-11-20"],
    ],
    [
      "date cancelled by the old version",
      { records: [leftBehind("2026-11-20")] },
      ["DATE_CANCELLED 2026-11-20"],
    ],
    [
      "date cancelled by the old version, request still planned",
      { records: [leftBehind("2026-11-20")], wishes: [wish({ status: "SCHEDULED" })] },
      [WISH, "DATE_CANCELLED 2026-11-20"],
    ],
    ["line cancelled alone", { records: [registered("2026-11-20", { own: OTHER })] }, []],
    [
      "line cancelled alone before the date was",
      { records: [registered("2026-11-20", { own: OTHER, session: CANCELLED })] },
      [],
    ],
    [
      "two dates cancelled: the latest one",
      { records: [dateCancelled("2026-10-20"), dateCancelled("2026-11-20")] },
      ["DATE_CANCELLED 2026-11-20"],
    ],
    [
      "two dates cancelled, a result replaced the latest only",
      {
        records: [
          dateCancelled("2026-11-20", new Date("2026-03-01T09:00:00.000Z")),
          passed("2026-03-15", "2027-12-31"),
          dateCancelled("2026-10-10"),
        ],
      },
      ["DATE_CANCELLED 2026-10-10"],
    ],
    [
      "date cancelled, passed later",
      { records: [dateCancelled("2026-10-10"), passed("2026-10-20")] },
      [],
    ],
    [
      "date cancelled, passed on another date before the planned day",
      { records: [dateCancelled("2026-11-20"), passed("2026-10-15")] },
      [],
    ],
    [
      "date of a renewal cancelled, passed long before",
      { records: [dateCancelled("2026-11-20"), passed("2024-10-15", "2027-12-31")] },
      ["DATE_CANCELLED 2026-11-20"],
    ],
    [
      "date cancelled, a pass without date entered since",
      {
        records: [
          dateCancelled("2026-11-20"),
          passed(null, null, { createdAt: new Date("2026-10-02T09:00:00.000Z") }),
        ],
      },
      [],
    ],
    [
      "date of a renewal cancelled, a pass without date known before",
      { records: [dateCancelled("2026-11-20"), passed(null)] },
      ["DATE_CANCELLED 2026-11-20"],
    ],
    ["a date exactly 12 months ago, cancelled", { records: [dateCancelled("2025-11-06")] }, []],
    [
      "a date one day less than 12 months ago, cancelled",
      { records: [dateCancelled("2025-11-07")] },
      ["DATE_CANCELLED 2025-11-07"],
    ],
    [
      "a date one day more than 12 months ago, cancelled",
      { records: [dateCancelled("2025-11-05")] },
      [],
    ],
    ["an old date cancelled by the old version", { records: [leftBehind("2025-06-01")] }, []],
    [
      "an old date cancelled by the old version, request still planned",
      { records: [leftBehind("2025-06-01")], wishes: [wish({ status: "SCHEDULED" })] },
      [WISH],
    ],
    [
      "an old date cancelled by the old version, expired and registered without a date",
      {
        records: [leftBehind("2025-06-01"), passed("2024-01-10", "2025-12-31"), registered(null)],
      },
      ["EXPIRED 2025-12-31", "NO_DATE"],
    ],
    [
      "a date to come, cancelled more than 12 months ago",
      { records: [dateCancelled("2026-11-20", new Date("2025-10-01T09:00:00.000Z"))] },
      ["DATE_CANCELLED 2026-11-20"],
    ],
    [
      "failed, then the next date was cancelled",
      { records: [failed("2026-06-01"), dateCancelled("2026-11-20")] },
      ["FAILED 2026-06-01", "DATE_CANCELLED 2026-11-20"],
    ],
    [
      "failed, then the next date was cancelled by the old version",
      { records: [failed("2026-06-01"), leftBehind("2026-11-20")] },
      ["FAILED 2026-06-01", "DATE_CANCELLED 2026-11-20"],
    ],
    [
      "date cancelled, then absent from another one",
      { records: [dateCancelled("2026-10-10"), absent("2026-10-20")] },
      ["ABSENT 2026-10-20"],
    ],

    // Expired, expiring
    ["expired", { records: [passed("2024-01-10", "2025-12-31")] }, ["EXPIRED 2025-12-31"]],
    [
      "last day of validity today",
      { records: [passed("2024-01-10", "2026-11-06")] },
      ["EXPIRING 2026-11-06"],
    ],
    [
      "expired yesterday",
      { records: [passed("2024-01-10", "2026-11-05")] },
      ["EXPIRED 2026-11-05"],
    ],
    [
      "expires at the end of the delay",
      { records: [passed("2024-01-10", "2027-01-05")] },
      ["EXPIRING 2027-01-05"],
    ],
    ["expires after the delay", { records: [passed("2024-01-10", "2027-01-06")] }, []],
    [
      "expired, then renewed",
      { records: [passed("2024-01-10", "2025-12-31"), passed("2026-01-10", "2027-12-31")] },
      [],
    ],
    [
      "expired, and the date of the renewal was cancelled by the old version",
      { records: [passed("2024-01-10", "2025-12-31"), leftBehind("2026-11-20")] },
      ["DATE_CANCELLED 2026-11-20", "EXPIRED 2025-12-31"],
    ],
    [
      "expired, a result to confirm",
      { records: [passed("2024-01-10", "2025-12-31"), toConfirm("2026-10-01")] },
      [],
    ],
    [
      "expired, a result to confirm more than 12 months ago",
      { records: [passed("2022-01-01", "2023-12-31"), toConfirm("2025-09-15")] },
      ["EXPIRED 2023-12-31"],
    ],
    [
      "expired, a result to confirm exactly 12 months ago",
      { records: [passed("2022-01-01", "2023-12-31"), toConfirm("2025-11-06")] },
      ["EXPIRED 2023-12-31"],
    ],
    [
      "expired, a result to confirm one day less than 12 months ago",
      { records: [passed("2022-01-01", "2023-12-31"), toConfirm("2025-11-07")] },
      [],
    ],
    [
      "expired, a result to confirm today",
      { records: [passed("2022-01-01", "2023-12-31"), toConfirm("2026-11-06")] },
      ["EXPIRED 2023-12-31"],
    ],
    [
      "expired, a result to confirm yesterday",
      { records: [passed("2022-01-01", "2023-12-31"), toConfirm("2026-11-05")] },
      [],
    ],
    [
      "expired, a result to confirm on a cancelled date",
      { records: [passed("2022-01-01", "2023-12-31"), toConfirmOnCancelledDate("2026-10-01")] },
      ["EXPIRED 2023-12-31"],
    ],
    [
      "failed, then a result to confirm today",
      { records: [failed("2026-06-01"), toConfirm("2026-11-06")] },
      ["FAILED 2026-06-01"],
    ],
    [
      "absent, then a result to confirm on a cancelled date",
      { records: [absent("2026-06-01"), toConfirmOnCancelledDate("2026-10-01")] },
      ["ABSENT 2026-06-01"],
    ],
    [
      "date cancelled, then a result to confirm today",
      { records: [dateCancelled("2026-10-10"), toConfirm("2026-11-06")] },
      ["DATE_CANCELLED 2026-10-10"],
    ],
    [
      "date cancelled, then a result to confirm yesterday",
      { records: [dateCancelled("2026-10-10"), toConfirm("2026-11-05")] },
      [],
    ],
    [
      "a date to come cancelled long ago, then a pass that has expired since",
      {
        records: [
          dateCancelled("2026-11-20", new Date("2025-10-01T09:00:00.000Z")),
          passed("2026-02-01", "2026-06-30"),
        ],
      },
      ["DATE_CANCELLED 2026-11-20", "EXPIRED 2026-06-30"],
    ],
    [
      "a date to come cancelled long ago, then failed more than 12 months ago",
      {
        records: [
          dateCancelled("2026-11-20", new Date("2025-10-01T09:00:00.000Z")),
          failed("2025-10-15"),
        ],
      },
      ["DATE_CANCELLED 2026-11-20"],
    ],
    [
      "expired, a result to confirm older than the pass",
      { records: [passed("2024-01-10", "2025-12-31"), toConfirm("2023-10-01")] },
      ["EXPIRED 2025-12-31"],
    ],
    [
      "expired, a result to confirm without date",
      { records: [passed("2024-01-10", "2025-12-31"), toConfirm(null)] },
      ["EXPIRED 2025-12-31"],
    ],
    [
      "expiring, a result to confirm without date",
      { records: [passed("2024-01-10", "2026-12-31"), toConfirm(null)] },
      ["EXPIRING 2026-12-31"],
    ],

    // Registered without a date
    ["registered without a date", { records: [registered(null)] }, ["NO_DATE"]],
    [
      "a planned request, registered without a date",
      { records: [registered(null)], wishes: [wish({ status: "SCHEDULED" })] },
      ["NO_DATE"],
    ],
    [
      "expired, registered without a date",
      { records: [registered(null), passed("2024-01-10", "2025-12-31")] },
      ["EXPIRED 2025-12-31", "NO_DATE"],
    ],
    [
      "registered without a date, passed since",
      { records: [registered(null), passed("2026-06-01", "2027-12-31")] },
      [],
    ],
    [
      "registered without a date, passed since without expiry",
      { records: [registered(null), passed("2026-06-01")] },
      [],
    ],
    [
      "registered without a date the day of the pass",
      { records: [registered(null), passed("2026-01-01", "2027-12-31")] },
      ["NO_DATE"],
    ],
    [
      "registered without a date for a renewal, passed before",
      { records: [registered(null), passed("2025-06-01", "2027-12-31")] },
      ["NO_DATE"],
    ],
    [
      "registered without a date, passed since, expired since",
      { records: [registered(null), passed("2026-02-01", "2026-06-30")] },
      ["EXPIRED 2026-06-30", "NO_DATE"],
    ],
    [
      "registered without a date, passed since, request still planned",
      {
        records: [registered(null), passed("2026-06-01", "2027-12-31")],
        wishes: [wish({ status: "SCHEDULED" })],
      },
      [WISH],
    ],
    ["undated registration cancelled", { records: [registered(null, { own: OTHER })] }, []],
  ])("%s", (_name, training, expected) => {
    expect(reasons(person(training))).toEqual(expected);
  });

  it("a cancellation late in the evening belongs to the next day in Paris", () => {
    // 23:30 UTC on 14/10 is 01:30 on 15/10 in Paris: a pass of the 14th is older.
    const late = new Date("2026-10-14T23:30:00.000Z");
    const cancelled = dateCancelled("2026-11-20", late);
    expect(reasons(person({ records: [cancelled, passed("2026-10-14")] }))).toEqual([
      "DATE_CANCELLED 2026-11-20",
    ]);
    expect(reasons(person({ records: [cancelled, passed("2026-10-15")] }))).toEqual([]);
  });
});

describe("trainingNeeds, who and what", () => {
  const everything: Partial<NeedTraining> = {
    wishes: [wish()],
    records: [passed("2024-01-10", "2025-12-31"), failed("2026-06-01"), registered(null)],
  };

  it.each<[PersonStatus, string[]]>([
    ["ACTIVE", [WISH, "FAILED 2026-06-01", "EXPIRED 2025-12-31", "NO_DATE"]],
    ["PAUSED", [WISH, "FAILED 2026-06-01", "EXPIRED 2025-12-31", "NO_DATE"]],
    ["CANDIDATE", [WISH, "FAILED 2026-06-01", "NO_DATE"]],
    ["SUSPENDED", []],
    ["INACTIVE", []],
    ["LEFT", []],
  ])("%s", (status, expected) => {
    expect(reasons(person(everything, { status }))).toEqual(expected);
  });

  it("an inactive item of the reference list keeps its requests only", () => {
    expect(reasons(person({ ...everything, referenceActive: false }))).toEqual([WISH]);
    expect(reasons(person({ ...everything, referenceActive: false, wishes: [] }))).toEqual([]);
  });

  it("an inactive item: an undated registration does not hide a planned request", () => {
    const training = { records: [registered(null)], wishes: [wish({ status: "SCHEDULED" })] };
    expect(reasons(person({ ...training, referenceActive: false }))).toEqual([WISH]);
  });

  it("one line per person and training, with every reason and the request to act on", () => {
    const [need, ...others] = trainingNeeds(
      [
        person({
          wishes: [wish({ id: "w7", priority: 2, comment: "Le samedi" })],
          records: [passed("2024-01-10", "2025-12-31")],
        }),
      ],
      config,
    );
    expect(others).toEqual([]);
    expect(need).toEqual({
      personId: "p1",
      referenceId: "pse",
      wishId: "w7",
      reasons: [
        { kind: "WISH", at: d("2026-05-01"), priority: 2, comment: "Le samedi" },
        { kind: "EXPIRED", at: d("2025-12-31") },
      ],
    });
  });

  it("no request, no `wishId`", () => {
    const [need] = trainingNeeds([person({ records: [failed("2026-06-01")] })], config);
    expect(need?.wishId).toBeNull();
  });

  it("orders by priority, then expired, then oldest; equal lines keep their order", () => {
    const people = [
      person({ records: [registered(null)] }, { id: "no-date" }),
      person({ records: [failed("2026-06-01")] }, { id: "failed-b" }),
      person({ records: [failed("2026-06-01")] }, { id: "failed-a" }),
      person({ wishes: [wish()] }, { id: "asked-in-may" }),
      person({ records: [passed("2024-01-10", "2026-06-30")] }, { id: "expired-june" }),
      person({ records: [passed("2023-01-10", "2025-12-31")] }, { id: "expired-december" }),
      person({ wishes: [wish({ priority: 1 })] }, { id: "priority-1" }),
      person({ wishes: [wish({ priority: 3 })] }, { id: "priority-3" }),
    ];
    expect(trainingNeeds(people, config).map((n) => n.personId)).toEqual([
      "priority-3",
      "priority-1",
      "expired-december",
      "expired-june",
      "asked-in-may",
      "failed-b",
      "failed-a",
      "no-date",
    ]);
  });
});

describe("awaitsConfirmation", () => {
  it.each<[string, NeedRecord, boolean]>([
    ["yesterday", toConfirm("2026-11-05"), true],
    ["today", toConfirm("2026-11-06"), false],
    ["one day less than 12 months ago", toConfirm("2025-11-07"), true],
    ["exactly 12 months ago", toConfirm("2025-11-06"), false],
    ["without date", toConfirm(null), false],
    ["on a cancelled date", toConfirmOnCancelledDate("2026-10-01"), false],
    ["cancelled", { ...toConfirm("2026-10-01"), cancelledAt: OTHER }, false],
    ["another result", failed("2026-10-01"), false],
    ["several days, the last one yesterday", toConfirmOver("2026-11-03", "2026-11-05"), true],
    ["several days, the last one today", toConfirmOver("2026-11-05", "2026-11-06"), false],
    ["several days across the 12 months", toConfirmOver("2025-11-05", "2025-11-07"), true],
  ])("%s", (_name, record, expected) => {
    expect(awaitsConfirmation(record, day)).toBe(expected);
  });
});

describe("nobody is lost", () => {
  const LONG_AGO = new Date("2025-10-01T09:00:00.000Z");
  const KINDS: Record<string, NeedRecord> = {
    "registered, date to come": registered("2026-12-01"),
    "registered, past date": registered("2026-10-10"),
    "registered, no date": registered(null),
    "to confirm, recent": toConfirm("2026-10-15"),
    "to confirm, old": toConfirm("2025-09-15"),
    "to confirm, today": toConfirm("2026-11-06"),
    "to confirm, no date": toConfirm(null),
    "to confirm, cancelled date": toConfirmOnCancelledDate("2026-10-15"),
    "passed, valid": passed("2026-02-01", "2027-12-31"),
    "passed, expired": passed("2022-01-01", "2023-12-31"),
    "passed, expired since": passed("2026-02-01", "2026-06-30"),
    "passed, no date": passed(null),
    "failed, recent": failed("2026-06-01"),
    "failed, old": failed("2025-10-15"),
    "absent, recent": absent("2026-08-01"),
    "absent, old": absent("2024-06-01"),
    "failed, no date": failed(null),
    "absent, no date": absent(null),
    "date cancelled, to come": dateCancelled("2026-11-20"),
    "date cancelled, recent": dateCancelled("2026-10-10"),
    "date cancelled, old": dateCancelled("2025-06-01", new Date("2025-05-20T09:00:00.000Z")),
    "date cancelled long ago, to come": dateCancelled("2026-11-20", LONG_AGO),
    "old version, recent": leftBehind("2026-10-10"),
    "old version, old": leftBehind("2025-06-01"),
  };
  const WISHES = [null, "OPEN", "WAITLISTED", "SCHEDULED", "DONE", "CANCELLED"] as const;

  const PAST_LIMIT = "more than 12 months ago (RETRY_MONTHS), no open request";
  const UNCLEAR = "an unclear result that « Résultats à saisir » does not show, no open request";
  const CANDIDATE_EXPIRED = "an expiry is not followed for a candidate, no open request";
  /** Accepted: somebody without open request who has nothing but these lines. */
  const ACCEPTED: Record<"ACTIVE" | "CANDIDATE", Record<string, string>> = {
    ACTIVE: {
      "failed, old": PAST_LIMIT,
      "absent, old": PAST_LIMIT,
      "date cancelled, old": PAST_LIMIT,
      "old version, old": PAST_LIMIT,
      "to confirm, old": UNCLEAR,
      "to confirm, today": UNCLEAR, // Shown from tomorrow.
      "to confirm, no date": UNCLEAR,
      "to confirm, cancelled date": UNCLEAR,
    },
    CANDIDATE: {},
  };
  ACCEPTED.CANDIDATE = {
    ...ACCEPTED.ACTIVE,
    "passed, expired": CANDIDATE_EXPIRED,
    "passed, expired since": CANDIDATE_EXPIRED,
    // Trained, but an expired pass with a date counts first.
    "passed, no date": CANDIDATE_EXPIRED,
  };

  const names = Object.keys(KINDS);
  const combinations = [
    [],
    ...names.map((a) => [a]),
    ...names.flatMap((a, i) => names.slice(i).map((b) => [a, b])),
  ];

  it.each(["ACTIVE", "CANDIDATE"] as const)("%s: in a list, or an accepted exception", (status) => {
    const lost: string[] = [];
    const used = new Set<string>();
    for (const combination of combinations) {
      const records = combination.flatMap((name) => KINDS[name] ?? []);
      const live = records.filter((r) => r.cancelledAt === null);
      const trained = isValidState(trainingState(live, day, config.alertDays).status);
      const isRegistered = live.some(
        (r) => r.result === "REGISTERED" && r.date !== null && !r.session?.cancelledAt,
      );
      const shown = records.some((r) => awaitsConfirmation(r, day));
      for (const wishStatus of WISHES) {
        const wishes = wishStatus ? [wish({ status: wishStatus })] : [];
        const needs = trainingNeeds([person({ records, wishes }, { status })], config);
        if (trained || isRegistered || shown || needs.length > 0) continue;
        const open = wishStatus !== null && !["DONE", "CANCELLED"].includes(wishStatus);
        if (!open && combination.every((name) => name in ACCEPTED[status])) {
          for (const name of combination) used.add(name);
        } else {
          lost.push(`${combination.join(" + ") || "no line"}, request ${wishStatus ?? "none"}`);
        }
      }
    }
    expect(lost).toEqual([]);
    // No exception kept without need.
    expect([...used].sort()).toEqual(Object.keys(ACCEPTED[status]).sort());
  });
});

describe("a module of a trainee, and her PSE", () => {
  it.each<[string, Partial<NeedTraining>, string[]]>([
    ["never had", { core: true }, ["CORE_MODULE"]],
    ["asked too: one line", { core: true, wishes: [wish()] }, [WISH, "CORE_MODULE"]],
    ["valid", { core: true, records: [passed("2026-01-10")] }, []],
    [
      "expired",
      { core: true, records: [passed("2024-01-10", "2025-12-31")] },
      ["EXPIRED 2025-12-31", "CORE_MODULE"],
    ],
    ["registered", { core: true, records: [registered("2026-12-01")] }, []],
    ["past, waits for its result", { core: true, records: [registered("2025-01-01")] }, []],
    [
      "past, then an absence later",
      { core: true, records: [registered("2025-01-01"), failed("2025-03-01")] },
      ["CORE_MODULE"],
    ],
    [
      "registered without a date",
      { core: true, records: [registered(null)] },
      ["NO_DATE", "CORE_MODULE"],
    ],
    ["failed long ago", { core: true, records: [failed("2024-01-10")] }, ["CORE_MODULE"]],
    [
      "to confirm on a date that stands",
      { core: true, records: [toConfirmOver("2026-11-01", "2026-11-02")] },
      [],
    ],
    [
      "to confirm on a cancelled date",
      { core: true, records: [toConfirmOnCancelledDate("2026-10-20")] },
      ["CORE_MODULE"],
    ],
    ["not in the list any more", { core: true, referenceActive: false }, []],
    ["the PSE, tracks in order", { pseReady: true }, ["PSE_READY"]],
    ["asked for too: one line", { pseReady: true, wishes: [wish()] }, [WISH, "PSE_READY"]],
    ["registered for the PSE", { pseReady: true, records: [registered("2026-12-01")] }, []],
  ])("%s", (_, training, expected) => {
    expect(reasons(person(training))).toEqual(expected);
  });

  it("nothing for somebody suspended", () => {
    expect(reasons(person({ core: true }, { status: "SUSPENDED" }))).toEqual([]);
  });

  it("she comes back once an old date is cancelled", () => {
    const own = { ...registered("2025-01-01"), id: "l1", sessionId: "s1" };
    const training = {
      referenceId: "tcas",
      referenceActive: true,
      records: [own],
      wishes: [],
    };
    const on = {
      id: "l1",
      date: { sessionId: "s1", startDate: d("2025-01-01"), endDate: null, cancelledAt: null },
    };
    const someone = { id: "p1", status: "ACTIVE" as const };
    expect(returnsAfter(someone, training, on, config).comesBack).toBe(false);
    expect(returnsAfter(someone, { ...training, core: true }, on, config)).toEqual({
      comesBack: true,
      comesBackAfterMiss: true,
    });
  });
});

describe("the common core of who holds the PSE", () => {
  const asked = { companionOf: ["PSE"] };
  it.each<[string, Partial<NeedTraining>, string[]]>([
    ["nothing done", asked, ["COMPANION"]],
    ["valid", { ...asked, records: [passed("2026-01-10")] }, []],
    ["on a date", { ...asked, records: [registered("2026-12-01")] }, []],
    [
      "expired",
      { ...asked, records: [passed("2025-01-10", "2025-12-31")] },
      ["EXPIRED 2025-12-31", "COMPANION"],
    ],
    ["asked for too: one line", { ...asked, wishes: [wish()] }, [WISH, "COMPANION"]],
    ["not in the list any more", { ...asked, referenceActive: false }, []],
  ])("%s", (_, training, expected) => {
    expect(reasons(person(training))).toEqual(expected);
  });
});

describe("an FCPSE made up for by an FCFPSE", () => {
  const cover = (active: boolean, ...records: NeedRecord[]) => ({
    covers: [{ code: "FCFPSE", active, records }],
  });
  const renewed = passed("2026-05-01", "2027-12-31");
  const ending = passed("2026-03-01", "2026-12-31");
  it.each<[string, Partial<NeedTraining>, string[]]>([
    ["alone, it ends soon", { records: [ending] }, ["EXPIRING 2026-12-31"]],
    ["the FCFPSE is valid", { records: [ending], ...cover(true, renewed) }, []],
    [
      "both end the same day: each is to renew",
      { records: [ending], ...cover(true, passed("2025-05-01", "2026-12-31")) },
      ["EXPIRING 2026-12-31"],
    ],
    [
      "the FCFPSE ended last: told on its own line only",
      {
        records: [passed("2024-01-01", "2024-12-31")],
        ...cover(true, passed("2024-05-01", "2025-12-31")),
      },
      [],
    ],
    [
      "the FCFPSE ended last, and is not in the list any more",
      {
        records: [passed("2024-01-01", "2024-12-31")],
        ...cover(false, passed("2024-05-01", "2025-12-31")),
      },
      ["EXPIRED 2025-12-31"],
    ],
    [
      "on a date for the FCFPSE",
      { records: [ending], ...cover(true, registered("2026-12-01")) },
      [],
    ],
    [
      "that date is cancelled",
      { records: [ending], ...cover(true, dateCancelled("2026-12-01")) },
      ["EXPIRING 2026-12-31"],
    ],
    ["failed, then the FCFPSE", { records: [failed("2026-04-01")], ...cover(true, renewed) }, []],
    [
      "failed after the FCFPSE",
      { records: [failed("2026-06-01")], ...cover(true, renewed) },
      ["FAILED 2026-06-01"],
    ],
    [
      "the FCFPSE failed",
      { records: [ending], ...cover(true, failed("2026-05-01")) },
      ["EXPIRING 2026-12-31"],
    ],
  ])("%s", (_, training, expected) => {
    expect(reasons(person(training))).toEqual(expected);
  });

  it("without a PSE, there is nothing to renew; a request and a failure stay", () => {
    const told = (training: Partial<NeedTraining>) =>
      reasons(person({ withoutBase: true, ...training }));
    expect(told({ records: [ending] })).toEqual([]);
    expect(told({ records: [passed("2024-01-01", "2024-12-31")] })).toEqual([]);
    expect(told({ records: [failed("2026-06-01")] })).toEqual(["FAILED 2026-06-01"]);
    const [need] = trainingNeeds(
      [person({ withoutBase: true, records: [renewed], wishes: [wish()] })],
      config,
    );
    expect(need?.reasons).toEqual([
      { kind: "WISH", at: d("2026-05-01"), priority: 0, comment: null },
    ]);
  });

  it("a request stays, and says that she has it already", () => {
    const [need] = trainingNeeds([person({ wishes: [wish()], ...cover(true, renewed) })], config);
    expect(need?.reasons).toMatchObject([{ kind: "WISH", stillValid: true }]);
  });
});

describe("a yearly course that is due (FCCI for the F_CI)", () => {
  const needs = (extra: Partial<NeedTraining>, status: PersonStatus = "ACTIVE") =>
    trainingNeeds(
      [
        {
          id: "p1",
          status,
          trainings: [
            { referenceId: "fcci", referenceActive: true, records: [], wishes: [], ...extra },
          ],
        },
      ],
      config,
    ).map((n) => n.reasons);
  const YEARLY = { kind: "YEARLY", of: "F_CI" };
  const old = passed("2025-03-01", "2025-12-31");

  it("one reason, instead of the old expiry", () => {
    expect(needs({ dueFor: "F_CI" })).toEqual([[YEARLY]]);
    expect(needs({ dueFor: "F_CI", records: [old] })).toEqual([[YEARLY]]);
    expect(needs({ dueFor: "F_CI", wishes: [wish()] })).toMatchObject([[{ kind: "WISH" }, YEARLY]]);
  });

  it("nothing when the F_CI of this year makes up for the old FCCI", () => {
    expect(needs({ notDue: true, records: [old] })).toEqual([]);
  });

  it("not for a candidate, nor once a date is taken, nor on an inactive item", () => {
    expect(needs({ dueFor: "F_CI" }, "CANDIDATE")).toEqual([]);
    expect(needs({ dueFor: "F_CI", records: [registered("2026-12-01")] })).toEqual([]);
    expect(needs({ dueFor: "F_CI", referenceActive: false })).toEqual([]);
  });
});
