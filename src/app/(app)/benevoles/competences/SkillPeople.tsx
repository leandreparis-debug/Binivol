"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { ContactButtons } from "@/components/person/ContactButtons";
import { CopyEmails } from "@/components/person/CopyEmails";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { formatDate } from "@/lib/dates";
import { directoryHref, parseDirectoryQuery } from "@/lib/directoryFilters";
import { personHref } from "@/lib/personTabs";
import type { Tone } from "@/lib/status";
import type { SkillPerson, SkillRow, SkillState } from "@/server/services/skills";
import { skillLinkId } from "./SkillList";

/** Below 1024 px there is no room beside the list. */
const NARROW = "(max-width: 1023.98px)";

function useNarrow(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(NARROW);
      media.addEventListener("change", changed);
      return () => {
        media.removeEventListener("change", changed);
      };
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

const TONES: Record<SkillState, Tone> = {
  EXPIRED: "danger",
  EXPIRING: "warn",
  PLANNED: "accent",
  PENDING: "neutral",
  VALID: "ok",
};

/** The state in words, then its date: [words, words before a date]. */
const WORDS: Record<SkillState, [string, string]> = {
  EXPIRED: ["Expiré", "Expiré depuis le"],
  EXPIRING: ["À recycler", "À recycler avant le"],
  PLANNED: ["Date prise", "Date prise le"],
  PENDING: ["Résultat à saisir", "Résultat à saisir depuis le"],
  VALID: ["Valide", "Valide jusqu'au"],
};
const FUNCTION_WORDS: [string, string] = ["En fonction", "En fonction depuis le"];

function stateWords(kind: SkillRow["kind"], { state, date }: SkillPerson): string {
  const [alone, dated] = kind === "FUNCTION" ? FUNCTION_WORDS : WORDS[state];
  return date ? `${dated} ${formatDate(date)}` : alone;
}

function countWords(able: number, all: number): string {
  if (able === 0) return "Personne ne peut le faire pour l'instant.";
  const people = able > 1 ? `${able} personnes peuvent` : "1 personne peut";
  return `${people} le faire${able < all ? `, sur ${all}` : ""}.`;
}

function People({ skill, people }: { skill: SkillRow; people: SkillPerson[] }) {
  const able = skill.valid + skill.expiring;
  const emails = people.flatMap((p) => (p.email ? [p.email] : []));
  const without = people.length - emails.length;
  return (
    <div className="flex flex-col gap-4">
      <p>{countWords(able, people.length)}</p>
      <div className="flex flex-col items-start gap-2">
        <div className="flex flex-wrap gap-2">
          <CopyEmails emails={emails} variant="primary" />
          {able > 0 && (
            <Button asChild variant="outline">
              <Link href={directoryHref(parseDirectoryQuery({ avec: skill.code }))}>
                Voir dans l&apos;annuaire
              </Link>
            </Button>
          )}
        </div>
        {without > 0 && (
          <p className="text-small">
            {without} {without > 1 ? "personnes" : "personne"} sans e-mail
          </p>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-line border-t border-line">
        {people.map((p) => (
          <li
            key={p.ref}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
          >
            <div className="flex min-w-0 flex-col items-start">
              <Link
                href={personHref(p.ref, "formations")}
                className="inline-flex min-h-11 items-center font-semibold wrap-anywhere text-ink underline-offset-4 focus-ring hover:underline"
              >
                {p.name}
              </Link>
              <Chip
                tone={TONES[p.state]}
                data-state={p.state}
                className="h-auto min-h-7 py-1 whitespace-normal"
              >
                {stateWords(skill.kind, p)}
              </Chip>
            </div>
            <ContactButtons name={p.name} phone={p.phone} email={p.email} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The people of the skill in the address (`?competence=`): beside the list on
 * a computer, in a dialog on a phone. The server renders the first form,
 * hidden on a narrow screen until the dialog takes over.
 */
export function SkillPeople({
  skill,
  name,
  people,
}: {
  skill: SkillRow;
  /** How the skill reads: the title. */
  name: string;
  people: SkillPerson[];
}) {
  const narrow = useNarrow();
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const label = skill.label === name ? undefined : skill.label;
  if (narrow) {
    return (
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) return;
          setOpen(false);
          router.replace("/benevoles/competences", { scroll: false });
        }}
      >
        <DialogContent
          title={name}
          description={label}
          onCloseAutoFocus={(event) => {
            // No trigger here: the focus goes back to the skill in the list.
            event.preventDefault();
            document.getElementById(skillLinkId(skill.code))?.focus();
          }}
        >
          <People skill={skill} people={people} />
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <section aria-labelledby="skill-people" className="sticky top-4 max-lg:hidden">
      {/* Always in view, wherever the skill is in the list. */}
      <Card className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
        <CardHeader className="flex-col gap-0">
          <CardTitle id="skill-people">{name}</CardTitle>
          {label && <p className="text-body text-ink">{label}</p>}
        </CardHeader>
        <CardContent>
          <People skill={skill} people={people} />
        </CardContent>
      </Card>
    </section>
  );
}
