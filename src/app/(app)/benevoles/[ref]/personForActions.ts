import { personDisplayName } from "@/components/person/PersonName";
import { isoDay } from "@/lib/todos";
import type { PersonHeader } from "@/server/services/personProfile";
import type { PersonForActions } from "./PersonActions";

/** What the forms of the page need to know about the person: no sensitive field. */
export function personForActions({
  person,
  legacyImport,
  pauseUntil,
}: PersonHeader): PersonForActions {
  return {
    id: person.id,
    ref: person.ref,
    name: personDisplayName(person),
    status: person.status,
    nivol: person.nivol,
    legacyImport,
    pauseUntil: pauseUntil && isoDay(pauseUntil),
    identity: {
      civility: person.civility,
      firstName: person.firstName,
      lastName: person.lastName,
      birthName: person.birthName,
      usageName: person.usageName,
      email: person.email,
      phone: person.phone,
      proEmail: person.proEmail,
      proPhone: person.proPhone,
      profession: person.profession,
      sector: person.sector,
      company: person.company,
      notes: person.notes,
      greetingOptOut: person.greetingOptOut,
    },
  };
}
