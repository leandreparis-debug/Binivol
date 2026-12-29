import { BackLink } from "@/components/layout/BackLink";
import { ContactButtons, ContactValue } from "@/components/person/ContactButtons";
import { personDisplayName } from "@/components/person/PersonName";
import { Avatar } from "@/components/ui/Avatar";
import { Chip } from "@/components/ui/Chip";
import { StatusDot } from "@/components/ui/StatusDot";
import { formatAge, formatSeniority } from "@/lib/age";
import { formatDate, formatMonthYear } from "@/lib/dates";
import { LEFT_REASON_LABELS, PERIMETER_LABELS } from "@/lib/labels";
import { toVolunteerStatus } from "@/lib/status";
import type { PersonHeader as Header, ReducedHeader } from "@/server/services/personProfile";
import { ArchivedBanner } from "./ArchivedBanner";
import { Mono } from "./parts";

/** The neutral chip has the colour of the panel: white there. */
const ON_PANEL = "lg:bg-white";

function sinceWhen({ status, entryDate, leftAt }: Header["person"]): string {
  if (status === "CANDIDATE") return "Candidature en cours";
  if (status === "LEFT") {
    return leftAt ? `Bénévole jusqu'en ${formatMonthYear(leftAt)}` : "Bénévolat terminé";
  }
  return entryDate
    ? `Bénévole depuis ${formatMonthYear(entryDate)}`
    : "Date d'entrée non renseignée";
}

/** Entry, seniority, departure and its reason, one line each. */
function Dates({ person, day }: { person: Header["person"]; day: Date }) {
  const { entryDate, leftAt, leftReason, status } = person;
  if (!entryDate && !leftAt) return null;
  // Seniority stops on the day of departure.
  const seniority = formatSeniority(entryDate, status === "LEFT" && leftAt ? leftAt : day);
  return (
    <div className="text-small text-ink">
      {entryDate && (
        <p>
          Entrée le {formatDate(entryDate)}
          {seniority && `, ${seniority} d'ancienneté`}
        </p>
      )}
      {leftAt && (
        <p>
          Départ le {formatDate(leftAt)}
          {leftReason && ` (${LEFT_REASON_LABELS[leftReason]})`}
        </p>
      )}
    </div>
  );
}

/**
 * Header of the person page, on every tab. On a phone, at the top of the page;
 * on a computer (`lg`), a pale green panel on the left with her contacts.
 * `children`: « Toutes les actions ».
 */
export function PersonHeader({
  header,
  day,
  children,
}: {
  header: Header;
  day: Date;
  children: React.ReactNode;
}) {
  const { person } = header;
  const name = personDisplayName(person);
  return (
    <header className="flex min-w-0 flex-col gap-3 lg:gap-4 lg:rounded-panel lg:bg-band lg:p-6">
      <Avatar
        aria-hidden="true"
        firstName={person.firstName}
        lastName={person.usageName ?? person.lastName}
        className="hidden size-[72px] text-title lg:inline-flex"
      />
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-title wrap-anywhere text-ink">{name}</h1>
        <p className="text-body text-ink">{sinceWhen(person)}</p>
        <Dates person={person} day={day} />
        <p className="text-small text-ink lg:hidden">
          <Mono>{person.ref}</Mono>,{" "}
          {person.nivol ? <Mono>{`NIVOL ${person.nivol}`}</Mono> : "sans NIVOL"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <StatusDot status={toVolunteerStatus(person.status)} className="font-semibold" />
        {header.age !== null && <Chip className={ON_PANEL}>{formatAge(header.age)}</Chip>}
        {header.minor && <Chip tone="warn">Mineur</Chip>}
        {person.isTrainer === true && <Chip tone="ink">Formateur</Chip>}
        {header.perimeters.map((p) => (
          <Chip key={p} className={ON_PANEL}>
            {PERIMETER_LABELS[p]}
          </Chip>
        ))}
      </div>
      {person.archivedAt && <ArchivedBanner since={person.archivedAt} />}
      <div className="flex flex-wrap gap-2 lg:flex-col">
        <ContactButtons name={name} phone={person.phone} email={person.email} />
        {children}
      </div>
      <dl className="hidden flex-col gap-3 lg:flex">
        {person.phone && <ContactValue kind="phone" label="Téléphone" value={person.phone} />}
        {person.email && <ContactValue kind="email" label="E-mail" value={person.email} />}
        <div className="flex flex-col gap-0.5">
          <dt className="text-small">NIVOL</dt>
          <dd className="font-semibold tabular-nums">{person.nivol ?? "Sans NIVOL"}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-small">Numéro de fiche</dt>
          <dd className="font-semibold tabular-nums">{person.ref}</dd>
        </div>
      </dl>
    </header>
  );
}

/** Header of the reduced page: directory fields, perimeters, trainer. */
export function ReducedPersonHeader({ header }: { header: ReducedHeader }) {
  const { person } = header;
  return (
    <header className="mb-6 flex flex-col gap-4">
      <BackLink href="/benevoles">Annuaire</BackLink>
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="text-title text-ink sm:text-display">{personDisplayName(person)}</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink-2">
          <Mono>{person.ref}</Mono>
          {person.nivol ? (
            <span>
              NIVOL <Mono>{person.nivol}</Mono>
            </span>
          ) : (
            <span className="text-muted">Sans NIVOL</span>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <StatusDot status={toVolunteerStatus(person.status)} />
          {person.isTrainer === true && <Chip tone="ink">Formateur</Chip>}
          {header.perimeters.map((p) => (
            <Chip key={p} className={ON_PANEL}>
              {PERIMETER_LABELS[p]}
            </Chip>
          ))}
        </div>
        <p className="text-small text-muted">Fiche réduite aux formations.</p>
      </div>
    </header>
  );
}
