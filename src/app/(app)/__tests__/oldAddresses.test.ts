import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { appRoutes } from "@/components/layout/__tests__/appRoutes";
import { OLD_ADDRESSES } from "@/lib/oldAddresses";
import { oldTabPlace, personHref, type PersonPlace } from "@/lib/personTabs";
import { projectHref, todoHref, type Query } from "@/lib/todayAddresses";
import { isTestFile, sourceFiles } from "@/test/architecture/sourceFiles";
import OldTodoListPage from "../a-faire/page";
import OldConfidedPage from "../a-faire/confiees/page";
import OldProjectsPage from "../a-faire/projets/page";
import OldProjectPage from "../a-faire/projets/[id]/page";
import OldAlertsPage from "../alertes/page";
import OldCandidatesPage from "../candidats/page";
import OldFollowUpPage from "../candidats/suivi/page";
import MatrixPage from "../formations/(competences)/matrice/page";
import FindPage from "../formations/(competences)/trouver/page";
import WaitingPage from "../formations/(inscriptions)/attente/page";
import GroupEntryPage from "../formations/(inscriptions)/saisie/page";
import OldSessionsPage from "../formations/(inscriptions)/sessions/page";
import ParcoursPage from "../parcours/page";
import OldRemindersPage from "../rappels/page";

const calls = vi.hoisted((): string[] => []);
const access = vi.hoisted(() => ({ refused: false }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    calls.push(url);
    throw new Error("redirect");
  },
  forbidden: () => {
    throw new Error("forbidden");
  },
}));
vi.mock("@/server/auth/page", () => ({
  requirePageAccess: (action: string) => {
    calls.push(action);
    if (access.refused) throw new Error("forbidden");
    return Promise.resolve({ userId: "u1", profiles: new Set() });
  },
}));
vi.mock("@/server/auth/actor", () => ({
  requireActor: () => Promise.resolve({ userId: "u1", profiles: new Set() }),
}));
vi.mock("@/server/alerts/load", () => ({
  canSeeAlerts: () => {
    calls.push("alerts");
    return !access.refused;
  },
}));

beforeEach(() => {
  calls.length = 0;
  access.refused = false;
});

/** The query of an address, as Next.js gives it to a page. */
function queryOf(address: string): Query {
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of new URL(address, "https://x.test").searchParams) {
    const known = query[key];
    query[key] = known === undefined ? value : [known, value].flat();
  }
  return query;
}

type Open = (search: { searchParams: Promise<Query> }) => Promise<unknown>;

/** Former pages, with the access each asks for. */
const PAGES: Record<string, [access: string, open: Open]> = {
  "/a-faire": ["todo.read", OldTodoListPage],
  "/a-faire/confiees": ["todo.read", OldConfidedPage],
  "/a-faire/projets": ["todo.read", OldProjectsPage],
  "/a-faire/projets/[id]": [
    "todo.read",
    (search) => OldProjectPage({ params: Promise.resolve({ id: "p1" }), ...search }),
  ],
  "/rappels": ["notification.readOwn", OldRemindersPage],
  "/alertes": ["alerts", OldAlertsPage],
  "/candidats": ["candidacy.manage", OldCandidatesPage],
  "/candidats/suivi": ["followUp.manage", OldFollowUpPage],
  "/formations/trouver": ["training.read", FindPage],
  "/formations/matrice": ["training.read", MatrixPage],
  "/formations/sessions": ["trainingSession.manage", OldSessionsPage],
  "/formations/saisie": ["trainingSession.manage", GroupEntryPage],
  "/formations/attente": ["trainingSession.manage", WaitingPage],
};

const CANDIDATES = "/parcours/candidats";
const TABLE = "/benevoles/competences?vue=tableau";

/** What each former address opens. The page is found from the part before « ? ». */
const LINES: [old: string, now: string][] = [
  ["/a-faire", "/"],
  ["/a-faire?tache=t1", "/?tache=t1"],
  ["/a-faire?tache=t1&tache=t2", "/?tache=t1"],
  ["/a-faire?personne=P-00001", "/?personne=P-00001"],
  ["/a-faire?tache=&projet=", "/"],
  ["/a-faire?inconnu=x&tache=t1", "/?tache=t1"],
  ["/a-faire?projet=p1", "/projets/p1?membre=u1"],
  ["/a-faire?projet=p1&tache=t1", "/projets/p1?membre=u1&tache=t1"],
  // Kept as one value: it cannot add a parameter or leave the site.
  ["/a-faire?tache=a%26b%3D%2F%2Fx.org", "/?tache=a%26b%3D%2F%2Fx.org"],
  ["/a-faire?projet=..%2Fx", "/projets/..%2Fx?membre=u1"],
  ["/a-faire/confiees", "/confiees"],
  ["/a-faire/confiees?tache=t1&membre=u2", "/confiees?tache=t1"],
  ["/a-faire/projets", "/projets"],
  ["/a-faire/projets?tache=t1&x=y", "/projets?tache=t1"],
  ["/a-faire/projets/p1", "/projets/p1"],
  ["/a-faire/projets/p1?membre=u2&tache=t1&x=y", "/projets/p1?membre=u2&tache=t1"],
  ["/a-faire/projets/p1?membre=&membre=u2", "/projets/p1"],
  ["/rappels", "/"],
  // The link of the digest, then the links of the former pages.
  ["/alertes", "/"],
  ["/alertes?inconnu=x&regle=", "/"],
  ["/alertes?regle=B3_DUE", "/?voir=corriger&pour=tous&regle=B3_DUE"],
  ["/alertes?regle=B3_DUE&pour=moi", "/?voir=corriger&pour=moi&regle=B3_DUE"],
  ["/alertes?personne=P-00001", "/?voir=corriger&pour=tous&fiche=P-00001"],
  [
    "/alertes?regle=ERASURE_PENDING&personne=P-00001",
    "/?voir=corriger&pour=tous&regle=ERASURE_PENDING&fiche=P-00001",
  ],
  ["/alertes?regle=inconnue", "/?voir=corriger"],
  [
    "/alertes?pour=tous&priorite=HIGH&regle=B3_DUE&responsable=moi",
    "/?voir=corriger&pour=tous&priorite=HIGH&regle=B3_DUE&responsable=moi",
  ],
  ["/candidats", CANDIDATES],
  ["/candidats?etape=FILE", `${CANDIDATES}?etape=FILE`],
  [
    "/candidats?responsable=tous&retard=1&source=Forum+%26+salon&abandons=1&gaia=1&etape=FILE",
    `${CANDIDATES}?responsable=tous&retard=1&source=Forum+%26+salon&abandons=1&gaia=1&etape=FILE`,
  ],
  ["/candidats?autre=a&etape=FILE&etape=GAIA", `${CANDIDATES}?etape=FILE`],
  // In the order they came.
  ["/candidats?gaia=1&responsable=moi", `${CANDIDATES}?gaia=1&responsable=moi`],
  // The former name of the late filter.
  ["/candidats?relance=1", `${CANDIDATES}?retard=1`],
  ["/candidats?relance=1&retard=1", `${CANDIDATES}?retard=1`],
  ["/candidats?relance=0", CANDIDATES],
  ["/candidats/suivi", "/benevoles/suivi"],
  ["/candidats/suivi?responsable=moi", "/benevoles/suivi?responsable=moi"],
  ["/candidats/suivi?responsable=moi&responsable=all&x=1", "/benevoles/suivi?responsable=moi"],
  ["/candidats/suivi?responsable=..%2Fx", "/benevoles/suivi"],
  ["/formations/trouver", "/benevoles"],
  [
    "/formations/trouver?c1=PSE&c2=&c3=CI&sans=ECG&q=le+goff",
    "/benevoles?q=le+goff&avec=PSE,CI&sans=ECG",
  ],
  ["/formations/trouver?c1=PSE&c2=PSE", "/benevoles?avec=PSE"],
  ["/formations/trouver?c1=PSE&c1=OPR&c2=x+y&other=1&statut=LEFT", "/benevoles?avec=PSE"],
  ["/formations/matrice", TABLE],
  ["/formations/matrice?categorie=SECOURS", `${TABLE}&categorie=SECOURS`],
  ["/formations/matrice?categorie=SECOURS&categorie=AUTRE&x=1", `${TABLE}&categorie=SECOURS`],
  ["/formations/matrice?categorie=NOPE", TABLE],
  ["/formations/sessions", "/formations"],
  ["/formations/sessions?inscriptions=recentes&x=1", "/formations?inscriptions=recentes"],
  ["/formations/sessions?inscriptions=x", "/formations"],
  ["/formations/saisie", "/formations"],
  ["/formations/attente", "/formations/a-inscrire"],
];

const pageOf = (address: string) => {
  const [route = ""] = address.split("?");
  const page = PAGES[route === "/a-faire/projets/p1" ? "/a-faire/projets/[id]" : route];
  if (!page) throw new Error(`Pas de page pour ${address}`);
  return page;
};

/** The route that serves an address; a fixed segment wins over `[ref]`. */
function routeOf(address: string): string {
  const { pathname } = new URL(address, "https://x.test");
  const found = appRoutes().filter((route) =>
    new RegExp(`^${route.replace(/\[\w+\]/g, "[^/]+")}$`).test(pathname),
  );
  const route = found.find((r) => !r.includes("[")) ?? found[0];
  if (!route) throw new Error(`Aucune page à l'adresse ${address}`);
  return route;
}

/** The address opens a page, and this page does not lead elsewhere. */
function opensForGood(address: string) {
  const route = routeOf(address);
  expect(PAGES, address).not.toHaveProperty([route]);
  expect(route, address).not.toBe("/parcours");
  const query = queryOf(address);
  if (route === "/") expect(query, address).not.toHaveProperty("periode");
  if (typeof query.onglet === "string") expect(oldTabPlace(query.onglet), address).toBeNull();
}

describe("the former addresses", () => {
  it.each(LINES)("%s checks the access, then leads to %s", async (old, now) => {
    const [action, open] = pageOf(old);
    await expect(open({ searchParams: Promise.resolve(queryOf(old)) })).rejects.toThrow("redirect");
    expect(calls).toEqual([action, now]);
  });

  it.each(Object.entries(PAGES))(
    "%s refused: nothing says where it leads",
    async (_, [action, open]) => {
      access.refused = true;
      const opened = async () => open({ searchParams: Promise.resolve({}) });
      await expect(opened()).rejects.toThrow("forbidden");
      expect(calls).toEqual([action]);
    },
  );

  it("a period of the former home leads to the figures", () => {
    const home = OLD_ADDRESSES["/"];
    expect(home({ periode: "annee" })).toBe("/chiffres?periode=annee");
    expect(home({ periode: ["annee", "precedente"], x: "1" })).toBe("/chiffres?periode=annee");
    expect(home({ periode: "a&b=//x.org" })).toBe("/chiffres?periode=a%26b%3D%2F%2Fx.org");
    expect(home({ periode: "" })).toBeNull();
    expect(home({})).toBeNull();
  });

  it("a former tab of a person leads to its place, a present one stays", () => {
    const person = OLD_ADDRESSES["/benevoles/[ref]"];
    expect(person({ onglet: "integration" }, "P-00001")).toBe(personHref("P-00001", "arrivee"));
    expect(person({ onglet: "fonctions" }, "P-00001")).toBe(personHref("P-00001", "fonctions"));
    expect(person({ onglet: "suivi" }, "P-00001")).toBe(personHref("P-00001", "suivi"));
    expect(person({ onglet: "documents" }, "P-00001")).toBe(personHref("P-00001", "documents"));
    expect(person({ onglet: "historique" }, "P-00001")).toBe(personHref("P-00001", "historique"));
    expect(person({ onglet: "formations" }, "P-00001")).toBeNull();
    expect(person({}, "P-00001")).toBeNull();
  });

  it("every page of the table has its line, and the table has every page", () => {
    const former = Object.keys(OLD_ADDRESSES).filter((k) => k !== "/" && k !== "/benevoles/[ref]");
    expect(Object.keys(PAGES).sort()).toEqual(former.sort());
    // A page that does nothing but redirect: a former address, or « Parcours ».
    const redirects = appRoutes().filter((route) => {
      const file = sourceFiles("src/app/(app)").find(
        ({ file: f }) =>
          f.endsWith("/page.tsx") &&
          `/${path
            .relative("src/app/(app)", path.dirname(f))
            .split(path.sep)
            .filter((s) => s !== "" && !/^\(.*\)$/.test(s))
            .join("/")}` === route,
      );
      return file && /\n {2}redirect\([^;]*;\n}\n*$/.test(file.content);
    });
    expect(redirects.sort()).toEqual([...former, "/parcours"].sort());
  });

  it("no redirect leads to a redirect", () => {
    for (const [, now] of LINES) opensForGood(now);
    opensForGood("/chiffres?periode=annee");
  });

  it("« Parcours » opens the candidates", async () => {
    await expect(ParcoursPage()).rejects.toThrow("redirect");
    expect(calls).toEqual(["candidacy.manage", CANDIDATES]);
  });

  it("no screen links to them any more", () => {
    const old =
      /["'`]\/(a-faire|rappels|alertes|candidats|formations\/(trouver|matrice|saisie|attente))\b/;
    const linking = [...sourceFiles("src/app"), ...sourceFiles("src/components")]
      .filter(({ file }) => !file.includes("__tests__") && !isTestFile(file))
      // The former pages name themselves to find their line in the table.
      .filter(({ content }) => old.test(content.replaceAll(/OLD_ADDRESSES\["[^"]+"\]/g, "")));
    expect(linking.map(({ file }) => file)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Addresses kept outside the application: notifications in the database, e-mails
// ---------------------------------------------------------------------------

/** An address of the code, computed as the code does; null for a value passed on. */
function valueOf(expression: string): string | null {
  const literal = /^"([^"]+)"$/.exec(expression)?.[1];
  if (literal) return literal;
  const person = /^personHref\([\w.]+(?:, "(\w+)")?\)$/.exec(expression);
  if (person) return personHref("P-00001", person[1] as PersonPlace | undefined);
  if (/^todoHref\([\w.]+\)$/.test(expression)) return todoHref("t1");
  if (/^projectHref\([\w.]+\)$/.test(expression)) return projectHref("p1");
  if (/^(item|n)\.href$/.test(expression)) return null;
  throw new Error(`Adresse à ajouter à ce test : ${expression}`);
}

/** Every `href:` of the files that write in the bell. */
function storedAddresses(): string[] {
  const writers = sourceFiles("src/server").filter(
    ({ file, content }) => !isTestFile(file) && /\bnotification\.create(Many)?\(/.test(content),
  );
  expect(writers.map(({ file }) => file).sort()).toEqual([
    "src/server/reminders/engine.ts",
    "src/server/services/accountAccess.ts",
    "src/server/services/purge.ts",
    "src/server/services/todos.ts",
  ]);
  return writers.flatMap(({ content }) =>
    [...content.matchAll(/\bhref: (.+),\n/g)].flatMap(([, expression = ""]) => {
      const value = valueOf(expression);
      return value === null ? [] : [value];
    }),
  );
}

/** Every address of the application in the text of an e-mail. */
function mailedAddresses(): string[] {
  const mails = readFileSync("src/server/mail/automatedTexts.ts", "utf8");
  return [...mails.matchAll(/appUrl\}([\w/-]*)/g)].map(([, address = ""]) => address || "/");
}

describe("each address stored by a reminder, a to-do or an e-mail opens a page that exists", () => {
  /** Written by an earlier version: still in the database and in mailboxes. */
  const WRITTEN_BEFORE = [
    "/a-faire",
    "/a-faire?tache=t1",
    "/a-faire/projets/p1",
    "/admin/purge",
    "/admin/reglages",
    "/alertes",
    "/benevoles/P-00001",
    "/benevoles/P-00001?onglet=formations",
    "/benevoles/P-00001?onglet=integration",
    "/benevoles/P-00001?onglet=suivi",
  ];

  it("finds them in the code", () => {
    expect(storedAddresses().length).toBeGreaterThan(12);
    expect(mailedAddresses()).toEqual(["/alertes"]);
  });

  it.each([...new Set([...storedAddresses(), ...mailedAddresses(), ...WRITTEN_BEFORE])])(
    "%s",
    async (address) => {
      const route = routeOf(address);
      const query = queryOf(address);
      if (route === "/benevoles/[ref]") {
        opensForGood(OLD_ADDRESSES[route](query, "P-00001") ?? address);
      } else if (route in PAGES) {
        const [, open] = pageOf(address);
        await expect(open({ searchParams: Promise.resolve(query) })).rejects.toThrow("redirect");
        opensForGood(calls.at(-1) ?? "");
      } else opensForGood(address);
    },
  );
});
