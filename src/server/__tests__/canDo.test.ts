import { describe, expect, it } from "vitest";
import { canDo } from "@/server/canDo";

const skill = (code: string) => ({ code, label: `${code} fictif` });
const codes = (trainings: string[], functions: string[] = []) =>
  canDo(trainings.map(skill), functions.map(skill)).map((s) => s.code);

describe("canDo", () => {
  it("keeps the PSE, the OPR, the right to teach and every function", () => {
    expect(codes(["OPR", "PSE", "FPSE", "FPSC", "I_GQS", "I_IPS", "I_IPSEN"], ["CI", "X"])).toEqual(
      ["PSE", "OPR", "FPSE", "FPSC", "I_GQS", "I_IPS", "I_IPSEN", "CI", "X"],
    );
  });

  it("leaves out the courses and the common core", () => {
    const courses = ["FCPSE", "F_CI", "FCCI", "F_CH", "TCEO", "CRB", "GQS", "TCAU", "TCAS", "PSC"];
    expect(codes(courses)).toEqual([]);
  });

  it("the ECG reads « PSE en réseau », with a PSE only", () => {
    expect(canDo([skill("ECG"), skill("PSE")], []).map((s) => s.label)).toEqual([
      "PSE fictif",
      "PSE en réseau",
    ]);
    expect(codes(["ECG", "OPR"])).toEqual(["OPR"]);
  });
});
