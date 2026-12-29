import { describe, expect, it } from "vitest";
import {
  appointmentWarnings,
  trainingWarnings,
  warningsKey,
  type TrainingCandidate,
} from "../warnings";

const today = new Date("2026-11-06T00:00:00.000Z");
const pse2 = {
  code: "PSE2",
  label: "Premiers secours en équipe 2",
  prerequisites: [{ code: "PSE1", label: "PSE1" }],
};
const person = (over: Partial<TrainingCandidate>): TrainingCandidate => ({
  id: "p1",
  name: "Camille Fictive",
  status: "ACTIVE",
  validCodes: new Set(["PSE1"]),
  sameTrainingDates: [],
  registeredDates: [],
  ...over,
});

describe("training warnings (never blocking)", () => {
  it("none for a clean entry", () => {
    expect(
      trainingWarnings(
        { reference: pse2, date: new Date("2026-10-01T00:00:00Z"), result: "PASSED", today },
        [person({})],
      ),
    ).toEqual([]);
  });

  it("each warning, for the whole group at once", () => {
    const date = new Date("2026-12-01T00:00:00Z");
    const warnings = trainingWarnings({ reference: pse2, date, result: "PASSED", today }, [
      person({ id: "a", name: "A Fictive", validCodes: new Set() }),
      person({ id: "b", name: "B Fictif", status: "LEFT", sameTrainingDates: ["2026-12-01"] }),
    ]);
    expect(warnings.map((w) => [w.code, w.personId ?? null])).toEqual([
      ["FUTURE_DATE", null],
      ["MISSING_PREREQUISITE", "a"],
      ["NOT_PRESENT", "b"],
      ["DUPLICATE_SESSION", "b"],
    ]);
    expect(warnings[1]?.message).toContain("PSE1");
    expect(warnings[2]?.message).toContain("parti");
    expect(warningsKey(warnings)).toBe(
      "DUPLICATE_SESSION:b|FUTURE_DATE:|MISSING_PREREQUISITE:a|NOT_PRESENT:b",
    );
  });

  it("names the modules planned after the PSE, for a registration only", () => {
    const entry = { reference: pse2, date: new Date("2026-12-01T00:00:00Z"), today };
    const people = [person({ laterModules: ["TCAS", "TCAU"] })];
    expect(trainingWarnings({ ...entry, result: "REGISTERED" }, people)).toEqual([
      {
        code: "MODULE_AFTER_PSE",
        personId: "p1",
        message: "Camille Fictive : TCAS, TCAU sont prévus après le PSE.",
      },
    ]);
  });

  it("a future date is fine for a registration", () => {
    expect(
      trainingWarnings(
        { reference: pse2, date: new Date("2027-01-01T00:00:00Z"), result: "REGISTERED", today },
        [person({})],
      ),
    ).toEqual([]);
  });
});

describe("already registered", () => {
  const date = new Date("2027-01-12T00:00:00Z");
  const registered = person({
    sameTrainingDates: ["2027-01-12"],
    registeredDates: ["2027-01-12"],
    name: "Camille Fictive",
  });

  it("says when, once, for a registration on this date or on another one", () => {
    for (const day of [date, new Date("2027-02-01T00:00:00Z"), null])
      expect(
        trainingWarnings({ reference: pse2, date: day, result: "REGISTERED", today }, [registered]),
      ).toEqual([
        {
          code: "ALREADY_REGISTERED",
          personId: "p1",
          message: "Camille Fictive est déjà inscrit(e) en PSE2 le 12/01/2027.",
        },
      ]);
  });

  it("a result on the same date stays a duplicate", () => {
    expect(
      trainingWarnings({ reference: pse2, date, result: "FAILED", today }, [registered]).map(
        (w) => w.code,
      ),
    ).toEqual(["DUPLICATE_SESSION"]);
  });
});

describe("appointment warnings", () => {
  it("no authorizer, not present", () => {
    expect(
      appointmentWarnings({ name: "A", status: "ACTIVE", authorizedBy: "DLUS (fictif)" }),
    ).toEqual([]);
    expect(
      appointmentWarnings({ name: "A", status: "CANDIDATE", authorizedBy: " " }).map((w) => w.code),
    ).toEqual(["NO_AUTHORIZER", "NOT_PRESENT"]);
  });
});
