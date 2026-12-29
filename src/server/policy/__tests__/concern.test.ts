import { describe, expect, it } from "vitest";
import type { Perimeter, Profile } from "@/generated/prisma/enums";
import {
  concernedBy,
  concernsActor,
  holdersOrEveryone,
  reminderReceivers,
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
