import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Dates from "@/lib/dates";
import { revealEmergencyContactsAction } from "../actions";
import Page from "../page";

/* The whole page, with its services replaced: which block is in which tab, and where old addresses lead. */

const m = vi.hoisted(() => {
  const lookup: object = {};
  const person: Record<string, unknown> = {};
  const header: Record<string, unknown> = {};
  return {
    lookup,
    person,
    header,
    integrationTab: vi.fn(),
    timelineOf: vi.fn(),
    personTrainings: vi.fn(),
    personJournal: vi.fn(),
    personProposals: vi.fn(),
    personFollowUp: vi.fn(),
    personActivity: vi.fn(),
    personGlance: vi.fn(),
    personTodos: vi.fn(),
    traineePage: vi.fn(),
    canFollowToPse: vi.fn(),
    listPersonDocuments: vi.fn(),
    gaiaBlock: vi.fn(),
    sensitiveErasure: vi.fn(),
    DossierBlock: vi.fn(),
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  unstable_rethrow: vi.fn(),
  notFound: () => {
    throw new Error("404");
  },
  forbidden: () => {
    throw new Error("403");
  },
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock("@/lib/dates", async (original) => ({
  ...(await original<typeof Dates>()),
  toParisDay: () => new Date("2026-12-29T00:00:00.000Z"),
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: () => Promise.resolve({ userId: "u1", name: "Sofia", profiles: [] }),
}));
vi.mock("@/server/actions/defineAction", () => ({ defineAction: () => vi.fn() }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/personProfile", () => ({
  lookupPerson: () => Promise.resolve(m.lookup),
  personHeader: () => Promise.resolve({ ...m.header, person: m.person }),
  personReducedHeader: () => Promise.resolve({ person: m.person, alertDays: 60 }),
  personOverview: () =>
    Promise.resolve({
      skills: [{ id: "s1", label: "Cuisine", level: null }],
      languages: [{ id: "l1", label: "Anglais", level: null }],
      licenses: [{ id: "b1", category: "B" }],
      annexes: [{ id: "a1", code: "CACES", label: null, validUntil: null, deadline: "none" }],
      declaredDiplomas: ["BAFA"],
      wishedActivities: ["Maraude"],
    }),
  personTrainings: m.personTrainings,
  personAppointments: () => {
    const line = {
      ref: "N-1",
      code: "CI",
      label: "Chef d'intervention",
      startDate: null,
      endDate: null,
      authorizedBy: null,
      decisionRef: null,
      cancelledAt: null,
      cancelReason: null,
    };
    return Promise.resolve({
      active: [{ ...line, id: "ap1" }],
      past: [{ ...line, id: "ap2", label: "Fonction passée", endDate: new Date("2025-01-10") }],
      cancelled: [
        { ...line, id: "ap3", cancelledAt: new Date("2025-02-10"), cancelReason: "Erreur" },
      ],
    });
  },
  personFollowUp: m.personFollowUp,
  openFollowUp: () => Promise.resolve(null),
}));
vi.mock("@/server/services/trainings", () => ({
  referenceOptions: () => Promise.resolve([{ id: "r1", code: "PSC", label: "Premiers secours" }]),
  appointableFunctions: () =>
    Promise.resolve([{ id: "f1", code: "CI", label: "Chef d'intervention" }]),
}));
vi.mock("@/server/services/declaredDiplomas", () => ({
  diplomaProposals: () => Promise.resolve([]),
}));
vi.mock("@/server/services/personGlance", () => ({ personGlance: m.personGlance }));
vi.mock("@/server/services/trainees", () => ({
  traineePage: m.traineePage,
  PSE_CODES: ["PSE", "PSE1", "PSE2"],
}));
vi.mock("@/server/services/parcours", () => ({ canFollowToPse: m.canFollowToPse }));
vi.mock("@/server/services/missionActivity", () => ({
  personActivity: m.personActivity,
  countingSince: () => Promise.resolve(null),
}));
vi.mock("@/server/services/trainingDates", () => ({
  trainingDates: () => Promise.resolve({ upcoming: [] }),
}));
vi.mock("@/server/services/todos", () => ({ personTodos: m.personTodos }));
vi.mock("@/server/services/dateProposals", () => ({ personProposals: m.personProposals }));
vi.mock("@/server/services/journal", () => ({ personJournal: m.personJournal }));
vi.mock("@/server/services/candidacies", () => ({ integrationTab: m.integrationTab }));
vi.mock("@/server/services/dossiers", () => ({ dossierBlock: () => Promise.resolve({}) }));
vi.mock("@/server/services/gaia", () => ({ gaiaBlock: m.gaiaBlock }));
vi.mock("@/server/services/erasureView", () => ({
  arrivalErasure: () => Promise.resolve({ erased: { address: null, birth: null, contacts: null } }),
  sensitiveErasure: m.sensitiveErasure,
}));
vi.mock("@/server/sensitive", () => ({ listPersonDocuments: m.listPersonDocuments }));
vi.mock("@/server/services/yearlyChecks", () => ({
  yearlyChecks: () =>
    Promise.resolve({
      year: 2026,
      minors: true,
      B3: { on: new Date("2026-03-02T00:00:00.000Z"), by: "Camille Essai" },
      DRIVING: null,
    }),
}));
vi.mock("@/server/timeline", () => ({ timelineOf: m.timelineOf }));
// Unchanged blocks, tested on their own.
vi.mock("../IntegrationPanel", () => ({ IntegrationPanel: () => <p>Bloc candidature</p> }));
vi.mock("../GaiaBlock", () => ({ GaiaBlock: () => <p>Bloc Gaia</p> }));
vi.mock("../DossierBlock", () => ({ DossierBlock: m.DossierBlock }));

/** Runs the async server components, which the test renderer does not know. */
async function resolved(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all((node as ReactNode[]).map(resolved));
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") {
    const run = node.type as unknown as (props: object) => Promise<ReactNode>;
    return resolved(await run(node.props));
  }
  const { children } = node.props;
  if (children === undefined || typeof children === "function") return node;
  const inner = await resolved(children);
  return Array.isArray(inner)
    ? cloneElement(node as ReactElement, {}, ...(inner as ReactNode[]))
    : cloneElement(node as ReactElement, {}, inner);
}

const open = (query: Record<string, string | string[]> = {}) =>
  Page({
    params: Promise.resolve({ ref: "P-00001" }),
    searchParams: Promise.resolve(query),
  });
const show = async (query: Record<string, string> = {}) => {
  render(<>{await resolved(await open(query))}</>);
};
const block = (id: string) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id}`);
  return element;
};
const currentTab = () =>
  within(screen.getByRole("navigation", { name: "Sections de la fiche" })).getByRole("link", {
    current: "page",
  }).textContent;

const permissions = {
  update: true,
  changeStatus: true,
  returnFormer: true,
  correctNivol: true,
  gdprExport: true,
  readSensitive: true,
  readTrainings: true,
  readAppointments: true,
  readFollowUp: true,
  readDocuments: true,
  uploadDocuments: true,
  readCandidacy: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  m.lookup = {
    status: "ok",
    personId: "p1",
    access: "full",
    facts: { status: "ACTIVE", archived: false, perimeters: new Set() },
  };
  m.header = {
    legacyImport: false,
    pauseUntil: null,
    age: 17,
    minor: true,
    alertDays: 60,
    permissions,
  };
  m.person = {
    id: "p1",
    ref: "P-00001",
    civility: "MME",
    firstName: "Anne",
    lastName: "Exemple",
    birthName: null,
    usageName: null,
    nivol: "00001234567A",
    status: "ACTIVE",
    email: "anne@exemple.test",
    phone: "0639980011",
    crfEmail: "crf@exemple.test",
    entryDate: new Date("2022-09-05T00:00:00.000Z"),
    leftAt: null,
    leftReason: null,
    leftComment: null,
    isMember: true,
    aptitude: null,
    aptitudeDate: null,
    otherAasc: false,
    regularMinorSupervisor: true,
    isTrainer: true,
    profession: "Comptable",
    sector: null,
    company: null,
    notes: "Note fictive",
    greetingOptOut: false,
    archivedAt: null,
  };
  m.integrationTab.mockResolvedValue({ followUpDays: 90 });
  m.timelineOf.mockResolvedValue([]);
  m.personJournal.mockResolvedValue({ entries: [], total: 0 });
  m.personProposals.mockResolvedValue([]);
  m.personTodos.mockResolvedValue([]);
  m.traineePage.mockResolvedValue(null);
  m.canFollowToPse.mockResolvedValue(false);
  m.listPersonDocuments.mockResolvedValue([]);
  m.gaiaBlock.mockResolvedValue({ erasure: null });
  m.sensitiveErasure.mockResolvedValue(null);
  m.DossierBlock.mockReturnValue(<p>Bloc dossier en ligne</p>);
  m.personFollowUp.mockResolvedValue({
    followUps: [
      {
        id: "fu1",
        kind: "ANNUAL",
        scheduledAt: new Date("2026-12-01T00:00:00.000Z"),
        doneAt: null,
        conductedBy: null,
        summary: null,
        nextDate: null,
        cancelledAt: null,
        cancelReason: null,
      },
    ],
    mentorships: [],
  });
  const line = {
    label: "Formation",
    result: "PASSED",
    date: null,
    lastDay: null,
    pending: false,
    comesBackAfterMiss: false,
    expiresAt: null,
    deadline: null,
    place: null,
    cancelled: false,
  };
  const psc = { ...line, id: "t1", ref: "F-1", referenceId: "r1", code: "PSC", pending: true };
  const trainings = {
    groups: [{ category: "SECOURS", lines: [psc] }],
    qualifications: [
      {
        referenceId: "r2",
        code: "OPR",
        label: "Opérateur",
        obtainedAt: new Date("2024-03-10T00:00:00.000Z"),
        expiresAt: new Date("2027-01-31T00:00:00.000Z"),
        deadline: "soon",
      },
      {
        referenceId: "r4",
        code: "PSE",
        label: "Équipe",
        obtainedAt: null,
        expiresAt: null,
        deadline: "none",
      },
      {
        referenceId: "r5",
        code: "CRB",
        label: "Module",
        obtainedAt: new Date("2024-05-10T00:00:00.000Z"),
        expiresAt: null,
        deadline: "ok",
      },
      { referenceId: "r3", code: "ECG", label: "ECG", expiresAt: null, deadline: "expired" },
    ],
    counts: { ok: 0, soon: 1, expired: 1, none: 0 },
    wishes: [{ id: "w1", code: "PSE", label: "Secours en équipe", status: "OPEN", comment: null }],
  };
  m.personTrainings.mockResolvedValue(trainings);
  m.personGlance.mockResolvedValue({
    items: [
      { kind: "VALIDATE", line: psc },
      {
        kind: "ALERT",
        code: "NIVOL_INVALID",
        label: "NIVOL manquant ou invalide",
        message: "Aucun NIVOL.",
        href: "/benevoles/P-00001?onglet=apercu",
      },
      {
        kind: "ALERT",
        code: "PREREQUISITE_MISSING",
        label: "Prérequis manquant",
        message: "OPR valide sans PSC à jour.",
        href: "/benevoles/P-00001?onglet=formations",
      },
    ],
    canDo: ["OPR", "Chef d'intervention"],
    companions: [],
    core: [
      { code: "CRB", state: "HELD", date: null },
      { code: "GQS", state: "EXPIRED", date: new Date("2026-01-31T00:00:00.000Z") },
      { code: "PSC", state: "AWAITED", date: new Date("2026-12-12T00:00:00.000Z") },
      { code: "TCAU", state: "PLANNED", date: new Date("2027-01-12T00:00:00.000Z") },
      { code: "TCAS", state: "MISSING", date: null },
    ],
    followUp: { id: "fu1", kind: "ANNUAL", date: new Date("2026-12-01T00:00:00.000Z") },
    trainings,
  });
  const none = { POSTE: 0, RESEAU: 0, URGENCE: 0, AUTRE: 0 };
  m.personActivity.mockResolvedValue({
    range: { from: new Date("2026-01-01"), to: new Date("2026-12-30") },
    year: { missions: 0, minutes: 0, byType: none, minutesByType: none },
    months: [],
    last: null,
    missions: [],
    more: false,
  });
});

describe("old addresses", () => {
  const TABLE = [
    ["integration", "?onglet=dossier&voir=arrivee#arrivee"],
    ["fonctions", "?onglet=formations#fonctions"],
    ["suivi", "?onglet=activite#suivi"],
    ["documents", "?onglet=dossier#documents"],
    ["historique", "?onglet=dossier&voir=historique#historique"],
  ] as const;

  describe.each(["ACTIVE", "CANDIDATE"])("%s", (status) => {
    beforeEach(() => {
      m.person.status = status;
    });
    it.each(TABLE)("%s leads to %s", async (key, place) => {
      await expect(open({ onglet: key })).rejects.toThrow(`redirect /benevoles/P-00001${place}`);
    });
    it.each([
      ["apercu", "Aperçu"],
      ["formations", "Formations"],
      ["activite", "Activité"],
      ["dossier", "Dossier"],
    ])("%s opens its tab", async (key, tab) => {
      await show({ onglet: key });
      expect(currentTab()).toBe(tab);
    });
  });

  it("a tab given twice: the first one counts, as in every former address", async () => {
    await expect(open({ onglet: ["suivi", "x"] })).rejects.toThrow(
      "redirect /benevoles/P-00001?onglet=activite#suivi",
    );
  });

  it("an unknown person or a refused one is told before any redirect", async () => {
    m.lookup = { status: "notFound" };
    await expect(open({ onglet: "suivi" })).rejects.toThrow("404");
    m.lookup = { status: "forbidden", reason: "" };
    await expect(open({ onglet: "suivi" })).rejects.toThrow("403");
  });

  it("an unknown key opens the first tab, or the application of a candidate", async () => {
    await show({ onglet: "inconnu" });
    expect(currentTab()).toBe("Aperçu");
  });

  it("the page of a candidate opens on her application, first and open", async () => {
    m.person.status = "CANDIDATE";
    m.person.entryDate = null;
    await show();
    expect(currentTab()).toBe("Dossier");
    expect(screen.getByText("Bloc candidature")).toBeInTheDocument();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles.slice(0, 2)).toEqual(["Note de la fiche", "Arrivée"]);
    expect(screen.getByText("Candidature en cours")).toBeInTheDocument();
    expect(screen.queryByText("Date d'entrée non renseignée")).toBeNull();
  });
});

describe("header, on every tab", () => {
  it.each(["apercu", "formations", "activite", "dossier"])("%s", async (onglet) => {
    await show({ onglet });
    // Once: neither the journal nor « Modifier la fiche » shows the note again.
    expect(screen.getAllByText("Note fictive")).toHaveLength(1);
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("heading", { level: 1, name: "Anne Exemple" })).toBeInTheDocument();
    for (const text of [
      "Bénévole depuis septembre 2022",
      "Actif",
      "17 ans",
      "Mineur",
      "Formateur",
    ]) {
      expect(header.getByText(text)).toBeInTheDocument();
    }
    expect(header.getAllByText(/P-00001/).length).toBeGreaterThan(0);
    expect(header.getAllByText(/00001234567A/).length).toBeGreaterThan(0);
    expect(header.getByText(/4 ans et 3 mois d'ancienneté/)).toBeInTheDocument();
    expect(header.getByRole("link", { name: "Appeler Anne Exemple" })).toHaveAttribute(
      "href",
      expect.stringContaining("tel:"),
    );
    expect(header.getByRole("button", { name: "Toutes les actions" })).toBeInTheDocument();
  });

  it("the number and the address only behind their buttons; the NIVOL and the number of the page stay", async () => {
    Object.assign(m.person, { phone: "0639980011", email: "anne@exemple.test" });
    await show();
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("button", { name: "Téléphone, Anne Exemple" })).toBeInTheDocument();
    expect(header.getByRole("button", { name: "E-mail, Anne Exemple" })).toBeInTheDocument();
    expect(header.queryByText("06 39 98 00 11")).toBeNull();
    expect(header.queryByText("anne@exemple.test")).toBeNull();
    expect(header.queryByText(/^Pas (de téléphone|d'e-mail)/)).toBeNull();
    expect(header.getAllByRole("term").map((t) => t.textContent)).toEqual([
      "NIVOL",
      "Numéro de fiche",
    ]);
  });

  it.each([
    [null, "anne@exemple.test", "Pas de téléphone sur la fiche."],
    ["0639980011", null, "Pas d'e-mail sur la fiche."],
    [null, null, "Pas de téléphone ni d'e-mail sur la fiche."],
  ])("phone %s, e-mail %s: says what is missing", async (phone, email, text) => {
    Object.assign(m.person, { phone, email });
    await show();
    expect(within(screen.getByRole("banner")).getByText(text)).toBeInTheDocument();
  });

  it("without an entry date", async () => {
    m.person.entryDate = null;
    await show();
    expect(screen.getByText("Date d'entrée non renseignée")).toBeInTheDocument();
  });

  it("somebody who left, archived: departure, reason and banner", async () => {
    Object.assign(m.person, {
      status: "LEFT",
      leftAt: new Date("2025-03-10T00:00:00.000Z"),
      leftReason: "MOVED",
      archivedAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    await show();
    expect(screen.getByText("Bénévole jusqu'en mars 2025")).toBeInTheDocument();
    expect(screen.queryByText(/Bénévole depuis/)).toBeNull();
    expect(screen.getByText(/Départ le 10\/03\/2025 \(Déménagement\)/)).toBeInTheDocument();
    expect(screen.getByTestId("archived-banner")).toBeInTheDocument();
  });
});

describe("the erasure of the address and birth", () => {
  const day = new Date("2027-01-02T10:00:00.000Z");

  it("an adult whose birth is erased: no age, no « Mineur », no empty label", async () => {
    Object.assign(m.header, { age: null, minor: false });
    await show();
    const header = within(screen.getByRole("banner"));
    expect(header.queryByText(/\bans\b(?! et)|Mineur|naissance/)).toBeNull();
  });

  it("the card says it, only for who may read the sensitive data", async () => {
    m.sensitiveErasure.mockResolvedValue({
      before: null,
      erased: { address: day, birth: day, contacts: day },
      birthWaits: false,
      waiting: null,
    });
    await show({ onglet: "dossier" });
    expect(
      screen.getByText("Adresse, naissance et personnes à prévenir effacées le 2 janvier 2027."),
    ).toBeVisible();
    cleanup();
    m.sensitiveErasure.mockClear();
    m.header.permissions = { ...permissions, readSensitive: false };
    await show({ onglet: "dossier" });
    expect(m.sensitiveErasure).not.toHaveBeenCalled();
  });

  it.each([
    [null, false],
    [{ reason: "ATTESTATION" }, false],
    [{ reason: "DOSSIER_IN_PROGRESS" }, true],
  ])("the dossier block knows whether it holds an erasure back: %o", async (erasure, holds) => {
    m.gaiaBlock.mockResolvedValue({ erasure });
    await show({ onglet: "dossier", voir: "arrivee" });
    expect(m.DossierBlock.mock.calls[0]?.[0]).toMatchObject({ holdsErasure: holds });
  });

  it.each([
    ["CANDIDATE", null, false],
    ["CANDIDATE", "00001234567A", true],
    ["ACTIVE", null, true],
  ])("« Corriger le NIVOL »: %s, NIVOL %s", async (status, nivol, offered) => {
    Object.assign(m.person, { status, nivol });
    await show();
    await userEvent.click(screen.getByRole("button", { name: "Toutes les actions" }));
    expect(screen.queryAllByRole("button", { name: "Corriger le NIVOL" })).toHaveLength(
      offered ? 1 : 0,
    );
  });
});

describe("nothing of the seven tabs is lost", () => {
  const button = (name: string | RegExp) => screen.getAllByRole("button", { name })[0];

  it("Aperçu: what to handle and linked tasks", async () => {
    await show({ onglet: "apercu" });
    const todo = within(screen.getByRole("region", { name: "À traiter" }));
    expect(todo.getByText("NIVOL manquant ou invalide")).toBeInTheDocument();
    expect(todo.getByText("Aucun NIVOL.")).toBeInTheDocument();
    expect(todo.getByRole("button", { name: "Valider PSC, Anne Exemple" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tâches liées" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ajouter une tâche" })).toHaveAttribute(
      "href",
      "/?personne=P-00001",
    );
  });

  it("Aperçu: what she can do, her modules in words, her missions and her next point", async () => {
    await show({ onglet: "apercu" });
    const card = (name: string) => within(screen.getByRole("region", { name }));
    expect(
      card("Peut faire")
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual(["OPR", "Chef d'intervention"]);
    const core = card("Tronc commun");
    expect(core.getByText("1 sur 5")).toBeInTheDocument();
    expect(core.getAllByRole("listitem").map((i) => i.textContent)).toEqual([
      "CRB acquis",
      "GQS à repasser",
      "PSC prévu le 12/12/2026, résultat attendu",
      "TCAU prévu le 12/01/2027",
      "TCAS à passer",
    ]);
    expect(card("Activité").getByText("Aucune mission pour l'instant.")).toBeInTheDocument();
    const next = card("Suivi");
    expect(next.getByText("1er décembre 2026")).toBeInTheDocument();
    expect(next.getByText("En retard")).toBeInTheDocument();
    expect(next.getByRole("button", { name: "Faire le point" })).toBeInTheDocument();
  });

  it("Aperçu: « Tronc commun PSE », with « Inscrire » under what is to do, told once", async () => {
    const glance = (await m.personGlance()) as object;
    const companion = (code: string, reasons: object[] = [{ kind: "COMPANION", of: "PSE" }]) => ({
      kind: "REGISTER",
      referenceId: `ref-${code}`,
      code,
      label: `Formation ${code}`,
      reasons,
    });
    const modules = [
      { code: "OPR", state: "MISSING", date: null },
      { code: "ECG", state: "PLANNED", date: new Date("2027-01-12T00:00:00.000Z") },
    ];
    m.personGlance.mockResolvedValue({
      ...glance,
      items: [companion("OPR")],
      companions: [{ of: "PSE", modules }],
    });
    await show({ onglet: "apercu" });
    const card = within(screen.getByRole("region", { name: "Tronc commun PSE" }));
    expect(card.getByText("0 sur 2")).toBeInTheDocument();
    expect(card.getAllByRole("listitem").map((i) => i.textContent)).toEqual([
      "OPR à passerInscrire",
      "ECG prévu le 12/01/2027",
    ]);
    expect(screen.getAllByRole("button", { name: "Inscrire en OPR" })).toHaveLength(1);
    const todo = within(screen.getByRole("region", { name: "À traiter" }));
    expect(todo.getByText("Il reste seulement le tronc commun PSE.")).toBeInTheDocument();
    // Once registered, the button is gone: the focus goes to the card.
    expect(screen.getByRole("region", { name: "Tronc commun PSE" })).toHaveAttribute(
      "data-focus-after",
    );
    expect(screen.getByRole("region", { name: "Tronc commun PSE" })).toHaveAttribute(
      "tabindex",
      "-1",
    );
    cleanup();
    // Asked for too: the card says it, with the only button.
    const wish = { kind: "WISH", at: new Date("2026-05-01"), priority: 0, comment: null };
    m.personGlance.mockResolvedValue({
      ...glance,
      items: [companion("OPR", [wish, { kind: "COMPANION", of: "PSE" }])],
      companions: [{ of: "PSE", modules }],
    });
    await show({ onglet: "apercu" });
    const asked = within(screen.getByRole("region", { name: "Tronc commun PSE" }));
    expect(asked.getAllByRole("listitem")[0]).toHaveTextContent(
      "OPR à passerDemande du 01/05/2026Inscrire",
    );
    expect(screen.getAllByRole("button", { name: "Inscrire en OPR" })).toHaveLength(1);
    expect(screen.getAllByText(/Demande du 01\/05\/2026/)).toHaveLength(1);
    cleanup();
    // « Formations » has no such card: the line is there.
    m.personGlance.mockResolvedValue({
      ...glance,
      items: [companion("OPR")],
      companions: [{ of: "PSE", modules }],
    });
    await show({ onglet: "formations" });
    expect(
      within(screen.getByRole("region", { name: "À traiter" })).getByText("Tronc commun PSE"),
    ).toBeInTheDocument();
  });

  it("no « Tronc commun PSE » without the PSE", async () => {
    await show({ onglet: "apercu" });
    expect(screen.queryByRole("region", { name: "Tronc commun PSE" })).toBeNull();
  });

  it("an empty « Activité » leads to a new mission, as « Toutes les actions » does", async () => {
    const href = "/benevoles/missions/nouvelle?personne=P-00001";
    for (const [onglet, card] of [
      ["apercu", "Activité"],
      ["activite", "Missions"],
    ] as const) {
      await show({ onglet });
      const link = within(screen.getByRole("region", { name: card })).getByRole("link", {
        name: "Ajouter une mission",
      });
      expect(link).toHaveAttribute("href", href);
      cleanup();
    }
  });

  it("Aperçu: no point is planned, and planning one only for somebody active or paused", async () => {
    const glance = (await m.personGlance()) as object;
    m.personGlance.mockResolvedValue({ ...glance, followUp: null, canDo: [] });
    await show({ onglet: "apercu" });
    const next = within(screen.getByRole("region", { name: "Suivi" }));
    expect(next.getByText("Aucun point prévu.")).toBeInTheDocument();
    expect(next.getByRole("button", { name: "Planifier un suivi" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Peut faire" })).getByText("Rien pour l'instant."),
    ).toBeInTheDocument();
    cleanup();
    m.person.status = "SUSPENDED";
    await show({ onglet: "apercu" });
    expect(screen.queryByRole("button", { name: "Planifier un suivi" })).toBeNull();
  });

  it("Formations: lines, requests, functions and other skills", async () => {
    await show({ onglet: "formations" });
    for (const name of [
      "Ajouter une formation",
      "Ajouter une demande",
      "Valider PSC, Anne Exemple",
      /^Annuler .*PSC/,
      "Nommer",
      "Terminer CI — Chef d'intervention",
      "Annuler CI — Chef d'intervention",
    ]) {
      expect(button(name)).toBeInTheDocument();
    }
    const requests = within(screen.getByRole("region", { name: "Demandes de formation" }));
    expect(requests.getByText("PSE")).toBeInTheDocument();
    const functions = within(block("fonctions"));
    expect(functions.getByText("Fonctions passées (1)")).toBeInTheDocument();
    expect(functions.getByText("Fonction passée")).toBeInTheDocument();
    expect(functions.getByText("Nominations annulées (1)")).toBeInTheDocument();
    expect(functions.getByText("Annulée le 10/02/2025 : Erreur")).toBeInTheDocument();
    const skills = within(screen.getByRole("region", { name: "Autres compétences" }));
    for (const text of ["CACES", "Cuisine", "Anglais", "B", "BAFA"]) {
      expect(skills.getByText(text)).toBeInTheDocument();
    }
  });

  it("Formations: the dates proposed by mail, when there are some", async () => {
    m.personProposals.mockResolvedValue([
      {
        id: "c1",
        at: new Date("2026-12-31T10:00:00.000Z"),
        author: "Alix Fictive",
        text: "ECG : 16/01/2027.",
      },
    ]);
    await show({ onglet: "formations" });
    const proposed = within(screen.getByRole("region", { name: "Dates proposées" }));
    expect(proposed.getByText("ECG : 16/01/2027.")).toBeInTheDocument();
    expect(proposed.getByText("Par mail, noté le 31/12/2026 par Alix Fictive")).toBeInTheDocument();
  });

  it("Formations: its order, only its alerts, and the valid ones with their deadline", async () => {
    await show({ onglet: "formations" });
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Note de la fiche",
      "À traiter",
      "Formations valides",
      "Fonctions",
      "Demandes de formation",
      "Autres compétences",
      "Toutes les formations",
    ]);
    const todo = within(screen.getByRole("region", { name: "À traiter" }));
    expect(todo.getByText("OPR valide sans PSC à jour.")).toBeInTheDocument();
    expect(todo.queryByRole("link")).toBeNull();
    expect(todo.queryByText("Aucun NIVOL.")).toBeNull();
    const valid = within(screen.getByRole("region", { name: "Formations valides" }));
    expect(valid.getByText("OPR")).toBeInTheDocument();
    expect(valid.getByText("Obtenue en mars 2024")).toBeInTheDocument();
    expect(valid.getByText("31/01/2027")).toBeInTheDocument();
    expect(valid.queryByText("ECG")).toBeNull();
    // Without the day it was obtained, nothing says it never expires.
    expect(valid.getByText("PSE").closest("li")).toHaveTextContent(
      "Date d'obtention inconnueÉchéance inconnue",
    );
    expect(valid.getByText("CRB").closest("li")).toHaveTextContent("Sans échéance");
    expect(screen.getByText("Secours (1)").closest("details")).not.toHaveAttribute("open");
  });

  it("Activité: 10 missions, 50 on the address of « Voir plus »", async () => {
    await show({ onglet: "activite" });
    expect(m.personActivity.mock.lastCall?.[3]).toEqual({ limit: 10 });
    await show({ onglet: "activite", missions: "50" });
    expect(m.personActivity.mock.lastCall?.[3]).toEqual({ limit: 50 });
  });

  it("Activité: follow-up points", async () => {
    await show({ onglet: "activite" });
    const followUp = within(block("suivi"));
    expect(followUp.getByText("En retard")).toBeInTheDocument();
    for (const name of ["Compléter le point", "Planifier un suivi"]) {
      expect(followUp.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.queryByText(/Parrain/)).toBeNull();
  });

  it("Aperçu: the boxes of the year, without any outcome", async () => {
    await show({ onglet: "apercu" });
    expect(screen.getByRole("checkbox", { name: /^B3 vu en 2026/ })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: /^Autorisation de conduite 2026/ }),
    ).not.toBeChecked();
    // Seen or not, when, by whom: nothing else about it.
    expect(document.body.textContent).not.toMatch(/mention|vierge|issue/i);
  });

  it("Dossier: contacts, commitment, note, journal, sensitive data, documents", async () => {
    await show({ onglet: "dossier" });
    const contacts = within(screen.getByRole("region", { name: "Coordonnées" }));
    for (const text of ["anne@exemple.test", "06 39 98 00 11", "crf@exemple.test"]) {
      expect(contacts.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(contacts.queryByText(/professionnel/)).toBeNull();
    const commitment = within(screen.getByRole("region", { name: "Engagement" }));
    for (const text of [
      "Adhérent",
      "Aptitude",
      "Autre AASC",
      "Encadre des mineurs",
      "Formateur",
      "Profession",
      "Comptable",
      "Maraude",
    ]) {
      expect(commitment.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getByText("Note fictive")).toBeInTheDocument();
    expect(screen.getByLabelText(/Ajouter un commentaire/)).toBeInTheDocument();
    expect(button("Afficher les données sensibles")).toBeInTheDocument();
    const documents = within(block("documents"));
    expect(documents.getByRole("button", { name: "Déposer" })).toBeInTheDocument();
  });

  it("Dossier: the order of the blocks", async () => {
    await show({ onglet: "dossier" });
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent.trim());
    expect(titles).toEqual([
      "Note de la fiche",
      "Journal",
      "Coordonnées",
      "Personne à prévenir",
      "Données sensibles",
      "Engagement",
      "Déposer un document",
      "Documents",
      "Arrivée",
      "Historique complet",
    ]);
    expect(screen.getByText("Du premier contact à l'engagement.")).toBeInTheDocument();
  });

  it("Dossier: the NIVOL to copy, and « Modifier la fiche », which gives the focus back", async () => {
    await show({ onglet: "dossier" });
    const contacts = within(screen.getByRole("region", { name: "Coordonnées" }));
    expect(contacts.getByText("00001234567A")).toBeInTheDocument();
    expect(contacts.getByRole("button", { name: "Copier NIVOL" })).toBeInTheDocument();
    const edit = contacts.getByRole("button", { name: "Modifier la fiche" });
    await userEvent.click(edit);
    const form = within(
      screen.getByRole("dialog", { name: "Modifier l'identité et les coordonnées" }),
    );
    expect(form.getByLabelText("Téléphone")).toHaveValue("06 39 98 00 11");
    expect(form.queryByLabelText(/professionnel/)).toBeNull();
    await userEvent.click(form.getByRole("button", { name: "Annuler" }));
    await waitFor(() => {
      expect(edit).toHaveFocus();
    });
  });

  it("Dossier: without a NIVOL or the right to change, no button for them", async () => {
    m.person.nivol = null;
    m.header.permissions = { ...permissions, update: false };
    await show({ onglet: "dossier" });
    const contacts = within(screen.getByRole("region", { name: "Coordonnées" }));
    expect(contacts.queryByRole("button", { name: "Copier NIVOL" })).toBeNull();
    expect(contacts.queryByRole("button", { name: "Modifier la fiche" })).toBeNull();
  });

  it("Dossier: the whole journal on its address, twenty comments otherwise", async () => {
    const entry = { id: "c1", author: "Sofia", at: new Date("2026-01-14"), body: "Fictif" };
    m.personJournal.mockResolvedValue({ entries: [entry], total: 3 });
    await show({ onglet: "dossier" });
    expect(m.personJournal.mock.lastCall?.[4]).toBeUndefined();
    expect(screen.getByRole("link", { name: "Voir plus" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001?onglet=dossier&journal=tout",
    );
    expect(screen.getByRole("link", { name: "Voir les points de suivi" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001?onglet=activite#suivi",
    );
    await show({ onglet: "dossier", journal: "tout" });
    expect(m.personJournal.mock.lastCall?.[4]).toBeGreaterThan(20);
  });

  it("Dossier: « Voir plus » keeps the open block, opening a block keeps the whole journal", async () => {
    const entry = { id: "c1", author: "Sofia", at: new Date("2026-01-14"), body: "Fictif" };
    m.personJournal.mockResolvedValue({ entries: [entry], total: 3 });
    const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
    await show({ onglet: "dossier", voir: "historique" });
    expect(href("Voir plus")).toBe(
      "/benevoles/P-00001?onglet=dossier&journal=tout&voir=historique",
    );
    cleanup();
    await show({ onglet: "dossier", journal: "tout" });
    expect(href("Voir l'arrivée")).toBe(
      "/benevoles/P-00001?onglet=dossier&voir=arrivee&journal=tout#arrivee",
    );
    expect(href("Voir l'historique")).toBe(
      "/benevoles/P-00001?onglet=dossier&voir=historique&journal=tout#historique",
    );
  });

  it("Dossier: no value of the emergency contacts, and nothing read, before the button", async () => {
    const reveal = vi.mocked(revealEmergencyContactsAction);
    reveal.mockResolvedValue({
      ok: true,
      data: [
        {
          id: "e1",
          civility: null,
          firstName: "Paul",
          lastName: "Secours",
          relationship: "frère",
          phone1: "0639980099",
          phone2: null,
          email: null,
        },
      ],
    });
    const html = renderToString(<>{await resolved(await open({ onglet: "dossier" }))}</>);
    expect(html).toContain("Personne à prévenir");
    expect(html).not.toMatch(/Secours, frère|06 39 98 00 99|639980099/);
    await show({ onglet: "dossier" });
    const block = within(screen.getByRole("region", { name: "Personne à prévenir" }));
    expect(block.getByText(/Chaque consultation est enregistrée\./)).toBeInTheDocument();
    expect(reveal).not.toHaveBeenCalled();
    await userEvent.click(block.getByRole("button", { name: "Afficher la personne à prévenir" }));
    expect(await block.findByText("Paul Secours, frère")).toBeInTheDocument();
    expect(reveal).toHaveBeenCalledExactlyOnceWith({ personId: "p1" });
    cleanup();
    m.header.permissions = { ...permissions, readSensitive: false };
    cleanup();
    await show({ onglet: "dossier" });
    expect(screen.queryByRole("region", { name: "Personne à prévenir" })).toBeNull();
    expect(screen.queryByText("Données sensibles")).toBeNull();
  });

  it("Dossier: a folded block shows its link and loads nothing", async () => {
    await show({ onglet: "dossier" });
    expect(m.integrationTab).not.toHaveBeenCalled();
    expect(m.timelineOf).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Voir l'arrivée" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001?onglet=dossier&voir=arrivee#arrivee",
    );
    expect(screen.getByRole("link", { name: "Voir l'historique" })).toHaveAttribute(
      "href",
      "/benevoles/P-00001?onglet=dossier&voir=historique#historique",
    );
  });

  it("Dossier: « Arrivée » and « Historique » open on their address", async () => {
    await show({ onglet: "dossier", voir: "arrivee" });
    const arrival = within(block("arrivee"));
    for (const text of ["Bloc candidature", "Bloc Gaia", "Bloc dossier en ligne"]) {
      expect(arrival.getByText(text)).toBeInTheDocument();
    }
    expect(m.timelineOf).not.toHaveBeenCalled();
    await show({ onglet: "dossier", voir: "historique" });
    expect(m.timelineOf).toHaveBeenCalledOnce();
  });

  it("only the active tab is loaded", async () => {
    await show({ onglet: "apercu" });
    for (const load of [
      m.personTrainings,
      m.personFollowUp,
      m.personJournal,
      m.listPersonDocuments,
    ]) {
      expect(load).not.toHaveBeenCalled();
    }
  });

  it("the reduced page keeps the trainings alone", async () => {
    m.lookup = { status: "ok", personId: "p1", access: "trainings", facts: { status: "ACTIVE" } };
    await show({ onglet: "suivi" });
    expect(currentTab()).toBe("Formations");
    expect(screen.getByText("Fiche réduite aux formations.")).toBeInTheDocument();
    expect(screen.queryByText("Autres compétences")).toBeNull();
    expect(document.getElementById("fonctions")).toBeNull();
    expect(screen.getByText("Secours (1)").closest("details")).toHaveAttribute("open");
    expect(screen.queryByRole("button", { name: "Toutes les actions" })).toBeNull();
  });
});

describe("trainees", () => {
  const seeTrack = () => screen.queryByRole("link", { name: "Voir son parcours" });
  const openMenu = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Toutes les actions" }));
    return within(screen.getByRole("dialog"));
  };

  it("in a track: « Tronc commun » leads to it, no « Suivre jusqu'au PSE »", async () => {
    m.traineePage.mockResolvedValue({ steps: { pse: { state: "MISSING" }, missing: [] } });
    await show();
    expect(
      within(screen.getByRole("region", { name: "Tronc commun" })).getByRole("link", {
        name: "Voir son parcours",
      }),
    ).toHaveAttribute("href", "/parcours/stagiaires/P-00001");
    expect((await openMenu()).queryByRole("button", { name: "Suivre jusqu'au PSE" })).toBeNull();
  });

  it("not in a track: no link, and the action when it makes sense", async () => {
    m.canFollowToPse.mockResolvedValue(true);
    await show();
    expect(seeTrack()).toBeNull();
    expect((await openMenu()).getByRole("button", { name: "Suivre jusqu'au PSE" })).toBeVisible();
  });

  it.each<Record<string, string>>([{}, { onglet: "formations" }])(
    "a PSE registration to check, once: %o",
    async (tab) => {
      m.traineePage.mockResolvedValue({
        steps: {
          pse: { state: "REGISTERED" },
          missing: [{ kind: "MODULE", referenceId: "r9", code: "TCAS", label: "Module" }],
        },
      });
      const glance = (await m.personGlance()) as { items: { line?: object }[] };
      const [first] = glance.items;
      m.personGlance.mockResolvedValue({
        ...glance,
        items: [{ ...first, line: { ...first?.line, code: "PSE" } }],
      });
      await show(tab);
      expect(screen.getAllByText("Inscription au PSE à vérifier. Il manque : TCAS.")).toHaveLength(
        1,
      );
    },
  );
});
