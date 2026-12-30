"use client";

import { useState, useTransition } from "react";
import { ContactValue } from "@/components/person/ContactButtons";
import { guarded } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { formatLongDate } from "@/lib/dates";
import { CIVILITY_LABELS } from "@/lib/labels";
import type { EmergencyContactView } from "@/server/sensitive";
import { revealEmergencyContactsAction } from "./actions";
import { Section } from "./parts";

/** « Mme Anne Exemple ». */
export const contactName = (
  contact: Pick<EmergencyContactView, "civility" | "firstName" | "lastName">,
) =>
  [contact.civility && CIVILITY_LABELS[contact.civility], contact.firstName, contact.lastName]
    .filter(Boolean)
    .join(" ");

function Contact({ contact }: { contact: EmergencyContactView }) {
  const { relationship, phone1, phone2, email } = contact;
  const lines = [
    ["phone", "Téléphone", phone1],
    ["phone", phone1 ? "Autre téléphone" : "Téléphone", phone2],
    ["email", "E-mail", email],
  ] as const;
  return (
    <li className="flex flex-col gap-3 py-3">
      <h3 className="font-semibold wrap-anywhere">
        {[contactName(contact), relationship].filter(Boolean).join(", ")}
      </h3>
      {!phone1 && !phone2 && <p>Aucun numéro noté.</p>}
      {(phone1 ?? phone2 ?? email) && (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {lines.map(
            ([kind, label, value], i) =>
              value && <ContactValue key={i} kind={kind} label={label} value={value} />,
          )}
        </dl>
      )}
    </li>
  );
}

/**
 * « Personne à prévenir »: only the emergency contacts, to call in one tap.
 * Nothing is in the page as rendered by the server. « Afficher » reads them
 * (`person.sensitive.read`, one line in the access log); « Masquer » forgets
 * them, so showing them again is another consultation. `erasedAt`: erased once
 * the NIVOL was added (ADR-093), nothing is left to read.
 */
export function EmergencyContacts({
  personId,
  erasedAt,
}: {
  personId: string;
  erasedAt: Date | null;
}) {
  const [contacts, setContacts] = useState<EmergencyContactView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const reveal = () => {
    startTransition(async () => {
      const result = await guarded(
        () => revealEmergencyContactsAction({ personId }),
        "Connexion perdue. Réessaie.",
      );
      setContacts(result.ok ? result.data : null);
      setError(result.ok ? null : result.error);
    });
  };

  if (erasedAt)
    return (
      <Section title="Personne à prévenir">
        <p>Personnes à prévenir effacées le {formatLongDate(erasedAt)}. Regarde dans Gaia.</p>
      </Section>
    );

  return (
    <Section title="Personne à prévenir">
      <div className="flex flex-col gap-3">
        <p>À afficher seulement en cas de besoin. Chaque consultation est enregistrée.</p>
        <div aria-live="polite">
          {contacts?.length === 0 && <p>Aucune personne à prévenir n&apos;est notée.</p>}
          {contacts && contacts.length > 0 && (
            <ul className="flex flex-col divide-y divide-line border-y border-line">
              {contacts.map((contact) => (
                <Contact key={contact.id} contact={contact} />
              ))}
            </ul>
          )}
        </div>
        {error && (
          <p role="alert" className="text-small font-medium text-danger-ink">
            {error}
          </p>
        )}
        {/* One button for both, never disabled: it keeps the focus. */}
        <Button
          variant="soft"
          loading={pending}
          disabled={false}
          className="sm:self-start"
          aria-label={`${contacts ? "Masquer" : "Afficher"} la personne à prévenir`}
          onClick={() => {
            if (pending) return;
            if (contacts) setContacts(null);
            else reveal();
          }}
        >
          {contacts ? "Masquer" : "Afficher"}
        </Button>
      </div>
    </Section>
  );
}
