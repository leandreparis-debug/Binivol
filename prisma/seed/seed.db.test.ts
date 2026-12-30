import { DEFAULT_INDICATORS } from "../../src/lib/indicators";
import { DEFAULT_DIPLOMA_CATALOG } from "../../src/lib/diplomas";
import {
  ANNIVERSARY_TEXT_DEFAULT,
  BIRTHDAY_TEXT_DEFAULT,
} from "../../src/server/automationSettings";
import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_GAIA_CHECKLIST } from "@/lib/gaia";
import { NIVOL_PATTERN } from "@/lib/nivol";
import { canBePresent } from "@/lib/missions";
import { dossierAge, migrateDossierData, submissionIssues } from "@/lib/dossierSchema";
import { loadActor } from "@/server/auth/loadActor";
import { linkState } from "@/server/services/dossiers";
import { traineeBoard } from "@/server/services/trainees";
import { FINAL_MAIL_DEFAULT } from "@/server/settings";
import { perimetersOf } from "@/server/perimeter";
import { missingNames } from "@/server/trainees";
import { getTestDb } from "@/test/db/testDatabase";
import {
  RGPD_NOTICE_DRAFT,
  SEED_MARK,
  SEED_VOLUMES,
  countRows,
  seedDemo as seed,
  seedUserEmail,
  USERS,
} from "./index";
import { HYPOTHESIS_CODES, LEGACY_CODES, REFERENCE_ITEMS } from "./referenceData";

const db = getTestDb();
const today = new Date("2026-11-04T00:00:00.000Z");
let firstCounts: Record<string, number>;

beforeAll(async () => {
  await seed(db, { today });
  firstCounts = await countRows(db);
}, 180_000);

describe("seed", () => {
  it("is idempotent: a second run changes no count and no ref", async () => {
    const refsBefore = await db.person.findMany({
      select: { id: true, ref: true },
      orderBy: { id: "asc" },
    });
    await seed(db, { today });
    expect(await countRows(db)).toEqual(firstCounts);
    const refsAfter = await db.person.findMany({
      select: { id: true, ref: true },
      orderBy: { id: "asc" },
    });
    expect(refsAfter).toEqual(refsBefore);
  }, 180_000);

  it("creates the announced people", async () => {
    expect(firstCounts.persons).toBe(SEED_VOLUMES.persons);
    const byStatus = await db.person.groupBy({ by: ["status"], _count: true });
    expect(Object.fromEntries(byStatus.map((g) => [g.status, g._count]))).toEqual(
      SEED_VOLUMES.byStatus,
    );
    const refs = (await db.person.findMany({ select: { ref: true }, orderBy: { ref: "asc" } })).map(
      (p) => p.ref,
    );
    expect(refs[0]).toBe("P-00001");
    expect(refs.at(-1)).toBe("P-00062");
  });

  it("marks every person as synthetic", async () => {
    expect(await db.person.count({ where: { NOT: { notes: { contains: SEED_MARK } } } })).toBe(0);
    expect(
      await db.person.count({ where: { NOT: { email: { endsWith: "@exemple.test" } } } }),
    ).toBe(0);
  });

  it("uses fictitious NIVOL in the right format, starting with 000", async () => {
    const nivols = (
      await db.person.findMany({ where: { nivol: { not: null } }, select: { nivol: true } })
    ).map((p) => p.nivol ?? "");
    expect(nivols.length).toBeGreaterThan(40);
    expect(nivols.every((n) => NIVOL_PATTERN.test(n) && n.startsWith("000"))).toBe(true);
    expect(
      await db.person.count({ where: { status: "ACTIVE", nivol: null, legacyImport: true } }),
    ).toBe(1);
  });

  it("includes three minor volunteers, all but one with parental authorisation", async () => {
    const minors = await db.personSensitive.findMany({
      where: {
        birthDate: { gt: new Date(Date.UTC(2008, 10, 4)) },
        person: { status: { not: "CANDIDATE" } },
      },
      select: { parentalAuthorization: true, parentalAuthorizationDate: true, birthDate: true },
    });
    expect(minors).toHaveLength(SEED_VOLUMES.minors);
    for (const m of minors) {
      const age = (today.getTime() - (m.birthDate?.getTime() ?? 0)) / (365.25 * 86_400_000);
      expect(age).toBeGreaterThanOrEqual(16);
      expect(age).toBeLessThan(18);
      expect(m.parentalAuthorization === true).toBe(m.parentalAuthorizationDate !== null);
    }
    // Step 12: one minor without a recorded authorisation (alert).
    expect(minors.filter((m) => m.parentalAuthorization !== true)).toHaveLength(1);
    expect(
      await db.document.count({
        where: { kind: "PARENTAL_AUTH", person: { status: { not: "CANDIDATE" } } },
      }),
    ).toBe(3);
  });

  it("covers every candidacy stage, with one abandoned", async () => {
    const candidacies = await db.candidacy.findMany({ where: { person: { status: "CANDIDATE" } } });
    expect(candidacies.map((c) => c.stage).sort()).toEqual([
      "ABANDONED",
      "CONFIRMED",
      "FILE",
      "FILE",
      "FILE",
      "FIRST_CONTACT",
      "GAIA",
      "MEETING",
    ]);
    // 7 candidates + 1 person who left, re-engaged (step 6).
    expect(await db.candidacy.count({ where: { closedAt: null } })).toBe(8);
  });

  it("loads the exact legacy reference list, in its order, plus the codes added since", async () => {
    const items = await db.referenceItem.findMany({ orderBy: { sortOrder: "asc" } });
    expect(items).toHaveLength(SEED_VOLUMES.referenceItems);
    expect(items.slice(0, 21).map((i) => [i.sortOrder, i.code])).toEqual(
      LEGACY_CODES.map((code, k) => [k + 1, code]),
    );
    expect(items.slice(21, 24).map((i) => i.code)).toEqual([...HYPOTHESIS_CODES]);
    // Step 16 (DLUS dashboard): initiators, codes to be confirmed.
    expect(items.slice(24, 27).map((i) => i.code)).toEqual(["I_GQS", "I_IPS", "I_IPSEN"]);
    // The yearly course of a PSE trainer, valid until the end of the next year (ADR-094).
    expect(items.slice(27)).toMatchObject([
      {
        code: "FCFPSE",
        label: "Formation continue formateur PSE",
        category: "FORMATION_IS",
        kind: "TRAINING",
        validityMonths: 12,
        expiresEndOfYear: true,
      },
    ]);
    for (const seedItem of REFERENCE_ITEMS) {
      const item = items.find((i) => i.code === seedItem.code);
      expect(item, seedItem.code).toMatchObject({
        label: seedItem.label,
        category: seedItem.category,
        kind: seedItem.kind,
        forbiddenForMinors: seedItem.forbiddenForMinors,
        expiresEndOfYear: seedItem.expiresEndOfYear,
        validityMonths: seedItem.validityMonths ?? null,
        // Step 12: one inactive function in the demo (alert « entrée inactive »).
        active: seedItem.code !== "CH_RESEAUX",
      });
    }
    // Step 12: one prerequisite in the demo (F_CI requires TCAU); the base seed has none.
    expect(
      await db.referenceItemPrerequisite.findMany({
        select: { itemId: true, prerequisiteId: true },
      }),
    ).toEqual([{ itemId: "seed_ref_f_ci", prerequisiteId: "seed_ref_tcau" }]);
    expect(items.filter((i) => i.validityMonths !== null).map((i) => i.code)).toEqual(["FCFPSE"]);
    expect(
      items
        .filter((i) => i.expiresEndOfYear)
        .map((i) => i.code)
        .sort(),
    ).toEqual(["FCCI", "FCFPSE", "FCPSE"]);
    const byCode = Object.fromEntries(items.map((i) => [i.code, i]));
    expect(byCode.PSE).toMatchObject({
      label: "Premiers secours en équipe",
      category: "FORMATION_IS",
    });
    expect(byCode.F_CH?.label).toBe("Formation chauffeur");
    expect(byCode.CRB?.label).toBe("Croix-Rouge Bienvenue (eCRB)");
    expect(byCode.OPR?.validityMonths).toBeNull();
    for (const code of HYPOTHESIS_CODES)
      expect(byCode[code]?.note).toBe("Hypothèse, absent de l'ancien classeur");
    expect(byCode.FCPSE?.note).toBe("Validité à renseigner");
    expect(byCode.FPSE?.note).toBe("Validité à renseigner");
    expect(byCode.FCCI?.note).toBe("Libellé à confirmer");
    expect(byCode.CH_TECH?.note).toMatch(/^Interprétation à valider/);
    expect(byCode.PSE?.perimeters.sort()).toEqual(["ACTION", "LASER"]);
    expect(byCode.PSC?.perimeters).toEqual(["ACTION"]);
    expect(byCode.TCAU?.perimeters).toEqual(["LASER"]);
  });

  it("delegates appointments per function (managedBy)", async () => {
    const items = await db.referenceItem.findMany();
    const managedBy = Object.fromEntries(
      items.filter((i) => i.managedBy.length > 0).map((i) => [i.code, [...i.managedBy].sort()]),
    );
    expect(managedBy).toEqual({
      CHEF_PAPS: ["ACTION"],
      CDPE: ["ACTION"],
      CI: ["LASER"],
      CI_SDIS: ["LASER"],
      CH_TECH: ["ACTION", "LASER"],
      CH_FIXE: ["ACTION", "LASER"],
      CH_MOBILE: ["ACTION", "LASER"],
      CH_RESEAUX: ["ACTION", "LASER"],
      ASSIST_FORM: ["FORMAT_GP"],
    });
    expect(items.filter((i) => i.kind === "TRAINING" && i.managedBy.length > 0)).toEqual([]);
  });

  it("flags three trainers and leaves the column unknown for most people", async () => {
    expect(await db.person.count({ where: { isTrainer: true } })).toBe(3);
    expect(await db.person.count({ where: { isTrainer: null } })).toBeGreaterThan(40);
  });

  it("creates the eight demo accounts, one of them without any function", async () => {
    const users = await db.user.findMany({ include: { profiles: true } });
    expect(users.map((u) => u.email).sort()).toEqual(USERS.map((u) => seedUserEmail(u.key)).sort());
    const cumul = users.find((u) => u.email === seedUserEmail("format-diamant"));
    expect(cumul?.profiles.map((p) => p.profile).sort()).toEqual(["DIAMANT", "FORMAT"]);
    expect(users).toHaveLength(SEED_VOLUMES.users);
    const without = users.filter((u) => u.profiles.length === 0);
    expect(without.map((u) => [u.email, u.active])).toEqual([
      [seedUserEmail("sans-fonction"), true],
    ]);
  });

  it("has expired, soon-expiring and undated trainings", async () => {
    const soon = new Date(today.getTime() + 60 * 86_400_000);
    expect(await db.trainingRecord.count({ where: { expiresAt: { lt: today } } })).toBeGreaterThan(
      0,
    );
    expect(
      await db.trainingRecord.count({ where: { expiresAt: { gte: today, lte: soon } } }),
    ).toBeGreaterThan(0);
    expect(
      await db.trainingRecord.count({ where: { date: null, result: "PASSED" } }),
    ).toBeGreaterThan(0);
  });

  it("has wishes on a waiting list, one cancelled appointment and six mentorships (one of 13 months)", async () => {
    expect(await db.trainingWish.count({ where: { status: "WAITLISTED" } })).toBeGreaterThan(0);
    expect(await db.appointment.count({ where: { cancelledAt: { not: null } } })).toBe(1);
    expect(await db.mentorship.count()).toBe(SEED_VOLUMES.mentorships);
    expect(await db.followUp.count({ where: { doneAt: { not: null } } })).toBeGreaterThan(0);
    expect(await db.followUp.count({ where: { doneAt: null } })).toBeGreaterThan(0);
  });

  it("stores the dossier links of step 7 (active, revoked, expired, used), hashed only", async () => {
    const links = await db.dossierLink.findMany({ orderBy: { id: "asc" } });
    expect(links).toHaveLength(SEED_VOLUMES.dossierLinks);
    expect(links.map((l) => [l.id, linkState(l, today)])).toEqual([
      ["seed_link_active", "active"],
      ["seed_link_adult", "used"],
      ["seed_link_expired", "expired"],
      ["seed_link_minor", "expired"],
      ["seed_link_revoked", "revoked"],
    ]);
    expect(links.every((l) => /^[0-9a-f]{64}$/.test(l.tokenHash))).toBe(true);
  });

  it("step 8: to countersign, complete (documents fileMissing), minor waiting for the guardian", async () => {
    const signatures = await db.signature.findMany({ orderBy: { id: "asc" } });
    expect(signatures.map((s) => [s.submissionId, s.signerRole, s.method])).toEqual([
      ["seed_sub_adult", "VOLUNTEER", "OTP_EMAIL"],
      ["seed_sub_signed", "CRF_REPRESENTATIVE", "SESSION"],
      ["seed_sub_minor", "VOLUNTEER", "IN_PERSON"],
      ["seed_sub_signed", "VOLUNTEER", "OTP_EMAIL"],
    ]);
    // Typed signatures: nothing to read in the storage.
    expect(signatures.every((s) => s.imageKey === null && s.typedName)).toBe(true);
    const complete = await db.document.findMany({
      where: { submissionId: "seed_sub_signed" },
      orderBy: { kind: "asc" },
    });
    expect(complete.map((d) => [d.kind, d.copy, d.fileMissing])).toEqual([
      ["DOSSIER", "UL", true],
      ["CHARTE", "UL", true],
      ["APTITUDE", "UL", true],
      ["OTHER", "UL", true],
    ]);
    expect(complete[0]?.fileName).toMatch(/^[A-ZÀ-Ý'-]+_\p{Lu}[\p{L}-]*_Dossier-Bénévole\.pdf$/u);
  });

  it("stores a half-filled draft and complete submitted dossiers (one of a minor of 15)", async () => {
    const subs = await db.dossierSubmission.findMany({
      orderBy: { id: "asc" },
      include: { attachments: true, person: { select: { status: true } } },
    });
    expect(subs.map((s) => [s.id, s.status, s.schemaVersion])).toEqual([
      ["seed_sub_adult", "SIGNED", 4],
      ["seed_sub_draft", "DRAFT", 4],
      ["seed_sub_minor", "SUBMITTED", 4],
      ["seed_sub_signed", "COMPLETE", 4],
    ]);
    for (const s of subs.filter((x) => x.status !== "DRAFT")) {
      const data = migrateDossierData(s.data, s.schemaVersion).data;
      const issues = submissionIssues(data, {
        day: today,
        attachmentKinds: s.attachments.map((a) => a.kind),
      });
      expect(issues, s.id).toEqual([]);
    }
    const minor = subs.find((s) => s.id === "seed_sub_minor");
    const data = migrateDossierData(minor?.data, 2).data;
    expect(dossierAge(data, today)).toBe(15);
    expect(minor?.attachments.map((a) => [a.kind, Boolean(a.documentId)])).toEqual([
      ["PARENTAL_AUTH", true],
    ]);
    const draft = subs.find((s) => s.id === "seed_sub_draft");
    expect(
      submissionIssues(migrateDossierData(draft?.data, 2).data, { day: today, attachmentKinds: [] })
        .length,
    ).toBeGreaterThan(0);
  });

  it("writes no file: documents point to absent seed keys", async () => {
    const documents = await db.document.findMany();
    expect(documents.length).toBeGreaterThan(0);
    expect(documents.every((doc) => doc.storageKey.startsWith("seed/") && doc.fileMissing)).toBe(
      true,
    );
  });

  it("loads the legacy settings and the default reminder rules", async () => {
    const settings = Object.fromEntries((await db.setting.findMany()).map((s) => [s.key, s.value]));
    expect(settings).toEqual({
      ALERT_DAYS_BEFORE_EXPIRY: 60,
      RETENTION_YEARS_AFTER_LEAVE: 5,
      BACKUPS_TO_KEEP: 12,
      DATA_CLASSIFICATION: "C3 CONFIDENTIEL",
      GREETING_EMAILS_ENABLED: false,
      ALERT_RULES_DISABLED: [],
      CORE_TRAINING_CODES: ["CRB", "GQS", "TCAU", "TCAS"],
      REQUIRED_COMPANIONS: { PSE: ["OPR", "ECG"] },
      DIGEST_FREQUENCY: "MONTHLY",
      URGENCE_NOTIFY_CODES: ["TCAU"],
      URGENCE_NOTIFY_RECIPIENTS: [],
      GREETING_BIRTHDAY_TEXT: BIRTHDAY_TEXT_DEFAULT,
      GREETING_ANNIVERSARY_TEXT: ANNIVERSARY_TEXT_DEFAULT,
      PREFECTURE_CODES: ["PSE", "FPSE"],
      PURGE_MODE: "MANUAL",
      ABANDONED_RETENTION_MONTHS: 12,
      SENSITIVE_ERASURE: "OFF",
      NEW_VOLUNTEER_MONTHS: 12,
      CANDIDACY_FOLLOW_UP_DAYS: 7,
      DOSSIER_LINK_DAYS: 7,
      UL_NAME: "Unité locale de Versailles",
      UL_CITY: "Versailles",
      GAIA_CHECKLIST: DEFAULT_GAIA_CHECKLIST,
      DECLARED_DIPLOMA_CATALOG: DEFAULT_DIPLOMA_CATALOG,
      DASHBOARD_INDICATORS: DEFAULT_INDICATORS,
      FINAL_MAIL_TEXT: FINAL_MAIL_DEFAULT,
      RGPD_NOTICE: RGPD_NOTICE_DRAFT,
    });
    expect(await db.reminderRule.count()).toBe(8);
  });

  it("gives perimeters to seeded volunteers", async () => {
    const withPse = await db.trainingRecord.findFirstOrThrow({
      where: { result: "PASSED", reference: { code: "PSE" }, person: { status: "ACTIVE" } },
      select: { personId: true },
    });
    expect([...(await perimetersOf(db, withPse.personId, today))]).toEqual(
      expect.arrayContaining(["ACTION", "LASER"]),
    );
  });
});

describe("seed: integration (step 6)", () => {
  it("covers every stage, an overdue follow-up, an abandonment, a resume and a re-engagement", async () => {
    const open = await db.candidacy.findMany({
      where: { closedAt: null },
      include: { person: true },
    });
    expect(new Set(open.map((c) => c.stage))).toEqual(
      new Set(["FIRST_CONTACT", "MEETING", "CONFIRMED", "FILE", "GAIA"]),
    );
    expect(open.some((c) => c.followUpAt && c.followUpAt.getTime() < today.getTime())).toBe(true);
    expect(
      await db.candidacy.count({ where: { stage: "ABANDONED", abandonReason: "NO_RESPONSE" } }),
    ).toBe(1);
    expect(await db.candidacyEvent.count({ where: { fromStage: "ABANDONED" } })).toBe(1);
    expect(open.some((c) => c.person.status === "LEFT")).toBe(true);
    const done = await db.candidacy.findMany({
      where: { stage: "DONE" },
      select: { personId: true },
    });
    expect(done.length).toBeGreaterThanOrEqual(2);
    expect(
      await db.followUp.count({
        where: { kind: "THREE_MONTHS", personId: { in: done.map((d) => d.personId) } },
      }),
    ).toBe(done.length);
  });
});

describe("seed: missions", () => {
  const DAY = 86_400_000;
  const load = () =>
    db.mission.findMany({
      orderBy: [{ date: "asc" }, { id: "asc" }],
      include: {
        attendances: {
          include: { person: { select: { status: true, entryDate: true, leftAt: true } } },
        },
      },
    });

  it("covers every case: upcoming, to confirm, past of each type over 10 months, cancelled", async () => {
    const missions = await load();
    expect(missions).toHaveLength(18);
    expect(missions.every((m) => m.id.startsWith("seed_ms_"))).toBe(true);
    const live = missions.filter((m) => m.cancelledAt === null);
    const states = (m: (typeof missions)[number]) => new Set(m.attendances.map((a) => a.state));
    const upcoming = live.filter((m) => m.date > today);
    expect(upcoming).toHaveLength(2);
    for (const m of upcoming) expect([...states(m)]).toEqual(["REGISTERED"]);
    const past = live.filter((m) => m.date <= today);
    const toConfirm = past.filter((m) => states(m).has("REGISTERED"));
    expect(toConfirm).toHaveLength(1);
    // Dates stay close to today, whatever the day of the seed.
    expect(today.getTime() - (toConfirm[0]?.date.getTime() ?? 0)).toBeLessThanOrEqual(7 * DAY);
    const done = past.filter((m) => !states(m).has("REGISTERED"));
    expect(new Set(done.map((m) => m.type))).toEqual(
      new Set(["AUTRE", "POSTE", "RESEAU", "URGENCE"]),
    );
    const oldest = Math.max(...done.map((m) => today.getTime() - m.date.getTime()));
    expect(oldest).toBeGreaterThanOrEqual(300 * DAY);
    // Entered over the months, so that the demo has counted for more than 6 months.
    for (const m of missions) expect(m.createdAt.getTime(), m.id).toBeLessThan(m.date.getTime());
    for (const m of done) expect(states(m).has("PRESENT")).toBe(true);
    expect(missions.filter((m) => m.cancelledAt !== null)).toHaveLength(1);
  });

  it("has a trainee on a « poste », a line with its own hours, and people who could be there", async () => {
    const missions = await load();
    const lines = missions.flatMap((m) => m.attendances.map((a) => ({ ...a, mission: m })));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.id.startsWith("seed_ma_"))).toBe(true);
    expect(new Set(lines.map((l) => l.person.status))).toEqual(new Set(["ACTIVE", "LEFT"]));
    for (const l of lines) {
      if (l.state === "PRESENT") expect(canBePresent(l.person, l.mission.date), l.id).toBe(true);
      expect((l.person.entryDate?.getTime() ?? 0) <= l.mission.date.getTime(), l.id).toBe(true);
    }
    const trainees = lines.filter((l) => l.role === "TRAINEE");
    expect(trainees.map((l) => [l.mission.type, l.state])).toEqual([
      ["POSTE", "PRESENT"],
      ["POSTE", "PRESENT"],
      ["POSTE", "PRESENT"],
      ["POSTE", "REGISTERED"],
    ]);
    const own = lines.filter((l) => l.minutes !== null);
    expect(own).toHaveLength(1);
    expect(own[0]?.minutes).not.toBe(own[0]?.mission.durationMinutes);
    expect(own[0]?.startTime).not.toBeNull();
  });

  it("has somebody with a precise role at a mission", async () => {
    expect(
      await db.missionAttendance.count({
        where: { id: { startsWith: "seed_ma_" }, roleReferenceId: { not: null } },
      }),
    ).toBeGreaterThan(0);
  });

  it("has missions for each organizer, nights, and two noted before the hours were asked", async () => {
    const missions = await load();
    expect(new Set(missions.map((m) => m.organizer))).toEqual(
      new Set(["UL_VERSAILLES", "DT78", "AUTRE", null]),
    );
    expect(missions.some((m) => m.startTime && m.endTime && m.endTime < m.startTime)).toBe(true);
    const old = missions.filter((m) => m.endTime === null);
    expect(old.map((m) => [m.startTime, m.organizer])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it("has one person idle for 7 months, and one who left after her mission", async () => {
    const present = (await load()).flatMap((m) =>
      m.cancelledAt
        ? []
        : m.attendances.filter((a) => a.state === "PRESENT").map((a) => [a, m] as const),
    );
    const last = new Map<string, Date>();
    for (const [a, m] of present) last.set(a.personId, m.date); // oldest first
    const idle = [...last].filter(
      ([id, date]) =>
        today.getTime() - date.getTime() >= 210 * DAY &&
        present.some(([a]) => a.personId === id && a.person.status === "ACTIVE"),
    );
    expect(idle).toHaveLength(1);
    const gone = present.filter(([a]) => a.person.status === "LEFT");
    expect(gone).toHaveLength(1);
    // Within the last 12 months, so that she is in the figures.
    expect(gone[0]?.[1].date.getTime()).toBeGreaterThanOrEqual(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11, 1),
    );
  });

  it("counts them in the report, the same after a second run", () => {
    // `firstCounts` is compared with a second run by the idempotence test above.
    expect(firstCounts.missions).toBe(18);
    expect(firstCounts.mission_attendances).toBeGreaterThan(8);
  });
});

describe("seed: journal", () => {
  it("has three comments by two authors on an active person, one taken off, and one on a candidate", async () => {
    const comments = await db.personComment.findMany({
      orderBy: { id: "asc" },
      include: { person: { select: { status: true } } },
    });
    expect(comments).toHaveLength(4);
    expect(comments.every((c) => c.id.startsWith("seed_pc_"))).toBe(true);
    expect(comments.every((c) => c.createdAt <= today)).toBe(true);
    const active = comments.filter((c) => c.person.status === "ACTIVE");
    expect(active).toHaveLength(3);
    expect(new Set(active.map((c) => c.personId)).size).toBe(1);
    expect(new Set(active.map((c) => c.authorId)).size).toBe(2);
    expect(active.filter((c) => c.archivedAt !== null)).toHaveLength(1);
    const others = comments.filter((c) => c.person.status !== "ACTIVE");
    expect(others.map((c) => [c.person.status, c.archivedAt])).toEqual([["CANDIDATE", null]]);
    // Compared with a second run by the idempotence test above.
    expect(firstCounts.person_comments).toBe(4);
  });
});

describe("seed: trainees", () => {
  it("has one person per situation, and the page gives each her next step", async () => {
    const actor = await loadActor(db, "seed_user_topaze");
    if (!actor) throw new Error("no actor");
    const { rows, counts, withdrawn } = await traineeBoard(db, actor, {}, today);
    const keys = new Map(
      (await db.traineeTrack.findMany()).map((t) => [t.personId, t.id.replace("seed_tt_", "")]),
    );
    const byKey: Record<string, unknown> = Object.fromEntries(
      rows.map((r) => [
        keys.get(r.personId) ?? "?",
        [r.steps.next, missingNames(r.steps.missing).join(", "), r.steps.pse.state],
      ]),
    );
    expect(byKey).toEqual({
      start: ["MODULE", "CRB, GQS, TCAU, TCAS, matériel, poste de secours", "MISSING"],
      modules: ["GEAR", "matériel, poste de secours", "MISSING"],
      gear: ["VIEW", "matériel, poste de secours", "MISSING"],
      post: ["VIEW", "poste de secours", "MISSING"],
      ready: ["PSE", "", "MISSING"],
      to_check: ["MODULE", "TCAS", "REGISTERED"],
    });
    expect(counts).toEqual({ MODULES: 2, GEAR: 2, POST: 0, PSE: 2 });
    expect(withdrawn).toBe(0);
  });

  it("keeps one ended track, of somebody whose PSE is valid, and no new person", async () => {
    const ended = await db.traineeTrack.findMany({ where: { endedOn: { not: null } } });
    expect(ended).toMatchObject([{ id: "seed_tt_ended", endReason: "PSE_OBTAINED" }]);
    expect(firstCounts.trainee_tracks).toBe(7);
    const tracked = await db.person.findMany({
      where: { traineeTracks: { some: {} } },
      include: { traineeTracks: true },
    });
    for (const p of tracked) {
      expect(p.status).toBe("ACTIVE");
      for (const t of p.traineeTracks)
        expect(t.startedOn.getTime(), t.id).toBeGreaterThanOrEqual(p.entryDate?.getTime() ?? 0);
    }
  });
});
