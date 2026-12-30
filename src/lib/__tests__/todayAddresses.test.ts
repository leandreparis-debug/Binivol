import { describe, expect, it } from "vitest";
import {
  addTodoHref,
  correctionsHref,
  correctionsQuery,
  listHref,
  listView,
  projectHref,
  todoHref,
  type CorrectionFilters,
} from "../todayAddresses";

const none: CorrectionFilters = {
  scope: "mine",
  priority: null,
  code: null,
  ownCandidates: false,
  personRef: null,
};

describe("addresses of Aujourd'hui", () => {
  it("opens a task, the addition for a person, a project", () => {
    expect(todoHref("t1")).toBe("/?tache=t1");
    expect(addTodoHref("P-00001")).toBe("/?personne=P-00001");
    expect(projectHref("p1")).toBe("/projets/p1");
    expect(projectHref("p1", { membre: "u1" })).toBe("/projets/p1?membre=u1");
  });

  it.each([
    [none, "/?voir=corriger"],
    [{ ...none, scope: "all" }, "/?voir=corriger&pour=tous"],
    [{ ...none, priority: "HIGH" }, "/?voir=corriger&priorite=HIGH"],
    // Left out, the scope of a rule or of a person would be « Toutes ».
    [{ ...none, code: "B3_DUE" }, "/?voir=corriger&pour=moi&regle=B3_DUE"],
    [{ ...none, personRef: "P-00001" }, "/?voir=corriger&pour=moi&fiche=P-00001"],
    [
      { scope: "all", priority: "LOW", code: "B3_DUE", ownCandidates: true, personRef: "P-00001" },
      "/?voir=corriger&pour=tous&priorite=LOW&regle=B3_DUE&responsable=moi&fiche=P-00001",
    ],
  ] as [CorrectionFilters, string][])("the corrections %j are at %s", (filters, url) => {
    expect(correctionsHref(filters)).toBe(url);
  });

  it("reads the filters back, the person from « fiche »: « personne » opens « Ajouter »", () => {
    expect(
      correctionsQuery({ voir: "corriger", regle: ["B3_DUE", "x"], fiche: "P-00001", pour: "" }),
    ).toEqual({ regle: "B3_DUE", personne: "P-00001" });
    expect(correctionsQuery({ personne: "P-00001" })).toEqual({});
  });
});

describe("the cards of Ma liste", () => {
  it.each([
    ["retard", "overdue"],
    ["aujourdhui", "today"],
    ["semaine", "week"],
    ["corriger", "corrections"],
    [["semaine", "retard"], "week"],
    ["autre", null],
    ["", null],
    ["toString", null],
    [undefined, null],
  ])("« voir=%s » shows %s", (voir, view) => {
    expect(listView({ voir })).toBe(view);
  });

  it("each view has its address, and reads it back", () => {
    expect(listHref(null)).toBe("/");
    expect(listHref("overdue")).toBe("/?voir=retard");
    expect(listHref("today")).toBe("/?voir=aujourdhui");
    expect(listHref("week")).toBe("/?voir=semaine");
    expect(listHref("corrections")).toBe("/?voir=corriger");
    expect(listHref("week", { all: true })).toBe("/?voir=semaine&tout=1");
    expect(listHref(null, { all: true })).toBe("/?tout=1");
  });
});
