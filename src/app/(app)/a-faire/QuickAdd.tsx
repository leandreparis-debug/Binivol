"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useMemo, useRef } from "react";
import { CalendarDays, Plus, SlidersHorizontal, X } from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Field, Input, Select } from "@/components/ui/Field";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import {
  longDay,
  parseQuickAdd,
  resolveMentions,
  resolveProjectTag,
  TODO_TITLE_MAX,
} from "@/lib/todos";
import { createTodoAction, linkablePersonAction } from "./actions";
import { PeopleList } from "./PeopleList";
import { ProjectOptions } from "./ProjectOptions";
import { useQuickAddDraft } from "./QuickAddDraft";
import type { TodoOption } from "./types";

export interface QuickAddProps {
  /** Today in Paris, `AAAA-MM-JJ`. */
  today: string;
  actorId: string;
  responsibles: TodoOption[];
  projects: TodoOption[];
  /** On a project page: the project is set and the people are its members. */
  fixedProject?: TodoOption;
}

const WEEKDAY = new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "UTC" });

/** « sam. 07/11/2026 ». */
function dueLabel(day: string): string {
  return `${WEEKDAY.format(new Date(`${day}T00:00:00Z`))} ${longDay(day)}`;
}

/**
 * The quick-add field, always at the top of « À faire »: type, Enter, it is
 * added. Shortcuts in the text (« demain », « lundi », « 12/11 », « @Prénom »,
 * « #projet ») are shown as removable chips before validation; the same
 * choices are offered by plain controls (« Options »), so nobody depends on
 * the syntax. `?personne=P-00012` (from a person page) links the task: sent
 * before the person is found, it waits for her.
 * The draft lives in `QuickAddDraftProvider`, so it survives a change of page.
 */
export function QuickAdd({ today, actorId, responsibles, projects, fixedProject }: QuickAddProps) {
  const router = useRouter();
  const params = useSearchParams();
  const inputId = useId();
  const optionsId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    text,
    setText,
    ignoreDue,
    setIgnoreDue,
    manualDue,
    setManualDue,
    manualAssignees,
    setManualAssignees,
    manualProject,
    setManualProject,
    person,
    setPerson,
    link,
    optionsOpen,
    setOptionsOpen,
    error,
    setError,
    announce,
    setAnnounce,
    pending,
    startTransition,
    sending,
  } = useQuickAddDraft();

  const personRef = params.get("personne");
  useEffect(() => {
    if (!personRef) return;
    const found = linkablePersonAction({ ref: personRef }).then(
      (result) => (result.ok ? result.data : null),
      () => null,
    );
    link.current = found;
    void found.then((data) => {
      // Another person since, or the link removed.
      if (!data || link.current !== found) return;
      setPerson(data);
      inputRef.current?.focus();
    });
  }, [personRef, setPerson, link]);

  const parsed = useMemo(() => parseQuickAdd(text, today), [text, today]);
  const others = responsibles.filter((r) => r.id !== actorId);
  const mentions = resolveMentions(parsed.mentions, responsibles);
  const taggedProject =
    fixedProject ??
    resolveProjectTag(
      parsed.projectTag,
      projects.filter((p) => p.mine),
    ) ??
    resolveProjectTag(
      parsed.projectTag,
      projects.filter((p) => !p.mine),
    );
  const project =
    fixedProject ?? (manualProject ? projects.find((p) => p.id === manualProject) : taggedProject);
  const dueDate = manualDue || (ignoreDue ? null : parsed.dueDate);
  const assigneeIds = [...new Set([...mentions.ids, ...manualAssignees])];
  const nameOf = (id: string) => responsibles.find((r) => r.id === id)?.name ?? "";

  /** Clears what was sent; what changed while it was being sent belongs to the next task. */
  const clearSent = (sentLink: typeof link.current) => {
    setText((now) => (now === text ? "" : now));
    setIgnoreDue((now) => (now === ignoreDue ? false : now));
    setManualDue((now) => (now === manualDue ? "" : now));
    setManualAssignees((now) => (now === manualAssignees ? [] : now));
    setManualProject((now) => (now === manualProject ? "" : now));
    if (link.current === sentLink) {
      link.current = null;
      setPerson(null);
    }
    setError(null);
  };

  const submit = () => {
    if (sending.current) return;
    const title = parsed.title.slice(0, TODO_TITLE_MAX);
    if (!title) {
      setError("Écris d'abord ce qu'il y a à faire.");
      return;
    }
    if (parsed.projectTag && !taggedProject && !manualProject && !fixedProject) {
      setError(`Projet « #${parsed.projectTag} » introuvable.`);
      return;
    }
    // Without a name, the task would go to the actor, who is no member.
    if (project && assigneeIds.length === 0 && !project.memberIds?.includes(actorId)) {
      setError(
        "Tu n'es pas membre de ce projet. Confie la tâche à un membre, ou ajoute-toi au projet.",
      );
      setOptionsOpen(true);
      return;
    }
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
        return;
      }
      const result = await createTodoAction({
        title,
        dueDate: dueDate ?? null,
        projectId: project?.id ?? null,
        personId: linked?.id ?? null,
        assigneeIds,
      }).finally(() => {
        sending.current = false;
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setAnnounce(`Tâche ajoutée : ${title}.`);
      clearSent(sentLink);
      // Read now, not at the sending: the user may have changed page since.
      const { pathname, search } = window.location;
      if (new URLSearchParams(search).has("personne")) router.replace(pathname, { scroll: false });
      router.refresh();
      inputRef.current?.focus();
    });
  };

  const chips: { key: string; label: string; onRemove?: () => void }[] = [];
  if (dueDate) {
    chips.push({
      key: "due",
      label: `Échéance : ${dueLabel(dueDate)}`,
      onRemove: () => {
        setManualDue("");
        setIgnoreDue(true);
      },
    });
  }
  for (const id of assigneeIds) {
    chips.push({
      key: `a-${id}`,
      label: `Pour : ${nameOf(id)}`,
      onRemove: () => {
        setManualAssignees((list) => list.filter((x) => x !== id));
        if (mentions.ids.includes(id)) {
          setText((t) =>
            t
              .split(/\s+/)
              .filter((w) => {
                if (!w.startsWith("@")) return true;
                return !resolveMentions([w.slice(1)], responsibles).ids.includes(id);
              })
              .join(" "),
          );
        }
      },
    });
  }
  if (project && !fixedProject) {
    chips.push({
      key: "project",
      label: `Projet : ${project.name}`,
      onRemove: () => {
        setManualProject("");
        setText((t) =>
          t
            .split(/\s+/)
            .filter((w) => !w.startsWith("#"))
            .join(" "),
        );
      },
    });
  }
  if (person) {
    chips.push({
      key: "person",
      label: `Lié à : ${person.name}`,
      onRemove: () => {
        link.current = null;
        setPerson(null);
      },
    });
  }
  const peopleChoices = fixedProject
    ? others.filter((r) => fixedProject.memberIds?.includes(r.id))
    : project
      ? others.filter((r) => project.memberIds?.includes(r.id))
      : others;

  return (
    <section
      aria-label="Ajouter une tâche"
      className="flex flex-col gap-3 rounded-card bg-surface p-4 card-edge sm:p-5"
    >
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          Nouvelle tâche
        </label>
        <Input
          ref={inputRef}
          id={inputId}
          value={text}
          maxLength={TODO_TITLE_MAX + 120}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={
            fixedProject
              ? `Ajouter à ${fixedProject.name}… (demain, @Prénom)`
              : "Ajouter une tâche… (demain, @Prénom, #projet)"
          }
          aria-describedby={error ? `${inputId}-error ${inputId}-hint` : `${inputId}-hint`}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setIgnoreDue(false);
            setError(null);
          }}
          className="h-12 flex-1"
        />
        <IconButton
          aria-label="Options : échéance, responsables, projet"
          aria-expanded={optionsOpen}
          aria-controls={optionsId}
          variant="outline"
          className="size-12"
          onClick={() => {
            setOptionsOpen((o) => !o);
          }}
        >
          <SlidersHorizontal className="size-5" />
        </IconButton>
        <IconButton
          type="submit"
          aria-label="Ajouter la tâche"
          variant="ink"
          className="size-12"
          aria-busy={pending || undefined}
        >
          <Plus className="size-5" />
        </IconButton>
      </form>
      <p id={`${inputId}-hint`} className="text-small text-muted">
        Pour toi seul, elle reste privée. Confiée ou dans un projet, tous les responsables la
        voient.
      </p>

      {(chips.length > 0 || mentions.unknown.length > 0) && (
        <ul className="flex flex-wrap gap-2" aria-label="Ce qui sera enregistré">
          {chips.map((chip) => (
            <li key={chip.key}>
              <span className="inline-flex h-9 items-center gap-1 rounded-mark bg-veil pr-1 pl-3 text-small font-medium text-ink">
                {chip.key === "due" && <CalendarDays aria-hidden="true" className="size-4" />}
                {chip.label}
                {chip.onRemove && (
                  <button
                    type="button"
                    onClick={chip.onRemove}
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-pill text-muted focus-ring hover:bg-line hover:text-ink"
                    aria-label={`Retirer « ${chip.label} »`}
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                )}
              </span>
            </li>
          ))}
          {mentions.unknown.map((m) => (
            <li key={`u-${m}`}>
              <span className="inline-flex h-9 items-center rounded-mark bg-warn-soft px-3 text-small font-medium text-warn-ink">
                @{m} : responsable inconnu ou ambigu
              </span>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p id={`${inputId}-error`} role="alert" className="text-small font-medium text-danger-ink">
          {error}
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      <div
        id={optionsId}
        hidden={!optionsOpen}
        className={cn("grid gap-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-3")}
      >
        <Field label="Échéance">
          <Input
            type="date"
            value={dueDate ?? ""}
            onChange={(event) => {
              setManualDue(event.target.value);
              if (!event.target.value) setIgnoreDue(true);
            }}
          />
        </Field>
        {!fixedProject && (
          <Field label="Projet">
            <Select
              value={project?.id ?? ""}
              onChange={(event) => {
                setManualProject(event.target.value);
              }}
            >
              <option value="">Aucun projet</option>
              <ProjectOptions projects={projects} />
            </Select>
          </Field>
        )}
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-small font-medium text-ink">
            Mettre dans la liste de (un ou plusieurs responsables)
          </legend>
          {peopleChoices.length === 0 && (
            <p className="text-small text-muted">Personne d&apos;autre à qui la confier ici.</p>
          )}
          <PeopleList>
            {peopleChoices.map((r) => (
              <Checkbox
                key={r.id}
                label={r.name}
                checked={assigneeIds.includes(r.id)}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setManualAssignees((list) =>
                    checked ? [...list, r.id] : list.filter((x) => x !== r.id),
                  );
                  if (!checked && mentions.ids.includes(r.id)) {
                    setText((t) =>
                      t
                        .split(/\s+/)
                        .filter(
                          (w) =>
                            !w.startsWith("@") ||
                            !resolveMentions([w.slice(1)], responsibles).ids.includes(r.id),
                        )
                        .join(" "),
                    );
                  }
                }}
              />
            ))}
          </PeopleList>
        </fieldset>
      </div>
    </section>
  );
}
