# Lot 4: Missions et présences. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps are checkboxes, tests first.
> **Goal:** any responsible can note a mission (poste, réseau, urgence, autre), register people, and confirm who came, from a phone.
> **Architecture:** two new tables, one pure module (`src/lib/missions.ts`), one service (`src/server/services/missions.ts`), thin actions, five pages under `/benevoles/missions`. `trainings.ts` is the model for the service.
> **Spec:** `docs/superpowers/specs/2026-12-29-refonte-binivol-design.md`, § 3 Bénévoles, § 5 decision 4, § 8 Pages / Données / Droits / Ce qui ne doit pas casser, § 9. Mockups: `MissionsTel` and `MissionAjout` (not in this branch; in `/Users/leandreparis/Documents/Binivol/docs/maquettes/`).

## Global Constraints

- Start from `feat/refonte-lot-2` once merged. Lot 2 constraints still apply: one right for all, no profile test outside `src/server/policy/`, audit and access logs lose nothing.
- Production holds real people. Tests, seed and captures use fictional data only.
- Every write goes through `withAudit()`. No physical deletion, except by the GDPR purge.
- Texts: French, « tu », short sentences, no « · » or « → », no « profil », no « action sociale », « solidarité » or « maraude ». A state always has a word. Targets of 44 px, inputs of 16 px.
- Out: statistics (lot 9), « Activité » tab (lot 5), trainee pathway (lot 6), « Ma liste » and reminders (lot 8), « Dernière mission » in the directory (lot 7), history import, CSV export. No service function is written for them here.

## Business rules (single source for all tasks)

1. **Default state.** Date before today (Paris): the people added are `PRESENT` (« Qui était là ? »). Today or later: `REGISTERED` (« Qui est inscrit ? »).
2. **Confirming** (`PRESENT`, `ABSENT`) is possible from the day of the mission, never before.
3. **Status**, computed, never stored: `CANCELLED`; `TO_CONFIRM` (date ≤ today and at least one `REGISTERED`); `UPCOMING` (date > today, or today with nobody on the list); otherwise `DONE`.
4. **Who can be added:** not archived, not `CANDIDATE`; a person who left only if `leftAt` ≥ the mission date.
5. **One line per person per mission**, enforced by the database. Taking someone off sets `removedAt`; adding them again revives the same line (default state, role `VOLUNTEER`, no own hours).
6. **Hours:** `minutes` is saved as null when it equals the mission duration, and is always null unless `PRESENT`. Changing the duration later leaves own hours as they are.
7. A cancelled mission is read-only. Its lines are kept and count nowhere. A cancellation needs a reason.
8. Any later reader must ignore lines with `removedAt` and cancelled missions (write it in `docs/data-model.md`).

## Files shared with lots 3 and 10

| File                                                                                                    | Edit here (task)                                                                                    | Conflict risk |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------- |
| `prisma/schema.prisma`                                                                                  | block « Missions » at the end, one relation line at the end of `Person` (1)                         | low           |
| `prisma/migrations/`                                                                                    | `20261230100000_missions` only; if another lot merges a later one first, rename before any push (1) | order         |
| `src/test/db/migrations.db.test.ts`                                                                     | table count 46 → 48 (1); add up if another lot adds tables                                          | certain if so |
| `src/lib/actions.ts`, `policy/matrix.ts`, `docs/permissions.md`                                         | one line each; the doc is regenerated, never merged by hand (1)                                     | low           |
| `src/lib/labels.ts`                                                                                     | three label maps after `FOLLOW_UP_KIND_LABELS`, their `ENUM_LABELS` entries, one action label (1)   | low           |
| `prisma/seed/index.ts`                                                                                  | one import, one call, two lines in `countRows`; the data is in a new file (1)                       | low           |
| `src/server/services/{gdprExport,purge}.ts`                                                             | one block each (1); lot 10 may touch the dossier part                                               | low           |
| `src/components/layout/sections.ts` and its test, `docs/design-system.md`                               | one tab line (3); lot 3 edits the Formations lines                                                  | low           |
| `src/components/ui/SectionTabs.tsx`                                                                     | longest match (3); **lot 3 needs the same fix** for `/formations/a-inscrire`: first merged wins     | real          |
| `e2e/a11y-pages.spec.ts`, `scripts/captures/captures.spec.ts`, `CLAUDE.md`, `docs/{data-model,rgpd}.md` | a few lines (1, 5)                                                                                  | low           |

Not touched: `trainings.ts`, `trainingForms.ts`, `/formations/**`, `/dossier*`, `errors.ts`, `audit.ts`, `status.ts`, `binivol_share`.

## Order and parallelism

Task 1, then task 2. Then **tasks 3, 4 and 5 in parallel**: their files are disjoint and each uses only what task 2 exports. The last step of task 5 (e2e) runs after 3 and 4 are merged.

### Task 1: Tables, right, GDPR and seed. **Sensitive** (database, rights, personal data)

**Files:** the task 1 rows above. Create `prisma/migrations/20261230100000_missions/migration.sql`, `prisma/seed/missions.ts`, `src/server/__tests__/missionConstraints.db.test.ts`. Modify `src/test/db/{factories,binivolShare.db.test}.ts`, `can.test.ts`, `purge.db.test.ts`, `gdprExport.db.test.ts`, `seed.db.test.ts`.
**Interfaces:** action `mission.manage` = `everyone("none")`, label « Gérer les missions et les présences ». Factory `makeMission(db, data?)`.

```prisma
enum MissionType { POSTE RESEAU URGENCE AUTRE }      // Poste, Réseau, Urgence, Autre
enum MissionAttendanceState { REGISTERED PRESENT ABSENT } // Inscrit, Présent, Absent
enum MissionRole { VOLUNTEER TRAINEE }               // Bénévole, Stagiaire
model Mission {
  id              String      @id @default(cuid(2))
  type            MissionType
  name            String
  date            DateTime    @db.Date
  startTime       String?     @map("start_time") // "HH:MM", Paris
  durationMinutes Int         @map("duration_minutes")
  place           String?
  // cancelledAt, cancelledById, cancelReason, createdAt, updatedAt, createdById, updatedById:
  // copied as they are from TrainingSession
  attendances     MissionAttendance[]
  @@index([date])
  @@map("missions")
}
model MissionAttendance {
  id          String                 @id @default(cuid(2))
  missionId   String                 @map("mission_id")
  personId    String                 @map("person_id")
  state       MissionAttendanceState @default(REGISTERED)
  role        MissionRole            @default(VOLUNTEER)
  minutes     Int?                   // own duration, only when it differs
  removedAt   DateTime?              @map("removed_at") @db.Timestamptz(3)
  removedById String?                @map("removed_by_id")
  // createdAt, updatedAt, createdById, updatedById: same
  mission     Mission @relation(fields: [missionId], references: [id], onDelete: Restrict)
  person      Person  @relation(fields: [personId], references: [id], onDelete: Cascade)
  @@unique([missionId, personId])
  @@index([personId])
  @@map("mission_attendances")
}
```

- [ ] **Constraint tests, red:** two lines for the same person and mission are refused, even when the first is removed; blank name, `25:00`, duration 0 or 10 081, `minutes` on a `REGISTERED` line, and a cancellation without reason or author are refused; deleting a person deletes her lines and keeps the mission.
- [ ] **Migration** with `--create-only`, reread, then the hand-written CHECKs: `missions_name_length` (1 to 120, trimmed), `missions_place_length` (≤ 120), `missions_start_time_format` (`^([01][0-9]|2[0-3]):[0-5][0-9]$`), `missions_duration_range` (1 to 10 080), `missions_cancelled_complete` (date, author and reason all null or all set), `mission_attendances_minutes` (null, or `PRESENT` and 1 to 10 080), `mission_attendances_removed_complete`.
- [ ] **Right:** `can.test.ts` covers `mission.manage` by its loop on all actions: allowed for every account, even without a function. Run `pnpm docs:permissions`.
- [ ] **Purge:** `footprint()` adds the `missionAttendance` ids. Test: person with a present and a removed line, created through `withAudit`; after `purgePeople`, nothing in `remaining()`, no `audit_logs` row holds her id in `entity_id`, `old_value` or `new_value`, and the mission and the other lines are intact.
- [ ] **GDPR export:** key `missions` in `donnees.json` (`type`, `nom`, `date`, `debut`, `duree_minutes`, `lieu`, `etat`, `role`, `minutes_de_la_personne`, `mission_annulee`, `retiree_le`) and a « Missions » section in the PDF. Removed lines and cancelled missions are included. Test: her mission is there, no other participant is named, « Aucune donnée. » without missions.
- [ ] **Seed** (`seedMissions(tx, { today, personIds })`): stable ids `seed_ms_*` and `seed_ma_*`, no `faker` call (it would shift the other data): 2 upcoming, 1 to confirm, 4 past (one per type), 1 cancelled, one `TRAINEE` on a poste, one line with its own hours. Tests: idempotent, only `ACTIVE` people.
- [ ] `binivolShare.db.test.ts`: `binivol_share_reader` cannot read `missions`; the views are unchanged. Update `docs/data-model.md` and `docs/rgpd.md`.
- [ ] **Commit** `feat(missions): add missions and attendance with their right, export and purge`

### Task 2: Rules, service and actions. **Sensitive** (writes on people, audit)

**Files:** create `src/lib/missions.ts`, `src/lib/__tests__/missions.test.ts`, `src/server/services/missions.ts`, `src/server/services/__tests__/missions.db.test.ts`, `src/app/(app)/benevoles/missions/actions.ts`.

```ts
// src/lib/missions.ts, pure and client-safe
type MissionStatus = "CANCELLED" | "UPCOMING" | "TO_CONFIRM" | "DONE";
missionStatus(m: { date: Date; cancelledAt: Date | null; registered: number; present: number; absent: number }, today: Date): MissionStatus;
defaultAttendanceState(date: Date, today: Date): "REGISTERED" | "PRESENT";
canJoinMission(p: { status: PersonStatus; archived: boolean; leftAt: Date | null }, date: Date): boolean;
parseDuration(raw: string): number | null; // "8", "8 h", "8,5", "1 h 30", "1h30", "45 min"
formatDuration(minutes: number): string;   // "8 h", "1 h 30", "45 min"
// Zod: missionSchema, createMissionSchema (+ personIds, max 100), updateMissionSchema (+ missionId),
// cancelMissionSchema, registerSchema, attendanceSchema (max 200 lines), removeSchema
// src/server/services/missions.ts (each starts with authorize(actor, "mission.manage"); last argument today = toParisDay())
interface MissionInput { type: MissionType; name: string; date: Date; startTime: string | null; durationMinutes: number; place: string | null }
interface MissionRow extends MissionInput { id: string; status: MissionStatus; registered: number; present: number; absent: number; cancelReason: string | null }
interface AttendanceLine { id: string; ref: string; name: string; personStatus: PersonStatus; archived: boolean; state: MissionAttendanceState; role: MissionRole; minutes: number | null }
interface MissionDetail extends MissionRow { lines: AttendanceLine[] } // live lines, by last name
interface MissionCandidate { id: string; ref: string; firstName: string; lastName: string; status: PersonStatus; leftAt: Date | null }
interface AttendanceChange { attendanceId: string; from: MissionAttendanceState; state: MissionAttendanceState; role: MissionRole; minutes: number | null }

listMissions(db: DbOrTx, actor: Actor, q: { type: MissionType | null; pastLimit: number }, today?: Date): Promise<{ toConfirm: MissionRow[]; upcoming: MissionRow[]; past: MissionRow[]; morePast: boolean }>;
missionDetail(db: DbOrTx, actor: Actor, missionId: string, today?: Date): Promise<MissionDetail | null>;
missionCandidates(db: DbOrTx, actor: Actor, q: { missionId?: string }): Promise<MissionCandidate[]>; // without those already on the list
createMission(db: Db, actor: Actor, input: MissionInput & { personIds: string[] }, today?: Date): Promise<string>;
updateMission(db: Db, actor: Actor, input: MissionInput & { missionId: string }, today?: Date): Promise<void>;
cancelMission(db: Db, actor: Actor, input: { missionId: string; reason: string }): Promise<void>;
registerPeople(db: Db, actor: Actor, input: { missionId: string; personIds: string[] }, today?: Date): Promise<number>;
saveAttendance(db: Db, actor: Actor, input: { missionId: string; lines: AttendanceChange[] }, today?: Date): Promise<number>;
removeFromMission(db: Db, actor: Actor, input: { missionId: string; attendanceId: string }): Promise<void>;
```

Actions, all `defineAction({ action: "mission.manage" })`, then `revalidatePath("/benevoles/missions", "layout")`: `createMissionAction` (returns `{ id }`), `updateMissionAction`, `cancelMissionAction`, `registerPeopleAction`, `saveAttendanceAction` (returns `{ saved }`), `removeFromMissionAction`.

- [ ] **Pure tests:** rules 1, 3, 4 on yesterday, today, tomorrow; durations, including « 0 », « abc » and « 200 h » refused with « Durée invalide. Exemple : 8 h ou 1 h 30. »; 31/02 refused, not moved to March; year outside 2020 to 2100: « Vérifie l'année. »
- [ ] **Locking:** each write on an existing mission first locks its row (`SELECT … FOR UPDATE`), then rereads it. Test: two simultaneous `registerPeople` of the same person leave one line and no raw database error.
- [ ] **Database tests:** past creation gives `PRESENT`, tomorrow gives `REGISTERED`; a candidate, an archived or unknown person cancels the whole entry (« Cette personne ne peut pas être ajoutée à cette mission. »); hours equal to the duration are stored as null; add again after removal reuses the same id; every write leaves its audit lines with the author; an account without a function does everything.
- [ ] **Refusals:** confirming before the day (« Tu pourras confirmer les présences le jour de la mission. »); moving a mission with confirmed lines to a future date (« Des présences sont déjà confirmées. Choisis une date passée ou aujourd'hui. »); any write on a cancelled mission (« Cette mission est annulée. »); a line of another mission.
- [ ] **Two responsibles at once:** a line whose state is neither `from` nor the wanted state, or which was removed, refuses the whole save: « La liste a changé. Recharge la page. » The same save sent twice succeeds and writes no second audit line.
- [ ] **Reading:** counts ignore removed lines; `past` is limited but `toConfirm` never is; a fixed number of queries. `missionCandidates` filters with `visibleSql(actor, "person.directory.read", ctx)`, and `registerPeople` and `createMission` call `authorize` on each person with the same action. No sensitive table is read.
- [ ] **Commit** `feat(missions): add the service and actions for missions and attendance`

### Task 3: List and tab. Not sensitive

**Files** (tasks 3 to 5: under `src/app/(app)/`): create `benevoles/missions/{page,MissionList}.tsx`, `__tests__/MissionList.test.tsx`. Modify `sections.ts` and `sections.test.ts`, `SectionTabs.tsx` and its test, `docs/design-system.md` (tab table).

- [ ] **One current tab.** Today `/benevoles/missions` would light both « Annuaire » and « Missions », because `/benevoles` matches by prefix. `SectionTabs` marks only the longest matching `href`. Tests: `/benevoles/missions/x` gives « Missions » alone; `/benevoles/P-00001` still gives « Annuaire ».
- [ ] **Tab** `{ href: "/benevoles/missions", label: "Missions", access: "mission.manage" }`, last of Bénévoles.
- [ ] **Page:** title « Bénévoles », subtitle « Postes, réseaux, urgences et autres missions. », button « Ajouter une mission » to `/benevoles/missions/nouvelle`. Filters as links (`?type=poste|reseau|urgence|autre`): « Tout », « Postes », « Réseaux », « Urgences », « Autres »; an unknown value means « Tout ».
- [ ] **Sections** « À confirmer » (hidden when empty), « À venir » (nearest first), « Passées » (latest first, 50, then « Voir plus » with `?passees=100`). Row: name as a link, « Samedi 24/10/2026, 8 h, Parc », then a word: « 4 inscrits », « Présences à confirmer » with a button « Confirmer » (accessible name with the mission), « 3 présents », « Aucun présent », « Annulée ».
- [ ] **Empty states:** « Aucune mission pour l'instant. » with « Ajoute la première. »; with a filter: « Aucune mission de ce type. »
- [ ] **Tests:** each status shows its word; singular and plural; a cancelled mission has no « Confirmer ».
- [ ] **Commit** `feat(missions): list missions under Bénévoles`

### Task 4: Create, edit, register. Not sensitive

**Files:** create `benevoles/missions/{MissionForm,PeoplePicker}.tsx`, `nouvelle/page.tsx`, `[id]/modifier/page.tsx`, `[id]/inscrire/page.tsx`, `__tests__/{MissionForm,PeoplePicker}.test.tsx`.

- [ ] **`MissionForm`** (`{ mission?: MissionRow; people?: MissionCandidate[]; today: string }`): four type buttons (« Poste » chosen), « Nom » (« Quelle mission ? » for Autre), « Date », « Heure de début (facultatif) », « Durée » (hint « Exemple : 8 h »), « Lieu (facultatif) ». Under the name: « Ne mets pas de nom de personne ici. » Buttons « Enregistrer la mission » and « Enregistrer les changements ». After saving, open the mission.
- [ ] **`PeoplePicker`** (`{ people; date: Date | null; selected: ReadonlySet<string>; onChange }`): search « Chercher par nom » without accents, `Checkbox` rows with the status in words when not active, « 4 personnes choisies ». The choice survives a new search. When the date changes, people who can no longer join are taken out, and a message says so.
- [ ] **Title** follows the date (rule 1): « Qui était là ? » or « Qui est inscrit ? ». Nobody chosen is allowed.
- [ ] **`/inscrire`:** title « Ajouter des personnes », button « Ajouter 2 personnes », disabled at zero. Everybody is already there: « Tout le monde est déjà sur la liste. »
- [ ] **Guards:** `requirePageAccess("mission.manage")`; an unknown id gives a 404; a cancelled mission sends `/modifier` and `/inscrire` back to its page.
- [ ] **Tests:** field errors are linked to their fields; typed values stay after an error; the title changes with the date; double click sends once.
- [ ] **Commit** `feat(missions): create and edit a mission and add people`

### Task 5: Mission page and quick confirmation. **Sensitive** (records who was present)

**Files:** create `benevoles/missions/[id]/{page,AttendanceForm,CancelMission}.tsx`, `[id]/__tests__/AttendanceForm.test.tsx`, `e2e/missions.spec.ts`. Modify `a11y-pages.spec.ts`, `captures.spec.ts`, `playwright.config.ts` (`missions` in the two « late » desktop lists and `chromium-mobile-late`, and ignored by the two main projects), `CLAUDE.md` (one line).

- [ ] **Page:** back link « Missions », name, type, date, duration, place, status word; « Modifier », « Ajouter des personnes », « Annuler la mission ». Names link to the person page. A person who left or is archived keeps the line, with the status in words. Nobody: « Personne sur la liste. »
- [ ] **`AttendanceForm`**, from the day of the mission: one row per person with « Présent » and « Absent » (radio group named after the person, 44 px). Registered people start on « Présent », only on screen: nothing is recorded before the button. One button at the bottom, above the floating menu: « Confirmer : 3 présents, 1 absent ». Then « Présences enregistrées. »
- [ ] **« Heures ou rôle »** opens on the row: « Rôle » (Bénévole, Stagiaire), « Heures » (empty = duration of the mission, only for a present person), « Retirer de la liste » with « Retirer Prénom Nom de cette mission ? ». Before the day, only the role can change and the button says « Enregistrer ».
- [ ] **`CancelMission`:** « Les présences ne compteront plus. Tu ne pourras pas revenir en arrière. », « Motif » required, button « Annuler la mission ».
- [ ] **Component tests:** two taps confirm a full list with one absent; the button counts follow; an error keeps the choices; the `from` value sent is the one loaded.
- [ ] **e2e, after 3 and 4 are merged**, at 390 px and on desktop, serial, with missions created by the test: create for tomorrow with two people, no « Présent » offered; create for yesterday, people are present; create for today with three people, confirm them, reload, « 3 présents »; cancel. axe and no horizontal scroll on the five pages. `a11y-pages` fills `/benevoles/missions/[id]` with a seeded upcoming mission. Captures: list, new mission, confirmation.
- [ ] **Commit** `feat(missions): confirm attendance from a phone`

## Migration

- Additive only: three enum types, two tables, their indexes, keys and CHECKs. No existing table is altered or rewritten; the foreign key to `persons` takes a short lock. `binivol_share` is untouched and its reader gets no right.
- The old version keeps serving: it never reads the new tables. Order: dated backup, `pnpm db:deploy`, then the new image. Production is real data, so ask the user for agreement that day.
- **Rollback:** go back to the old image and leave the tables. The old version would still delete a purged person's lines (cascade in the database) but would not anonymise their audit entries, and its GDPR export would omit missions: no purge and no export until the new version is back.
- Tests: `migrations.db.test.ts` (48 tables, same functions and triggers), `missionConstraints.db.test.ts`, and `prisma migrate diff` shows no drift.

## Review Focus

1. No path records a presence before the mission day, on a cancelled mission, or for a candidate.
2. Removed lines and cancelled missions are left out of every count, but are in the GDPR export and the purge.
3. After a purge, no audit entry still holds the person's id, including inside `new_value`.
4. Two responsibles confirming or adding at the same time: one line per person, no silent overwrite.
5. On a phone: one current tab, the confirm button never under the menu, a mission confirmed in a few taps.

## Decisions for the user

1. **Roles on a mission.** The spec names only « stagiaire ». Recommended: « Bénévole » and « Stagiaire » only. A role such as « Chef de poste » can be added later without risk.
2. **Candidates.** Can someone without a NIVOL be put on a mission? Recommended: no, only once they are a volunteer or trainee.
