import { inflateRawSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { seedDemo, seedUserEmail } from "../../../../prisma/seed/index";
import { loadActor } from "@/server/auth/loadActor";
import type { Actor } from "@/server/policy/types";
import { gdprExport } from "@/server/services/gdprExport";
import {
  makeComment,
  makeMission,
  makePerson,
  makeTrack,
  makeUser,
  testNivol,
} from "@/test/db/factories";
import { getTestDb } from "@/test/db/testDatabase";
import { pdfText } from "@/test/pdfText";

const db = getTestDb();
const day = new Date("2026-11-06T00:00:00.000Z");
const actors: Record<string, Actor> = {};

function names(zip: Buffer): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i += 1) {
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const offset = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start = offset + 30 + zip.readUInt16LE(offset + 26);
    out.set(name, inflateRawSync(zip.subarray(start, start + size)));
    at += 46 + nameLength;
  }
  return out;
}

beforeAll(async () => {
  await seedDemo(db, { today: day });
  for (const key of ["topaze", "diamant"]) {
    const user = await db.user.findUniqueOrThrow({ where: { email: seedUserEmail(key) } });
    const actor = await loadActor(db, user.id);
    if (actor) actors[key] = actor;
  }
}, 180_000);

describe("GDPR export of a person", () => {
  it("TOPAZE gets JSON, PDF and the missing files listed; journaled", async () => {
    const topaze = actors.topaze;
    if (!topaze) throw new Error("topaze");
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", documents: { some: {} } },
    });
    const before = await db.accessLog.count({ where: { personId: person.id } });
    const result = await gdprExport(db, null, topaze, person.id, new Date("2026-11-06T10:00:00Z"));
    expect(result.fileName).toBe(`binivol-rgpd-${person.ref}-2026-11-06.zip`);
    const files = names(result.zip);
    const json = JSON.parse(files.get("donnees.json")?.toString("utf8") ?? "{}") as {
      personne: { nom: string; reference: string };
      donnees_sensibles: { _commentaire: string };
      fichiers_absents: string[];
      _lisez_moi: string;
    };
    expect(json.personne).toMatchObject({ nom: person.lastName, reference: person.ref });
    expect(json.donnees_sensibles._commentaire).toMatch(/jamais de copie du casier/);
    expect(json.fichiers_absents.length).toBeGreaterThan(0);
    expect(result.missingFiles).toEqual(json.fichiers_absents);
    expect(files.get("resume.pdf")?.subarray(0, 5).toString()).toBe("%PDF-");
    const logs = await db.accessLog.findMany({
      where: { personId: person.id, at: { gte: new Date(Date.now() - 60_000) } },
      select: { scope: true, context: true },
    });
    expect(logs.length).toBeGreaterThan(before === 0 ? 0 : 0);
    expect(logs).toContainEqual({ scope: "EXPORT", context: "export RGPD" });
    expect(logs).toContainEqual({ scope: "SENSITIVE_VIEW", context: "export RGPD" });
  });

  it("open to every account, and journaled with its author", async () => {
    const diamant = actors.diamant;
    if (!diamant) throw new Error("diamant");
    const person = await db.person.findFirstOrThrow({ where: { status: "CANDIDATE" } });
    for (const actor of [diamant, { ...diamant, profiles: new Set<never>() }]) {
      const where = { userId: diamant.userId, personId: person.id, scope: "EXPORT" as const };
      const before = await db.accessLog.count({ where });
      const result = await gdprExport(db, null, actor, person.id);
      expect([...names(result.zip).keys()]).toContain("donnees.json");
      expect(await db.accessLog.count({ where })).toBe(before + 1);
    }
  });

  it("the export says null for a level that nobody declared", async () => {
    const { topaze } = actors;
    if (!topaze) throw new Error("topaze");
    const { id: personId } = await makePerson(db);
    await db.personSkill.create({
      data: { personId, label: "Cuisine", level: "BEGINNER", levelDeclared: false },
    });
    await db.personSkill.create({ data: { personId, label: "Dessin", level: "EXPERT" } });
    await db.personLanguage.create({
      data: { personId, label: "Anglais", level: "NOTIONS", levelDeclared: false },
    });
    const files = names((await gdprExport(db, null, topaze, personId)).zip);
    const json = JSON.parse(files.get("donnees.json")?.toString("utf8") ?? "{}") as {
      competences_declarees: { competences: { libelle: string }[]; langues: unknown[] };
    };
    const { competences, langues } = json.competences_declarees;
    expect(competences.sort((a, b) => a.libelle.localeCompare(b.libelle))).toEqual([
      { libelle: "Cuisine", niveau: null },
      { libelle: "Dessin", niveau: "EXPERT" },
    ]);
    expect(langues).toEqual([{ langue: "Anglais", niveau: null }]);
  });

  it("gives key and date of the ticked items of Gaia, never who ticked them", async () => {
    const { topaze } = actors;
    if (!topaze) throw new Error("topaze");
    const { id: personId } = await makePerson(db);
    await db.candidacy.create({
      data: {
        personId,
        stage: "GAIA",
        gaiaChecklist: {
          compte: {
            at: "2026-11-02T09:00:00.000Z",
            byId: "compteFictif1",
            by: "Responsable Fictif",
          },
        },
      },
    });
    const raw = names((await gdprExport(db, null, topaze, personId)).zip)
      .get("donnees.json")
      ?.toString("utf8");
    const json = JSON.parse(raw ?? "{}") as { candidatures: { creation_gaia: unknown }[] };
    expect(json.candidatures[0]?.creation_gaia).toEqual([
      { element: "compte", coche_le: "2026-11-02T09:00:00.000Z" },
    ]);
    expect(raw).not.toContain("Responsable Fictif");
    expect(raw).not.toContain("compteFictif1");
  });

  const PRIVATE_TASKS_NOTICE =
    "Les tâches privées des autres responsables ne sont pas incluses. Demande à chacun s'il en a sur cette personne. Personne ne voit celles d'un compte désactivé : pour les vérifier, il faut d'abord réactiver ce compte.";

  async function exportedTodos(actor: Actor, personId: string) {
    const files = names((await gdprExport(db, null, actor, personId)).zip);
    const json = JSON.parse(files.get("donnees.json")?.toString("utf8") ?? "{}") as {
      taches_liees: { _commentaire: string; taches: { titre: string }[] };
    };
    return {
      raw: files.get("donnees.json")?.toString("utf8") ?? "",
      notice: json.taches_liees._commentaire,
      titles: json.taches_liees.taches.map((t) => t.titre).sort(),
      pdf: await pdfText(files.get("resume.pdf") ?? Buffer.alloc(0)),
    };
  }

  it("holds the linked tasks the actor may read, never the private ones of somebody else", async () => {
    const { topaze, diamant } = actors;
    if (!topaze || !diamant) throw new Error("actors");
    const person = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", todos: { none: {} } },
    });
    const project = await db.todoProject.create({
      data: { name: "Projet fictif", ownerId: topaze.userId },
      select: { id: true },
    });
    const own = (userId: string) => ({ create: { userId } });
    const add = (title: string, data: object) =>
      db.todo.create({
        data: { title, ownerId: topaze.userId, personId: person.id, ...data },
      });
    await add("Privée de Topaze", { assignees: own(topaze.userId) });
    await add("Privée archivée de Topaze", {
      assignees: own(topaze.userId),
      archivedAt: new Date(),
    });
    await add("Confiée", { assignees: own(diamant.userId) });
    await add("Confiée archivée", { assignees: own(diamant.userId), archivedAt: new Date() });
    await add("De projet", { projectId: project.id, assignees: own(topaze.userId) });
    await add("Privée de Diamant", {
      ownerId: diamant.userId,
      assignees: own(diamant.userId),
    });

    const shared = ["Confiée", "Confiée archivée", "De projet"];
    const forDiamant = await exportedTodos(diamant, person.id);
    expect(forDiamant.titles).toEqual([...shared, "Privée de Diamant"].sort());
    expect(forDiamant.raw).not.toContain("de Topaze");
    const forTopaze = await exportedTodos(topaze, person.id);
    expect(forTopaze.titles).toEqual(
      [...shared, "Privée de Topaze", "Privée archivée de Topaze"].sort(),
    );
    expect(forTopaze.raw).not.toContain("Privée de Diamant");
  });

  it("always says that private tasks are left out, whether or not there are any", async () => {
    const { topaze, diamant } = actors;
    if (!topaze || !diamant) throw new Error("actors");
    const bare = await db.person.findFirstOrThrow({
      where: { status: "ACTIVE", todos: { none: {} } },
    });
    const none = await exportedTodos(diamant, bare.id);
    await db.todo.create({
      data: { title: "Privée fictive", ownerId: topaze.userId, personId: bare.id },
    });
    const hidden = await exportedTodos(diamant, bare.id);
    for (const result of [none, hidden]) {
      expect(result.notice).toBe(PRIVATE_TASKS_NOTICE);
      expect(result.titles).toEqual([]);
      expect(result.pdf).toContain(PRIVATE_TASKS_NOTICE);
    }
  });

  async function exportedMissions(personId: string) {
    const topaze = actors.topaze;
    if (!topaze) throw new Error("topaze");
    const files = names((await gdprExport(db, null, topaze, personId)).zip);
    const raw = files.get("donnees.json")?.toString("utf8") ?? "";
    const pdf = await pdfText(files.get("resume.pdf") ?? Buffer.alloc(0));
    return {
      raw,
      pdf,
      missions: (JSON.parse(raw) as { missions: Record<string, unknown>[] }).missions,
      section: /Missions\s+(.*?)\s+Candidatures et suivi/s.exec(pdf)?.[1] ?? "",
    };
  }

  it("holds her missions, removed lines and cancelled missions included, and nobody else", async () => {
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const other = await makePerson(db, {
      status: "ACTIVE",
      nivol: testNivol(),
      firstName: "Zébulon",
      lastName: "Autreparticipant",
    });
    const on = (d: string) => new Date(`${d}T00:00:00.000Z`);
    const poste = await makeMission(db, {
      name: "Poste fictif du parc",
      date: on("2026-10-24"),
      startTime: "09:30",
      endTime: "17:30",
      organizer: "AUTRE",
      organizerOther: "UL fictive",
      place: "Parc fictif",
    });
    const reseau = await makeMission(db, {
      type: "RESEAU",
      name: "Réseau fictif",
      date: on("2026-10-25"),
      cancelledAt: new Date("2026-10-20T10:00:00Z"),
      cancelledById: "user_fictif",
      cancelReason: "Météo (fictif)",
    });
    const autre = await makeMission(db, {
      type: "AUTRE",
      name: "Réunion fictive",
      date: on("2026-10-26"),
      durationMinutes: 90,
    });
    const opr = await db.referenceItem.upsert({
      where: { code: "OPR" },
      update: {},
      create: { code: "OPR", label: "Opérateur radio", category: "FORMATION_IS", kind: "TRAINING" },
    });
    const line = { personId: person.id };
    await db.missionAttendance.createMany({
      data: [
        {
          ...line,
          missionId: autre.id,
          removedAt: new Date("2026-10-21T22:30:00Z"),
          removedById: "user_fictif",
        },
        {
          ...line,
          missionId: poste.id,
          state: "PRESENT",
          role: "TRAINEE",
          minutes: 240,
          startTime: "22:00",
          endTime: "02:00",
        },
        { ...line, missionId: reseau.id, roleReferenceId: opr.id },
        { personId: other.id, missionId: poste.id, state: "PRESENT" },
      ],
    });

    const result = await exportedMissions(person.id);
    expect(result.missions).toEqual([
      {
        type: "Poste",
        nom: "Poste fictif du parc",
        date: "2026-10-24",
        debut: "09:30",
        fin: "17:30",
        duree_minutes: 480,
        pour: "UL fictive",
        lieu: "Parc fictif",
        etat: "Présent",
        role: "Stagiaire",
        role_precis: null,
        debut_de_la_personne: "22:00",
        fin_de_la_personne: "02:00",
        minutes_de_la_personne: 240,
        mission_annulee: false,
        retiree_le: null,
      },
      {
        type: "Réseau",
        nom: "Réseau fictif",
        date: "2026-10-25",
        debut: null,
        fin: null,
        duree_minutes: 480,
        pour: null,
        lieu: null,
        etat: "Inscrit",
        role: "Bénévole",
        role_precis: "OPR",
        debut_de_la_personne: null,
        fin_de_la_personne: null,
        minutes_de_la_personne: null,
        mission_annulee: true,
        retiree_le: null,
      },
      {
        type: "Autre",
        nom: "Réunion fictive",
        date: "2026-10-26",
        debut: null,
        fin: null,
        duree_minutes: 90,
        pour: null,
        lieu: null,
        etat: "Inscrit",
        role: "Bénévole",
        role_precis: null,
        debut_de_la_personne: null,
        fin_de_la_personne: null,
        minutes_de_la_personne: null,
        mission_annulee: false,
        retiree_le: "2026-10-22",
      },
    ]);
    expect(result.section).toContain("Poste fictif du parc, le 24/10/2026 : Présent");
    expect(result.section).toContain("Inscrit (OPR), mission annulée");
    expect(result.section).toContain("retirée de la liste le 22/10/2026");
    for (const text of [result.raw, result.pdf]) {
      expect(text).not.toContain("Autreparticipant");
      expect(text).not.toContain("Zébulon");
      expect(text).not.toContain(other.id);
      expect(text).not.toContain(other.ref);
    }
  });

  it("says « Aucune donnée. » without missions", async () => {
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const result = await exportedMissions(person.id);
    expect(result.missions).toEqual([]);
    expect(result.section).toBe("Aucune donnée.");
  });

  async function exportedJournal(personId: string) {
    const topaze = actors.topaze;
    if (!topaze) throw new Error("topaze");
    const files = names((await gdprExport(db, null, topaze, personId)).zip);
    const raw = files.get("donnees.json")?.toString("utf8") ?? "";
    const pdf = await pdfText(files.get("resume.pdf") ?? Buffer.alloc(0));
    return {
      raw,
      pdf,
      journal: (JSON.parse(raw) as { journal: unknown }).journal,
      section: /\sJournal\s+(.*?)\s+Documents/s.exec(pdf)?.[1] ?? "",
    };
  }

  it("holds her journal, comments taken off included, without naming the author", async () => {
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const other = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    const author = await makeUser(db, { name: "Zénobie Autrice" });
    const line = { personId: person.id, authorId: author.id };
    // 22:30 UTC in summer: already the next day in Paris.
    await makeComment(db, {
      ...line,
      body: "Second avis fictif",
      createdAt: new Date("2026-07-02T22:30:00Z"),
      archivedAt: new Date("2026-07-04T22:30:00Z"),
      archivedById: author.id,
    });
    await makeComment(db, {
      ...line,
      body: "Premier avis\nsur deux lignes",
      createdAt: new Date("2026-06-01T10:00:00Z"),
    });
    await makeComment(db, { ...line, personId: other.id, body: "Avis sur une autre" });

    const result = await exportedJournal(person.id);
    expect(result.journal).toEqual([
      { ecrit_le: "2026-06-01", texte: "Premier avis\nsur deux lignes", retire_le: null },
      { ecrit_le: "2026-07-03", texte: "Second avis fictif", retire_le: "2026-07-05" },
    ]);
    expect(result.section).toContain("Le 01/06/2026 : Premier avis sur deux lignes");
    expect(result.section).toContain("Le 03/07/2026 (retiré le 05/07/2026) : Second avis fictif");
    for (const text of [result.raw, result.pdf]) {
      expect(text).not.toContain("Autrice");
      expect(text).not.toContain(author.id);
      expect(text).not.toContain("Avis sur une autre");
    }
  });

  it("says « Aucune donnée. » without a comment", async () => {
    const result = await exportedJournal((await makePerson(db)).id);
    expect(result.journal).toEqual([]);
    expect(result.section).toBe("Aucune donnée.");
  });

  it("holds her tracks as a trainee, ended ones included", async () => {
    const topaze = actors.topaze;
    if (!topaze) throw new Error("topaze");
    const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
    const exported = async (personId: string) => {
      const files = names((await gdprExport(db, null, topaze, personId)).zip);
      const pdf = await pdfText(files.get("resume.pdf") ?? Buffer.alloc(0));
      const json = JSON.parse(files.get("donnees.json")?.toString("utf8") ?? "") as {
        parcours_stagiaire: unknown;
      };
      return {
        tracks: json.parcours_stagiaire,
        section: /\sParcours de stagiaire\s+(.*?)\s+Journal/s.exec(pdf)?.[1],
      };
    };
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    await makeTrack(db, { personId: person.id, startedOn: at("2026-05-02") });
    await makeTrack(db, {
      personId: person.id,
      startedOn: at("2025-01-10"),
      gearPlannedOn: at("2025-01-20"),
      gearDoneOn: at("2025-01-21"),
      endedOn: at("2025-03-01"),
      endReason: "NOT_AIMING",
    });
    const result = await exported(person.id);
    expect(result.tracks).toEqual([
      {
        debut: "2025-01-10",
        materiel_prevu: "2025-01-20",
        materiel_fait: "2025-01-21",
        fin: "2025-03-01",
        motif: "Ne vise pas le PSE",
      },
      { debut: "2026-05-02", materiel_prevu: null, materiel_fait: null, fin: null, motif: null },
    ]);
    expect(result.section).toContain(
      "Du 10/01/2025 au 01/03/2025 (Ne vise pas le PSE), matériel prévu le 20/01/2025, matériel fait le 21/01/2025",
    );
    expect(result.section).toContain("Depuis le 02/05/2026");

    expect(await exported((await makePerson(db)).id)).toEqual({
      tracks: [],
      section: "Aucune donnée.",
    });
  });

  it("exports a person whose texts hold control characters", async () => {
    const person = await makePerson(db, { status: "ACTIVE", nivol: testNivol() });
    // Texts already printed before the missions: the address.
    await db.personSensitive.create({
      data: { personId: person.id, street: "1 rue\tFictive\nBât. B", city: "Ville\u0085Test" },
    });
    const name = "Poste\tdu parc\nfictif\u0085nord";
    const mission = await makeMission(db, { name });
    await db.missionAttendance.create({ data: { missionId: mission.id, personId: person.id } });

    const result = await exportedMissions(person.id);
    expect(result.section).toContain("Poste du parc fictif nord");
    expect(result.pdf).toContain("1 rue Fictive Bât. B Ville Test");
    // The JSON keeps the text as it was typed.
    expect(result.missions).toMatchObject([{ nom: name }]);
  });
});
