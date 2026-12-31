import { skillLabel } from "@/lib/skillLabel";
import type { MissionRole } from "@/generated/prisma/enums";
import { MISSION_ROLE_LABELS } from "@/lib/labels";
import type { DbOrTx } from "./db";
import { isAppointmentActive } from "./perimeter";
import { canDo, PSE_ON_NETWORK } from "./personGlance";
import { isValidState, trainingState } from "./qualification";

/**
 * The precise role of somebody at a mission: one of the things she can do on
 * that day (`canDo`), kept as a reference item beside « Bénévole » (ADR-100).
 */
export interface PreciseRole {
  /** `ReferenceItem.id`. */
  id: string;
  label: string;
}

interface Item {
  id: string;
  code: string;
  label: string;
}
/** Read with every line that shows a role. */
export const roleReferenceSelect = { id: true, code: true, label: true } as const;

/** « PSE en réseau » is no item of the list: it is kept as the ECG that makes it. */
const NETWORK_ITEM = "ECG";

export const preciseRole = ({ id, code, label }: Item): PreciseRole => ({
  id,
  label: code === NETWORK_ITEM ? PSE_ON_NETWORK.label : skillLabel(code, label),
});

/** « PSE », « CI », otherwise « Bénévole » or « Stagiaire ». */
export const missionRoleLabel = (line: { role: MissionRole; roleReference: Item | null }) =>
  line.roleReference ? preciseRole(line.roleReference).label : MISSION_ROLE_LABELS[line.role];

/** The role put by default (ADR-102): the PSE, for those of these people who can do it on `day`. */
export async function defaultRolesOn(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
): Promise<Map<string, string>> {
  const pse = await db.referenceItem.findUnique({ where: { code: "PSE" }, select: { id: true } });
  if (!pse) return new Map();
  const roles = await preciseRolesOn(db, personIds, day);
  return new Map(
    personIds.filter((id) => roles.get(id)?.some((r) => r.id === pse.id)).map((id) => [id, pse.id]),
  );
}

/** What each of these people can do on `day`, by person. Codes no longer used are not offered. */
export async function preciseRolesOn(
  db: DbOrTx,
  personIds: readonly string[],
  day: Date,
): Promise<Map<string, PreciseRole[]>> {
  const mine = { personId: { in: [...personIds] }, cancelledAt: null, reference: { active: true } };
  const reference = { select: { ...roleReferenceSelect, sortOrder: true } };
  const [records, appointments] = await Promise.all([
    db.trainingRecord.findMany({
      // Obtained by that day; without a date, it counts, as everywhere.
      where: { ...mine, result: "PASSED", OR: [{ date: null }, { date: { lte: day } }] },
      select: {
        personId: true,
        result: true,
        date: true,
        expiresAt: true,
        cancelledAt: true,
        reference,
      },
    }),
    db.appointment.findMany({
      where: mine,
      select: { personId: true, startDate: true, endDate: true, cancelledAt: true, reference },
    }),
  ]);
  const items = (rows: { reference: Item & { sortOrder: number } }[]) =>
    [...new Map(rows.map((r) => [r.reference.id, r.reference])).values()].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code),
    );
  const recordsOf = Map.groupBy(records, (r) => r.personId);
  const jobsOf = Map.groupBy(appointments, (a) => a.personId);
  return new Map(
    personIds.map((personId) => {
      const own = recordsOf.get(personId) ?? [];
      const trainings = items(own).filter((item) =>
        isValidState(
          trainingState(
            own.filter((r) => r.reference.id === item.id),
            day,
            0,
          ).status,
        ),
      );
      const functions = items(
        (jobsOf.get(personId) ?? []).filter((a) =>
          isAppointmentActive({ ...a, perimeters: [] }, day),
        ),
      );
      const byCode = new Map([...trainings, ...functions].map((i) => [i.code, i]));
      const roles = canDo(trainings, functions).flatMap(({ code }) => {
        const item = byCode.get(code === PSE_ON_NETWORK.code ? NETWORK_ITEM : code);
        return item ? [preciseRole(item)] : [];
      });
      return [personId, roles] as const;
    }),
  );
}
