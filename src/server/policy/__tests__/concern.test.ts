import { describe, expect, it } from "vitest";
import type { Perimeter, Profile } from "@/generated/prisma/enums";
import {
  concernedBy,
  concernsActor,
  concernsMission,
  holdersOrEveryone,
  reminderReceivers,
  unheldFunctions,
  TOPIC_FUNCTIONS,
} from "@/server/policy/concern";
import { ALL_PROFILES } from "@/server/policy/matrix";
import type { PersonFacts } from "@/server/policy/types";

const person = (over: Partial<PersonFacts> = {}): PersonFacts => ({
  personId: "p1",
  status: "ACTIVE",
  perimeters: new Set<Perimeter>(),
  inDiamantScope: false,
  archived: false,
  ...over,
});
const account = (userId: string, ...profiles: Profile[]) => ({
  userId,
  profiles: new Set(profiles),
});
const sorted = (set: ReadonlySet<Profile>) => [...set].sort();
const EVERY = new Set(ALL_PROFILES);
const volunteer = person();
const rescuer = person({ perimeters: new Set<Perimeter>(["ACTION", "LASER"]) });
const candidate = person({ status: "CANDIDATE", inDiamantScope: true });

describe("concernedBy", () => {
  it("lists the functions of each topic", () => {
    expect(
      Object.fromEntries(
        Object.entries(TOPIC_FUNCTIONS).map(([topic, list]) => [
          topic,
          list.map((f) => `${f.profile}:${f.when}`),
        ]),
      ),
    ).toEqual({
      training: [
        "TOPAZE:all",
        "FORMAT:all",
        "ACTION:inScope",
        "LASER:inScope",
        "FORMAT_GP:inScope",
      ],
      integration: ["TOPAZE:all", "DIAMANT:inScope"],
      admin: ["TOPAZE:all"],
      reference: ["TOPAZE:all", "FORMAT:all"],
    });
  });

  it("training: FORMAT follows the volunteers, not a candidate nor an archived person", () => {
    expect(sorted(concernedBy("training", volunteer))).toEqual(["FORMAT", "TOPAZE"]);
    expect(sorted(concernedBy("training", rescuer))).toEqual([
      "ACTION",
      "FORMAT",
      "LASER",
      "TOPAZE",
    ]);
    expect(sorted(concernedBy("training", candidate))).toEqual(["TOPAZE"]);
    expect(sorted(concernedBy("training", person({ ...rescuer, archived: true })))).toEqual([
      "TOPAZE",
    ]);
  });

  it("integration: DIAMANT follows a candidate, not a former volunteer", () => {
    expect(sorted(concernedBy("integration", candidate))).toEqual(["DIAMANT", "TOPAZE"]);
    expect(sorted(concernedBy("integration", rescuer))).toEqual(["TOPAZE"]);
  });

  it("admin: TOPAZE; reference list: TOPAZE and FORMAT, without a person", () => {
    expect(sorted(concernedBy("admin", rescuer))).toEqual(["TOPAZE"]);
    expect(sorted(concernedBy("reference", null))).toEqual(["FORMAT", "TOPAZE"]);
  });

  it("person: TOPAZE and the functions of whom the person relève", () => {
    expect(sorted(concernedBy("person", rescuer))).toEqual(["ACTION", "LASER", "TOPAZE"]);
    expect(sorted(concernedBy("person", volunteer))).toEqual(["TOPAZE"]);
  });
});

describe("concernsActor", () => {
  it("one concerned function is enough; an account without function follows nothing", () => {
    expect(concernsActor(account("a", "LASER", "DIAMANT"), "integration", candidate, EVERY)).toBe(
      true,
    );
    expect(concernsActor(account("a", "LASER"), "integration", candidate, EVERY)).toBe(false);
    for (const topic of ["training", "integration", "admin"] as const) {
      expect(concernsActor(account("a"), topic, candidate, EVERY)).toBe(false);
    }
    expect(concernsActor(account("a"), "reference", null, EVERY)).toBe(false);
  });

  it("nobody holds a concerned function any more: everybody is concerned", () => {
    const staffed = new Set<Profile>(["ACTION", "FORMAT"]);
    expect(concernsActor(account("a", "ACTION"), "integration", candidate, staffed)).toBe(true);
    expect(concernsActor(account("a"), "integration", candidate, staffed)).toBe(true);
    // DIAMANT is held but does not follow this person: still everybody.
    expect(concernsActor(account("a"), "integration", rescuer, new Set(["DIAMANT"]))).toBe(true);
    // One holder is enough: the others are not concerned.
    expect(concernsActor(account("a"), "integration", candidate, new Set(["DIAMANT"]))).toBe(false);
  });
});

describe("the owner of an open candidacy", () => {
  it("is concerned by its integration, whatever her function, and by nothing else", () => {
    const laser = account("laser", "LASER");
    const by = (topic: "integration" | "admin" | "training", ownerId: string | null) =>
      concernsActor(laser, topic, candidate, EVERY, ownerId);
    expect(by("integration", "laser")).toBe(true);
    expect(by("integration", "other")).toBe(false);
    expect(by("integration", null)).toBe(false);
    expect(by("admin", "laser")).toBe(false);
    expect(by("training", "laser")).toBe(false);
  });

  const all = [account("diamant", "DIAMANT"), account("laser", "LASER"), account("bare")];
  const told = (
    ownerId: string | null,
    accounts = all,
    topic: "integration" | "admin" = "integration",
  ) =>
    reminderReceivers(accounts, ["DIAMANT"], { topic, person: candidate, ownerId }).map(
      (a) => a.userId,
    );

  it("is told in addition to the others, never twice", () => {
    expect(told("bare")).toEqual(["diamant", "bare"]);
    expect(told("diamant")).toEqual(["diamant"]);
    expect(told(null)).toEqual(["diamant"]);
    expect(told("bare", all, "admin")).toEqual(["diamant"]);
  });

  it("does not replace the fallback; an inactive one (not among the accounts) is not told", () => {
    const left = all.slice(1);
    expect(told("bare", left)).toEqual(["laser", "bare"]);
    expect(told("gone", left)).toEqual(["laser", "bare"]);
    expect(told("gone")).toEqual(["diamant"]);
  });
});

describe("reminderReceivers", () => {
  const topaze = account("topaze", "TOPAZE");
  const diamant = account("diamant", "DIAMANT");
  const both = account("both", "FORMAT", "DIAMANT");
  const laser = account("laser", "LASER");
  const bare = account("bare");
  const all = [topaze, diamant, both, laser, bare];
  const ids = (list: { userId: string }[]) => list.map((a) => a.userId);

  it("the configured functions concerned by the person, each account once", () => {
    expect(
      ids(reminderReceivers(all, ["DIAMANT"], { topic: "integration", person: candidate })),
    ).toEqual(["diamant", "both"]);
    // TOPAZE follows the person but the rule is not addressed to it.
    expect(
      ids(reminderReceivers(all, ["FORMAT", "DIAMANT"], { topic: "training", person: volunteer })),
    ).toEqual(["both"]);
  });

  it("a training goes to ACTION, LASER and FORMAT GP by its perimeters", () => {
    const item = { topic: "training", person: rescuer } as const;
    expect(
      ids(reminderReceivers(all, ["FORMAT", "LASER"], { ...item, trainingPerimeters: ["ACTION"] })),
    ).toEqual(["both"]);
    expect(
      ids(reminderReceivers(all, ["FORMAT", "LASER"], { ...item, trainingPerimeters: ["LASER"] })),
    ).toEqual(["both", "laser"]);
  });

  it("no configured recipient concerned: every holder of the configured functions", () => {
    expect(
      ids(reminderReceivers(all, ["DIAMANT"], { topic: "integration", person: volunteer })),
    ).toEqual(["diamant", "both"]);
  });

  it("no holder at all: every active account", () => {
    const left = [topaze, laser, bare];
    expect(
      ids(reminderReceivers(left, ["DIAMANT"], { topic: "integration", person: candidate })),
    ).toEqual(["topaze", "laser", "bare"]);
  });

  it("a reminder without a person goes to the holders, or to everybody", () => {
    expect(ids(reminderReceivers(all, ["TOPAZE"], { topic: null, person: null }))).toEqual([
      "topaze",
    ]);
    expect(
      ids(reminderReceivers([laser, bare], ["TOPAZE"], { topic: null, person: null })),
    ).toEqual(["laser", "bare"]);
    expect(ids(holdersOrEveryone([laser, bare], ["LASER"]))).toEqual(["laser"]);
  });
});

describe("unheldFunctions: whose alerts or reminders reach everybody", () => {
  const without = (...missing: Profile[]) =>
    new Set(ALL_PROFILES.filter((p) => !missing.includes(p)));
  const RULES: Profile[][] = [["DIAMANT"], ["FORMAT", "ACTION", "LASER"], ["TOPAZE"]];

  it("nothing while every function is held", () => {
    expect(unheldFunctions(EVERY, RULES)).toEqual([]);
  });

  it("TOPAZE alone follows the administrative alerts", () => {
    expect(unheldFunctions(without("TOPAZE"), RULES)).toEqual([
      { profile: "TOPAZE", alerts: true, reminders: true },
    ]);
  });

  it("DIAMANT: TOPAZE still follows its alerts, only its reminders reach everybody", () => {
    expect(unheldFunctions(without("DIAMANT"), RULES)).toEqual([
      { profile: "DIAMANT", alerts: false, reminders: true },
    ]);
    // No active rule for it: nothing goes astray, nothing to say.
    expect(unheldFunctions(without("DIAMANT"), [["TOPAZE"]])).toEqual([]);
  });

  it("a function whose work is followed by another one is not listed", () => {
    expect(unheldFunctions(without("ACTION"), RULES)).toEqual([]);
    expect(unheldFunctions(without("ACTION", "FORMAT"), RULES)).toEqual([]);
  });

  it("agrees with concernsActor and reminderReceivers: LASER held alone", () => {
    const staffed = new Set<Profile>(["LASER"]);
    const bare = account("u0");
    expect(
      concernsActor(bare, "training", person({ perimeters: new Set(["ACTION"]) }), staffed),
    ).toBe(true);
    expect(unheldFunctions(staffed, RULES)).toEqual([
      { profile: "TOPAZE", alerts: true, reminders: true },
      { profile: "ACTION", alerts: true, reminders: false },
      { profile: "FORMAT", alerts: true, reminders: false },
      { profile: "FORMAT_GP", alerts: true, reminders: false },
      { profile: "DIAMANT", alerts: true, reminders: true },
    ]);
  });
});

describe("concernsMission: whose presences to confirm", () => {
  const types = ["POSTE", "RESEAU", "URGENCE", "AUTRE"] as const;
  const followed = (profile: Profile, staffed: ReadonlySet<Profile> = EVERY) =>
    types.filter((type) => concernsMission(account("u", profile), { type }, staffed));

  it("by type: ACTION, LASER, and TOPAZE for all", () => {
    expect(followed("ACTION")).toEqual(["POSTE", "RESEAU"]);
    expect(followed("LASER")).toEqual(["URGENCE"]);
    expect(followed("TOPAZE")).toEqual([...types]);
    for (const other of ["FORMAT", "FORMAT_GP", "DIAMANT"] as const)
      expect(followed(other)).toEqual([]);
  });

  it("what nobody follows goes to everybody", () => {
    expect(followed("DIAMANT", new Set<Profile>(["ACTION", "DIAMANT"]))).toEqual([
      "URGENCE",
      "AUTRE",
    ]);
    expect(types.every((type) => concernsMission(account("u"), { type }, new Set()))).toBe(true);
  });

  it("whoever created it comes on top, and replaces nobody", () => {
    const mission = { type: "POSTE" as const, createdById: "me" };
    expect(concernsMission(account("me"), mission, EVERY)).toBe(true);
    expect(concernsMission(account("other"), mission, EVERY)).toBe(false);
    expect(concernsMission(account("other", "ACTION"), mission, EVERY)).toBe(true);
  });
});
