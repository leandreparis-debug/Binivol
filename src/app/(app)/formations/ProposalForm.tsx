"use client";

import { useRef, useState } from "react";
import { CalendarPlus, ClipboardCopy, Mail, NotebookPen, Trash2 } from "lucide-react";
import { CopyEmails } from "@/components/person/CopyEmails";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { copyToClipboard } from "@/components/ui/CopyField";
import { Field, fieldErrorClasses, Input, Textarea } from "@/components/ui/Field";
import { PROPOSAL_DATES_MAX } from "@/lib/proposalForms";
import { noteProposalAction } from "./actions";
import { peopleText } from "./formTools";
import {
  proposalMailto,
  proposalMessage,
  type ProposalNeed,
  type ProposedDate,
} from "./proposalText";

export interface ProposalFormPerson extends ProposalNeed {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** « 31/12/2026 » */
  proposedAt: string | null;
}

interface Row extends ProposedDate {
  key: number;
}

const EMPTY: ProposedDate = { day: "", lastDay: "", startTime: "", endTime: "", place: "" };

/** What is wrong with a date; null when it can be proposed. */
function dateError({ day, lastDay }: ProposedDate, today: string): string | null {
  if (!day) return "Choisis le jour.";
  if (day < today) return "Cette date est passée.";
  return lastDay && lastDay < day ? "Le dernier jour est avant le premier." : null;
}

/** To whom, which dates, then the message: copied or opened, never sent from here. */
export function ProposalForm({
  referenceId,
  name,
  author,
  today,
  planned,
  people,
  known,
}: {
  referenceId: string;
  name: string;
  author: string;
  today: string;
  planned: number;
  people: ProposalFormPerson[];
  known: ProposedDate[];
}) {
  const reachable = people.filter((p) => p.email);
  const unreachable = people.filter((p) => !p.email);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [rows, setRows] = useState<Row[]>(() =>
    (known.length > 0 ? known.slice(0, PROPOSAL_DATES_MAX) : [EMPTY]).map((d, key) => ({
      ...d,
      key,
    })),
  );
  const nextKey = useRef(PROPOSAL_DATES_MAX);
  const [answerBy, setAnswerBy] = useState("");
  /** What was typed over the text written here, with that text. */
  const [typed, setTyped] = useState<{ subject: string; body: string; from: string } | null>(null);
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const [shown, setShown] = useState(false);
  const [notedFor, setNotedFor] = useState<string | null>(null);
  const { pending, feedback, run, reset } = useFormAction<{ noted: number }>();

  const chosen = reachable.filter((p) => !unticked.has(p.id));
  const emails = chosen.flatMap((p) => (p.email ? [p.email] : []));
  const written = proposalMessage({
    name,
    needs: chosen,
    dates: rows,
    answerBy,
    author,
    today: new Date(`${today}T00:00:00.000Z`),
  });
  const message = typed ?? written;
  const outdated = typed !== null && typed.from !== written.body;
  const text = `${message.subject}\n\n${message.body}`;
  const mail = proposalMailto(emails, message);

  const wrong =
    chosen.length === 0
      ? "Choisis au moins une personne."
      : rows.length === 0
        ? "Ajoute au moins une date."
        : rows.some((r) => dateError(r, today))
          ? "Vérifie les dates."
          : null;
  /** The same people and dates are not noted twice in a row. */
  const signature = JSON.stringify([chosen.map((p) => p.id), rows.map((r) => [r.day, r.lastDay])]);

  const change = (key: number, patch: Partial<ProposedDate>) => {
    setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    reset();
  };
  /** Runs only when nothing is missing; shows what is otherwise. */
  const ready = () => {
    setShown(true);
    return wrong === null;
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle as="h2">À qui</CardTitle>
          <p className="text-small text-ink-2">
            {`${peopleText(chosen.length)} choisie${chosen.length > 1 ? "s" : ""}`}
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {reachable.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => {
                setUnticked(chosen.length === 0 ? new Set() : new Set(reachable.map((p) => p.id)));
                reset();
              }}
            >
              {chosen.length === 0 ? "Tout cocher" : "Tout décocher"}
            </Button>
          )}
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {reachable.map((p) => (
              <li key={p.id}>
                <Checkbox
                  label={p.name}
                  hint={p.proposedAt ? `Dates déjà proposées le ${p.proposedAt}` : undefined}
                  checked={!unticked.has(p.id)}
                  onChange={(e) => {
                    const next = new Set(unticked);
                    if (e.target.checked) next.delete(p.id);
                    else next.add(p.id);
                    setUnticked(next);
                    reset();
                  }}
                />
              </li>
            ))}
          </ul>
          {unreachable.length > 0 && (
            <div className="rounded-inner bg-band px-4 py-3 text-small text-ink">
              <p className="font-semibold">Sans e-mail, à appeler</p>
              <ul>
                {unreachable.map((p) => (
                  <li key={p.id}>{`${p.name}, ${p.phone ?? "sans téléphone"}`}</li>
                ))}
              </ul>
            </div>
          )}
          {planned > 0 && (
            <p className="text-small text-ink-2">
              {`${peopleText(planned)} déjà inscrite${planned > 1 ? "s" : ""} à une date, pas dans cette liste.`}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Les dates</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ol className="flex flex-col divide-y divide-line">
            {rows.map((row, i) => {
              const nth = `date ${String(i + 1)}`;
              return (
                <li key={row.key} className="py-4 first:pt-0">
                  <fieldset className="grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1fr_8rem_8rem_1.4fr_auto] lg:items-start">
                    <legend className="sr-only">{`Date ${String(i + 1)}`}</legend>
                    <Field
                      label="Jour"
                      required
                      error={shown ? (dateError(row, today) ?? undefined) : undefined}
                    >
                      <Input
                        type="date"
                        min={today}
                        value={row.day}
                        onChange={(e) => {
                          change(row.key, { day: e.target.value });
                        }}
                      />
                    </Field>
                    <Field label="Dernier jour, si plusieurs">
                      <Input
                        type="date"
                        min={row.day || today}
                        value={row.lastDay}
                        onChange={(e) => {
                          change(row.key, { lastDay: e.target.value });
                        }}
                      />
                    </Field>
                    <Field label="Début">
                      <Input
                        type="time"
                        value={row.startTime}
                        onChange={(e) => {
                          change(row.key, { startTime: e.target.value });
                        }}
                      />
                    </Field>
                    <Field label="Fin">
                      <Input
                        type="time"
                        value={row.endTime}
                        onChange={(e) => {
                          change(row.key, { endTime: e.target.value });
                        }}
                      />
                    </Field>
                    <Field label="Lieu" className="col-span-2 lg:col-span-1">
                      <Input
                        value={row.place}
                        maxLength={120}
                        onChange={(e) => {
                          change(row.key, { place: e.target.value });
                        }}
                      />
                    </Field>
                    {rows.length > 1 && (
                      <Button
                        variant="ghost"
                        className="col-span-2 justify-self-start lg:col-span-1 lg:mt-6"
                        aria-label={`Retirer la ${nth}`}
                        leftIcon={<Trash2 aria-hidden="true" className="size-4" />}
                        onClick={() => {
                          setRows(rows.filter((r) => r.key !== row.key));
                          reset();
                        }}
                      >
                        Retirer
                      </Button>
                    )}
                  </fieldset>
                </li>
              );
            })}
          </ol>
          {rows.length < PROPOSAL_DATES_MAX && (
            <Button
              variant="outline"
              className="self-start"
              leftIcon={<CalendarPlus aria-hidden="true" className="size-4" />}
              onClick={() => {
                nextKey.current += 1;
                const last = rows.at(-1);
                // The hours and the place are often the same.
                const { startTime = "", endTime = "", place = "" } = last ?? {};
                setRows([...rows, { ...EMPTY, startTime, endTime, place, key: nextKey.current }]);
                reset();
              }}
            >
              Ajouter une date
            </Button>
          )}
          <Field label="Réponse avant le" className="max-w-xs">
            <Input
              type="date"
              min={today}
              value={answerBy}
              onChange={(e) => {
                setAnswerBy(e.target.value);
              }}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Le message</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field label="Objet">
            <Input
              value={message.subject}
              onChange={(e) => {
                setTyped({
                  subject: e.target.value,
                  body: message.body,
                  from: typed?.from ?? written.body,
                });
              }}
            />
          </Field>
          <Field label="Message">
            <Textarea
              rows={16}
              value={message.body}
              onChange={(e) => {
                setTyped({
                  subject: message.subject,
                  body: e.target.value,
                  from: typed?.from ?? written.body,
                });
              }}
            />
          </Field>
          {typed && (
            <div className="flex flex-wrap items-center gap-3">
              {outdated && (
                <p role="status" className="text-small text-ink">
                  Les personnes ou les dates ont changé depuis tes modifications. Vérifie le texte.
                </p>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setTyped(null);
                }}
              >
                Reprendre le texte de Binivole
              </Button>
            </div>
          )}
          {shown && wrong && (
            <p role="alert" className={fieldErrorClasses}>
              {wrong}
            </p>
          )}
          <div className="flex flex-wrap items-start gap-3">
            <Button
              leftIcon={<Mail aria-hidden="true" className="size-4" />}
              onClick={() => {
                if (!ready()) return;
                if (!mail.withPeople) void copyToClipboard(emails.join(";"));
                window.location.href = mail.href;
              }}
            >
              Ouvrir dans ma messagerie
            </Button>
            <Button
              variant="outline"
              leftIcon={<ClipboardCopy aria-hidden="true" className="size-4" />}
              onClick={() => {
                if (!ready()) return;
                void copyToClipboard(text).then((ok) => {
                  setCopied({ text, ok });
                });
              }}
            >
              Copier le message
            </Button>
            <CopyEmails emails={emails} />
          </div>
          <p role="status" className="text-small text-ink">
            {copied?.text === text &&
              (copied.ok
                ? "Message copié."
                : "La copie est bloquée ici. Sélectionne le texte à la main.")}
          </p>
          <p className="text-small text-ink-2">
            {mail.withPeople
              ? "Binivole n'envoie rien. Les adresses vont en copie cachée (Cci) : personne ne voit celles des autres."
              : "Binivole n'envoie rien. Il y a trop d'adresses pour les remplir : elles sont copiées, colle-les en copie cachée (Cci)."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Une fois envoyé</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-body text-ink">
            Le journal de chaque personne dira que ces dates lui ont été proposées. Elle n&apos;est
            pas inscrite pour autant.
          </p>
          <FormMessage feedback={feedback} />
          <Button
            variant="soft"
            className="self-start"
            loading={pending}
            disabled={notedFor === signature}
            leftIcon={<NotebookPen aria-hidden="true" className="size-4" />}
            onClick={() => {
              if (!ready()) return;
              run(
                () =>
                  noteProposalAction({
                    referenceId,
                    personIds: chosen.map((p) => p.id),
                    dates: rows.map((r) => ({ day: r.day, lastDay: r.lastDay || null })),
                  }),
                {
                  success: ({ noted }) => ({
                    tone: "ok",
                    text:
                      noted === 0
                        ? "C'était déjà noté aujourd'hui."
                        : `Noté dans le journal de ${peopleText(noted)}.`,
                  }),
                  onSuccess: () => {
                    setNotedFor(signature);
                  },
                },
              );
            }}
          >
            {`C'est envoyé, noter sur ${chosen.length > 1 ? `les ${String(chosen.length)} fiches` : "la fiche"}`}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
