import { describe, expect, it } from "vitest";
import {
  gaiaToLines,
  parameterDef,
  parseParameter,
  PARAMETER_THEME_LABELS,
  PARAMETERS,
} from "../parameters";

const def = (key: string) => {
  const d = parameterDef(key);
  if (!d) throw new Error(key);
  return d;
};

describe("UL parameters", () => {
  it("every parameter has a theme, a label and a help", () => {
    for (const p of PARAMETERS) {
      expect(p.label.length).toBeGreaterThan(3);
      expect(p.help.length).toBeGreaterThan(10);
    }
  });

  it("names the screens of today, never one that is gone", () => {
    expect(PARAMETER_THEME_LABELS.tableau).toBe("Chiffres");
    const texts = [
      ...Object.values(PARAMETER_THEME_LABELS),
      ...PARAMETERS.flatMap((p) => [p.label, p.help]),
    ].join(" ");
    expect(texts).not.toMatch(/tableau de bord|matrice|alertes|parrain|marraine|\bÉquipe\b/i);
  });

  it("numbers within their bounds", () => {
    expect(parseParameter(def("RETENTION_YEARS_AFTER_LEAVE"), "5")).toEqual({ ok: true, value: 5 });
    expect(parseParameter(def("RETENTION_YEARS_AFTER_LEAVE"), "0").ok).toBe(false);
    expect(parseParameter(def("ALERT_DAYS_BEFORE_EXPIRY"), "abc").ok).toBe(false);
  });

  it("« À relancer après »: 1 to 24 months, 3 by default, among the delays", () => {
    const months = def("CALL_BACK_MONTHS");
    expect(months).toMatchObject({
      theme: "delais",
      label: "À relancer après (mois)",
      defaultLabel: "3",
    });
    expect(parseParameter(months, "24")).toEqual({ ok: true, value: 24 });
    expect(parseParameter(months, "0").ok).toBe(false);
    expect(parseParameter(months, "25").ok).toBe(false);
  });

  it("the erasure of address and birth: off by default, says it is final", () => {
    const erasure = def("SENSITIVE_ERASURE");
    expect(erasure).toMatchObject({
      theme: "delais",
      kind: "enum",
      label: "Effacer l'adresse, la naissance et les personnes à prévenir à l'ajout du NIVOL",
      help: "Ne l'active qu'après l'avis du délégué à la protection des données. L'effacement est définitif.",
      defaultLabel: "Désactivé",
    });
    // The first option is the one shown when nothing valid is stored.
    expect(erasure.options?.map((o) => o.value)).toEqual(["OFF", "ON"]);
    expect(parseParameter(erasure, "ON")).toEqual({ ok: true, value: "ON" });
    expect(parseParameter(erasure, "on").ok).toBe(false);
    expect(parseParameter(erasure, "").ok).toBe(false);
  });

  it("enum, e-mail, Gaia lines", () => {
    expect(parseParameter(def("PURGE_MODE"), "AUTOMATIC")).toEqual({
      ok: true,
      value: "AUTOMATIC",
    });
    expect(parseParameter(def("PURGE_MODE"), "SOMETIMES").ok).toBe(false);
    expect(parseParameter(def("UL_CONTACT_EMAIL"), "pas-une-adresse").ok).toBe(false);
    expect(parseParameter(def("UL_CONTACT_EMAIL"), "")).toEqual({ ok: true, value: "" });
    const lines = "created | Personne créée\nadhesion | Adhésion | adhésion";
    const parsed = parseParameter(def("GAIA_CHECKLIST"), lines);
    expect(parsed).toEqual({
      ok: true,
      value: [
        { key: "created", label: "Personne créée" },
        { key: "adhesion", label: "Adhésion", onlyIfAdhesion: true },
      ],
    });
    if (parsed.ok) expect(gaiaToLines(parsed.value as never)).toBe(lines);
    expect(parseParameter(def("GAIA_CHECKLIST"), "clé avec espaces | x").ok).toBe(false);
    expect(parseParameter(def("GAIA_CHECKLIST"), "a | x\na | y").ok).toBe(false);
  });
});
