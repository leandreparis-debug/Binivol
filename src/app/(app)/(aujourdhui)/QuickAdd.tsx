"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { Field, Input, Select } from "@/components/ui/Field";
import {
  addDaysIso,
  parseQuickAdd,
  resolveMentions,
  resolveProjectTag,
  TODO_TITLE_MAX,
} from "@/lib/todos";
import { createTodoAction } from "./actions";
import { ProjectOptions } from "./ProjectOptions";
import { useQuickAddDraft } from "./QuickAddDraft";
import type { TodoOption } from "./types";

export interface QuickAddProps {
  /** Today in Paris, `AAAA-MM-JJ`. */
  today: string;
  actorId: string;
  responsibles: TodoOption[];
  projects: TodoOption[];
  inputRef: React.RefObject<HTMLInputElement | null>;
}

/** The text without the words that `drop` refuses. */
const without = (text: string, drop: (word: string) => boolean) =>
  text
    .split(/\s+/)
    .filter((word) => !drop(word))
    .join(" ");

/**
 * The form of « Nouvelle tâche »: type, Enter, it is added. Day, people and
 * project are chosen by buttons; the shortcuts typed in the text (« demain »,
 * « lundi », « 12/11 », « @Prénom », « #projet ») move the same buttons, so
 * nobody depends on the syntax and everything shows before validation. A task
 * sent before its linked person is found waits for her.
 * The draft lives in `QuickAddDraftProvider`: it survives a change of tab.
 */
export function QuickAdd({ today, actorId, responsibles, projects, inputRef }: QuickAddProps) {
  const router = useRouter();
  const inputId = useId();
  const {
    text,
    setText,
    manualDue,
    setManualDue,
    manualAssignees,
    setManualAssignees,
    manualProject,
    setManualProject,
    person,
    setPerson,
    link,
    error,
    setError,
    announce,
    setAnnounce,
    pending,
    startTransition,
    sending,
    setOpen,
    latestText,
  } = useQuickAddDraft();

  const parsed = useMemo(() => parseQuickAdd(text, today), [text, today]);
  const mentions = resolveMentions(parsed.mentions, responsibles);
  const tagged =
    resolveProjectTag(
      parsed.projectTag,
      projects.filter((p) => p.mine),
    ) ??
    resolveProjectTag(
      parsed.projectTag,
      projects.filter((p) => !p.mine),
    );
  const project = manualProject ? projects.find((p) => p.id === manualProject) : tagged;
  const dueDate = manualDue || parsed.dueDate;
  // A task of a project only goes to its members.
  const canHaveIt = (id: string) => !project || (project.memberIds?.includes(id) ?? false);
  const assigneeIds = [...new Set([...mentions.ids, ...manualAssignees.filter(canHaveIt)])];
  const people = [
    ...responsibles.filter((r) => r.id === actorId).map((r) => ({ ...r, name: "Moi" })),
    ...responsibles.filter((r) => r.id !== actorId),
  ].filter((r) => canHaveIt(r.id) || assigneeIds.includes(r.id));
  // Without a name, the task is mine.
  const isChosen = (id: string) =>
    assigneeIds.includes(id) || (assigneeIds.length === 0 && id === actorId);

  const chooseDay = (day: string) => {
    setManualDue(day);
    const { dueText } = parsed;
    // On whole words: « lundi » is not taken out of « lundis ».
    if (!day && dueText) {
      setText((t) => ` ${t.split(/\s+/).join(" ")} `.replace(` ${dueText} `, " ").trim());
    }
  };

  const togglePerson = (id: string) => {
    setError(null);
    if (!assigneeIds.includes(id)) {
      if (!isChosen(id)) setManualAssignees((list) => [...list, id]);
      return;
    }
    setManualAssignees((list) => list.filter((x) => x !== id));
    if (mentions.ids.includes(id)) {
      setText((t) =>
        without(
          t,
          (word) =>
            word.startsWith("@") && resolveMentions([word.slice(1)], responsibles).ids.includes(id),
        ),
      );
    }
  };

  const chooseProject = (id: string) => {
    setError(null);
    setManualProject(id);
    if (!id) setText((t) => without(t, (word) => word.startsWith("#")));
  };

  /** Clears what was sent; what changed while it was being sent belongs to the next task. */
  const clearSent = (sentLink: typeof link.current) => {
    setText((now) => (now === text ? "" : now));
    setManualDue((now) => (now === manualDue ? "" : now));
    setManualAssignees((now) => (now === manualAssignees ? [] : now));
    setManualProject((now) => (now === manualProject ? "" : now));
    if (link.current === sentLink) {
      link.current = null;
      setPerson(null);
    }
    setError(null);
  };

  const refuse = (message: string) => {
    setError(message);
    inputRef.current?.focus();
  };

  const submit = () => {
    if (sending.current) return;
    const title = parsed.title.slice(0, TODO_TITLE_MAX);
    if (!title) {
      refuse("Écris d'abord ce qu'il y a à faire.");
      return;
    }
    if (parsed.projectTag && !tagged && !manualProject) {
      refuse(`Projet « #${parsed.projectTag} » introuvable.`);
      return;
    }
    // Without a name, the task would go to the actor, who is no member.
    if (assigneeIds.length === 0 && !canHaveIt(actorId)) {
      refuse(
        "Tu n'es pas membre de ce projet. Confie la tâche à un membre, ou ajoute-toi au projet.",
      );
      return;
    }
    const names = responsibles
      .filter((r) => r.id !== actorId && assigneeIds.includes(r.id))
      .map((r) => r.name);
    const done = isChosen(actorId)
      ? "Tâche ajoutée à ta liste."
      : `Tâche confiée à ${names.join(" et ")}.`;
    setAnnounce("");
    sending.current = true;
    startTransition(async () => {
      const sentLink = link.current;
      const linked = await sentLink;
      if (sentLink && !linked) {
        sending.current = false;
        if (link.current === sentLink) link.current = null;
        setError(
          "Cette personne n'a pas pu être liée à la tâche. Envoie de nouveau pour l'ajouter sans elle.",
        );
        setOpen(true);
        return;
      }
      const result = await createTodoAction({
        title,
        dueDate,
        projectId: project?.id ?? null,
        personId: linked?.id ?? null,
        assigneeIds,
      }).finally(() => {
        sending.current = false;
      });
      if (!result.ok) {
        setError(result.error);
        // Closed meanwhile: the text and the reason come back.
        setOpen(true);
        return;
      }
      setAnnounce(done);
      clearSent(sentLink);
      // Something else is already being typed: it stays open for it.
      if (latestText.current === text) setOpen(false);
      router.refresh();
    });
  };

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-2">
        <label htmlFor={inputId} className="text-small font-medium text-ink">
          Quoi ?
        </label>
        <Input
          ref={inputRef}
          id={inputId}
          value={text}
          maxLength={TODO_TITLE_MAX + 120}
          autoComplete="off"
          enterKeyHint="done"
          aria-describedby={error ? `${inputId}-error ${inputId}-hint` : `${inputId}-hint`}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
        />
        {error && (
          <p
            id={`${inputId}-error`}
            role="alert"
            className="rounded-inner bg-danger-soft px-4 py-2 text-small font-medium text-danger-ink"
          >
            {error}
          </p>
        )}
        <p id={`${inputId}-hint`} className="text-small text-muted">
          Pour toi seul, elle reste privée. Confiée ou dans un projet, tous les responsables la
          voient. Tu peux aussi écrire « demain », « @Prénom » ou « #projet » dans le texte.
        </p>
        {mentions.unknown.map((m) => (
          <p key={m} className="rounded-inner bg-warn-soft px-4 py-2 text-small text-warn-ink">
            @{m} : responsable inconnu ou ambigu
          </p>
        ))}
        {person && (
          <p className="inline-flex min-h-11 items-center gap-1 self-start rounded-mark bg-veil pl-4 text-small font-medium text-ink">
            Lié à : {person.name}
            <button
              type="button"
              aria-label={`Retirer « Lié à : ${person.name} »`}
              className="inline-flex size-11 cursor-pointer items-center justify-center rounded-pill focus-ring hover:bg-action/45"
              onClick={() => {
                link.current = null;
                setPerson(null);
                inputRef.current?.focus();
              }}
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Choices
          label="Pour quand ?"
          items={[
            { id: today, name: "Aujourd'hui" },
            { id: addDaysIso(today, 1), name: "Demain" },
          ]}
          isChosen={(day) => day === dueDate}
          onPick={(day) => {
            chooseDay(day === dueDate ? "" : day);
          }}
        />
        <Field label="Autre date">
          <Input
            type="date"
            value={dueDate ?? ""}
            onChange={(event) => {
              chooseDay(event.target.value);
            }}
          />
        </Field>
      </div>

      <Choices label="Pour qui ?" items={people} isChosen={isChosen} onPick={togglePerson} />

      <Field label="Projet">
        <Select
          value={project?.id ?? ""}
          onChange={(event) => {
            chooseProject(event.target.value);
          }}
        >
          <option value="">Aucun projet</option>
          <ProjectOptions projects={projects} />
        </Select>
      </Field>

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {/* Not `disabled` while the page refreshes: the next task can already be sent. */}
      <Button type="submit" size="lg" aria-busy={pending || undefined} className="w-full">
        Ajouter
      </Button>
    </form>
  );
}

/** Buttons to press, one or several at a time. */
function Choices({
  label,
  items,
  isChosen,
  onPick,
}: {
  label: string;
  items: { id: string; name: string }[];
  isChosen: (id: string) => boolean;
  onPick: (id: string) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-small font-medium text-ink">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={isChosen(item.id)}
            className={filterClasses(isChosen(item.id))}
            onClick={() => {
              onPick(item.id);
            }}
          >
            <SteadyLabel>{item.name}</SteadyLabel>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
