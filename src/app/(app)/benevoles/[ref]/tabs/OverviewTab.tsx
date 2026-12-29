import Link from "next/link";
import { ALERT_RULES } from "@/server/alerts/rules";
import { getDb } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { alertsFor } from "@/server/services/alerts";
import type { PersonHeader } from "@/server/services/personProfile";
import { PersonTodos } from "../PersonTodos";
import { Section } from "../parts";

/** « Aperçu »: what to handle (her alerts), then the tasks linked to her. */
export async function OverviewTab({
  actor,
  header,
  day,
}: {
  actor: Actor;
  header: PersonHeader;
  day: Date;
}) {
  const { person } = header;
  const alerts = await alertsFor(getDb(), actor, { day, personIds: [person.id], scope: "all" });
  return (
    <div className="flex flex-col gap-6">
      <Section title="À traiter">
        {alerts.length === 0 ? (
          <p>Rien à traiter.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {alerts.map((alert) => (
              <li
                key={`${alert.code}-${alert.message}`}
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-semibold">{ALERT_RULES[alert.code].label}</span>
                  <span className="text-small">{alert.message}</span>
                </span>
                <Link
                  href={alert.href}
                  aria-label={`Voir : ${ALERT_RULES[alert.code].label}`}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-inner px-2 font-semibold underline underline-offset-4 focus-ring"
                >
                  Voir
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <PersonTodos actor={actor} personId={person.id} personRef={person.ref} />
    </div>
  );
}
