"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { Archive, CalendarClock, LogOut, Send, UserRoundPlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { formatDateTime, toParisDay } from "@/lib/dates";
import {
  addDaysIso,
  isoDay,
  longDay,
  TODO_COMMENT_MAX,
  TODO_NOTE_MAX,
  TODO_TITLE_MAX,
} from "@/lib/todos";
import type { TodoDetail } from "@/server/services/todos";
import { personHref } from "@/lib/personTabs";
import {
  archiveTodoAction,
  commentTodoAction,
  todoDetailAction,
  updateTodoAction,
  withdrawFromTodoAction,
} from "./actions";
import { ConfirmButton } from "./ConfirmButton";
import { PeopleList } from "./PeopleList";
import { ProjectOptions } from "./ProjectOptions";
import type { TodoOption } from "./types";

export interface TodoPanelProps {
  actorId: string;
  responsibles: TodoOption[];
  projects: TodoOption[];
}

/**
 * The task's panel, opened by `?tache=<id>` (a row, a notification): side
 * panel on a computer, full screen on a phone. « Reporter à demain » and
 * « Confier » act at once. Note (with the warning about
 * sensitive data), due day, linked person, assignees, comments; « Ce n'est
 * pas pour moi » for an assignee; edit and « Supprimer » (archive, 30 days,
 * asked twice when the task belongs to somebody else) as the policy allows.
 */
export function TodoPanel({ actorId, responsibles, projects }: TodoPanelProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const todoId = params.get("tache");
  const [todo, setTodo] = useState<TodoDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const close = useCallback(() => {
    const next = new URLSearchParams(params.toString());
    next.delete("tache");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [params, pathname, router]);

  const load = useCallback(async (id: string) => {
    const result = await todoDetailAction({ todoId: id });
    if (result.ok) {
      setTodo(result.data);
      setLoadError(null);
      return result.data;
    }
    setTodo(null);
    setLoadError("Cette tâche n'est pas accessible.");
    return null;
  }, []);

  useEffect(() => {
    setTodo(null);
    setLoadError(null);
    if (todoId) void load(todoId);
  }, [todoId, load]);

  return (
    <Dialog
      open={todoId !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {todoId !== null && (
        <DialogContent
          title={todo?.title ?? (loadError ? "Tâche" : "Chargement…")}
          className="top-0 right-0 left-auto h-dvh max-h-none w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-none sm:w-[30rem] sm:rounded-l-card"
        >
          {loadError && <p className="text-body text-ink-2">{loadError}</p>}
          {!todo && !loadError && (
            <p role="status" className="text-body text-muted">
              Chargement de la tâche…
            </p>
          )}
          {todo && (
            <PanelBody
              key={`${todo.id}-${todo.comments.length}-${String(todo.completedAt)}`}
              todo={todo}
              actorId={actorId}
              responsibles={responsibles}
              projects={projects}
              onChanged={async () => {
                const fresh = await load(todo.id);
                router.refresh();
                return fresh;
              }}
              onClosed={() => {
                close();
                router.refresh();
              }}
            />
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

function PanelBody({
  todo,
  actorId,
  responsibles,
  projects,
  onChanged,
  onClosed,
}: {
  todo: TodoDetail;
  actorId: string;
  responsibles: TodoOption[];
  projects: TodoOption[];
  /** Reads the task again (null: no longer accessible). */
  onChanged: () => Promise<TodoDetail | null>;
  onClosed: () => void;
}) {
  const ids = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [title, setTitle] = useState(todo.title);
  const [note, setNote] = useState(todo.note ?? "");
  const [dueDate, setDueDate] = useState(todo.dueDate ?? "");
  const [projectId, setProjectId] = useState(todo.project?.id ?? "");
  const [assignees, setAssignees] = useState(todo.assignees.map((a) => a.id));
  const [comment, setComment] = useState("");
  const [giving, setGiving] = useState(false);
  const [quickDone, setQuickDone] = useState("");
  const giveButton = useRef<HTMLButtonElement>(null);
  const mine = todo.mine !== null;
  // An archived project is no longer offered, but the task keeps it.
  const projectChoices =
    todo.project && !projects.some((p) => p.id === todo.project?.id)
      ? [...projects, { id: todo.project.id, name: todo.project.name, mine: false }]
      : projects;
  const project = projectChoices.find((p) => p.id === projectId);
  const offered = project
    ? responsibles.filter((r) => project.memberIds?.includes(r.id))
    : responsibles;
  // Whoever has the task can always be unticked: a former member, a deactivated account.
  const moved = projectId !== (todo.project?.id ?? "");
  const choices = [
    ...offered,
    ...todo.assignees.filter(
      (a) => !offered.some((r) => r.id === a.id) && (!moved || assignees.includes(a.id)),
    ),
  ];

  const isMine = todo.owner.id === actorId;
  const onlyAuthor = (project: string, people: string[]) =>
    !project && people.every((id) => id === todo.owner.id);
  const wasPrivate = onlyAuthor(
    todo.project?.id ?? "",
    todo.assignees.map((a) => a.id),
  );
  const willBePrivate = onlyAuthor(projectId, assignees);
  // Without any active account, the task of an inactive author goes to who saves.
  const isActive = (id: string) => responsibles.some((r) => r.id === id);
  const comesToMe = !projectId && !assignees.some(isActive) && !isActive(todo.owner.id);
  /** Somebody else's task that only its author will see: the panel cannot show it again. */
  const lost = !isMine && willBePrivate && !comesToMe;
  const visibility = (): string => {
    if (isMine) {
      if (wasPrivate === willBePrivate) return "";
      return willBePrivate
        ? "En l'enregistrant ainsi, toi seul verras cette tâche."
        : "En l'enregistrant ainsi, tous les responsables verront cette tâche, sa note et ses commentaires.";
    }
    if (comesToMe) {
      return "Son auteur n'a plus de compte actif. En l'enregistrant ainsi, cette tâche arrive dans ta liste.";
    }
    return lost
      ? `Sans projet ni autre responsable, cette tâche redevient privée : seul son auteur, ${todo.owner.name}, la verra.`
      : "";
  };
  const notice = visibility();

  // Who can receive it: the members of its project, or everybody, except who has it.
  const receivers = (
    todo.project
      ? responsibles.filter((r) =>
          projects.find((p) => p.id === todo.project?.id)?.memberIds?.includes(r.id),
        )
      : responsibles
  ).filter((r) => r.id !== actorId && !todo.assignees.some((a) => a.id === r.id));

  const reload = async () => {
    setSaved("Enregistré.");
    return onChanged();
  };

  const run = (
    fn: () => Promise<{ ok: boolean; error?: string }>,
    done: () => unknown = reload,
  ) => {
    startTransition(async () => {
      const result = await fn();
      if (!result.ok) {
        setError(result.error ?? "Action impossible.");
        return;
      }
      setError(null);
      await done();
    });
  };

  /** Shows the task as saved, a colleague's changes included; what was typed meanwhile stays. */
  const refill = async () => {
    const fresh = await reload();
    if (!fresh) return;
    setTitle((now) => (now === title ? fresh.title : now));
    setNote((now) => (now === note ? (fresh.note ?? "") : now));
    setDueDate((now) => (now === dueDate ? (fresh.dueDate ?? "") : now));
    setProjectId((now) => (now === projectId ? (fresh.project?.id ?? "") : now));
    setAssignees((now) => (now === assignees ? fresh.assignees.map((a) => a.id) : now));
  };

  const tomorrow = addDaysIso(isoDay(toParisDay()), 1);
  /** One change sent at once: the rest of the form, saved or not, stays as it is. */
  const quick = (
    change: { dueDate: string } | { assigneeIds: string[] },
    message: string,
    after?: () => void,
  ) => {
    if (pending) return;
    setQuickDone("");
    run(
      () => updateTodoAction({ todoId: todo.id, ...change }),
      async () => {
        const fresh = await onChanged();
        if (!fresh) return;
        if ("dueDate" in change) setDueDate(fresh.dueDate ?? "");
        else setAssignees(fresh.assignees.map((a) => a.id));
        setQuickDone(message);
        after?.();
      },
    );
  };

  /** The task leaves my list for hers; whoever else has it keeps it. */
  const give = (to: TodoOption) => {
    quick(
      {
        assigneeIds: [
          ...todo.assignees.filter((a) => a.id !== actorId && isActive(a.id)).map((a) => a.id),
          to.id,
        ],
      },
      `Tâche confiée à ${to.name}.`,
      () => {
        setGiving(false);
        giveButton.current?.focus();
      },
    );
  };

  /** Sends only what changed here: an old panel never undoes the change of a colleague. */
  const save = () => {
    const same =
      assignees.length === todo.assignees.length &&
      assignees.every((id) => todo.assignees.some((a) => a.id === id));
    run(
      () =>
        updateTodoAction({
          todoId: todo.id,
          ...(title === todo.title ? {} : { title }),
          ...(note === (todo.note ?? "") ? {} : { note: note.trim() ? note : null }),
          ...(dueDate === (todo.dueDate ?? "") ? {} : { dueDate: dueDate || null }),
          ...(moved ? { projectId: projectId || null } : {}),
          ...(same ? {} : { assigneeIds: comesToMe ? [] : assignees }),
        }),
      // The panel could not read the task again.
      lost ? onClosed : refill,
    );
  };

  const remove = () => {
    run(() => archiveTodoAction({ todoId: todo.id }), onClosed);
  };

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-small">
        <dt className="text-muted">Créée par</dt>
        <dd className="text-ink">{todo.owner.id === actorId ? "Toi" : todo.owner.name}</dd>
        {todo.mine?.assignedByName && (
          <>
            <dt className="text-muted">Confiée par</dt>
            <dd className="text-ink">{todo.mine.assignedByName}</dd>
          </>
        )}
        <dt className="text-muted">État</dt>
        <dd className="text-ink">
          {todo.completedAt
            ? `Faite${todo.completedBy ? ` par ${todo.completedBy.id === actorId ? "toi" : todo.completedBy.name}` : ""} le ${formatDateTime(todo.completedAt)}`
            : todo.dueDate
              ? `À faire pour le ${longDay(todo.dueDate)}`
              : "À faire, sans date"}
        </dd>
        {todo.person && (
          <>
            <dt className="text-muted">Personne</dt>
            <dd className="text-ink">
              {todo.person.state === "hidden" ? (
                "Personne non accessible"
              ) : todo.person.canOpen ? (
                <Link
                  href={personHref(todo.person.ref)}
                  className="underline underline-offset-4 focus-ring"
                >
                  {todo.person.name}
                </Link>
              ) : (
                todo.person.name
              )}
            </dd>
          </>
        )}
      </dl>

      {todo.canManage && !todo.completedAt && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {/* Never brings a task forward. */}
            {(!todo.dueDate || todo.dueDate < tomorrow) && (
              <Button
                variant="soft"
                leftIcon={<CalendarClock aria-hidden="true" className="size-5" />}
                onClick={() => {
                  quick({ dueDate: tomorrow }, "Tâche reportée à demain.", () => {
                    // This button goes away.
                    giveButton.current?.focus();
                  });
                }}
              >
                Reporter à demain
              </Button>
            )}
            <Button
              ref={giveButton}
              variant="soft"
              leftIcon={<UserRoundPlus aria-hidden="true" className="size-5" />}
              aria-expanded={giving}
              onClick={() => {
                setGiving((now) => !now);
              }}
            >
              Confier
            </Button>
          </div>
          {giving && (
            <div
              role="group"
              aria-label="Confier à"
              {...(wasPrivate && { "aria-describedby": `${ids}-seen` })}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="text-small font-semibold text-ink">
                {receivers.length > 0 ? "À qui ?" : "Personne d'autre à qui la confier ici."}
              </span>
              {receivers.map((r) => (
                <Button
                  key={r.id}
                  size="sm"
                  onClick={() => {
                    give(r);
                  }}
                >
                  {r.name}
                </Button>
              ))}
              {wasPrivate && receivers.length > 0 && (
                <p id={`${ids}-seen`} className="w-full text-small text-ink-2">
                  Tous les responsables verront cette tâche, sa note et ses commentaires.
                </p>
              )}
            </div>
          )}
          <p
            aria-live="polite"
            className={
              quickDone ? "rounded-inner bg-veil px-4 py-3 text-small text-ink" : "sr-only"
            }
          >
            {quickDone}
          </p>
        </div>
      )}

      {todo.canManage ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Field label="Titre" required>
            <Input
              value={title}
              maxLength={TODO_TITLE_MAX}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
            />
          </Field>
          <Field label="Note" hint="N'écris pas de donnée de santé ni d'information sensible ici.">
            <Textarea
              value={note}
              rows={4}
              maxLength={TODO_NOTE_MAX}
              onChange={(event) => {
                setNote(event.target.value);
              }}
            />
          </Field>
          <Field label="Échéance">
            <Input
              type="date"
              value={dueDate}
              onChange={(event) => {
                setDueDate(event.target.value);
              }}
            />
          </Field>
          <Field label="Projet">
            <Select
              value={projectId}
              onChange={(event) => {
                const next = projects.find((p) => p.id === event.target.value);
                setProjectId(event.target.value);
                // A project task only goes to its members.
                if (next) setAssignees((list) => list.filter((id) => next.memberIds?.includes(id)));
              }}
            >
              <option value="">Aucun projet</option>
              <ProjectOptions projects={projectChoices} />
            </Select>
          </Field>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-small font-medium text-ink">
              Dans la liste de (un ou plusieurs responsables)
            </legend>
            {choices.length === 0 && (
              <p className="text-small text-muted">Aucun responsable actif dans ce projet.</p>
            )}
            <PeopleList>
              {choices.map((r) => (
                <Checkbox
                  key={r.id}
                  label={r.id === actorId ? `${r.name} (toi)` : r.name}
                  checked={assignees.includes(r.id)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setAssignees((list) =>
                      checked ? [...list, r.id] : list.filter((x) => x !== r.id),
                    );
                  }}
                />
              ))}
            </PeopleList>
          </fieldset>
          {/* Always there, so that a screen reader says the text when it comes. */}
          <p
            role="status"
            className={notice ? "rounded-inner bg-veil px-4 py-3 text-small text-ink" : "sr-only"}
          >
            {notice}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={pending}>
              Enregistrer
            </Button>
            {isMine ? (
              <Button
                type="button"
                variant="outline"
                leftIcon={<Archive />}
                disabled={pending}
                onClick={remove}
              >
                Supprimer
              </Button>
            ) : (
              <ConfirmButton
                trigger={
                  <Button type="button" variant="outline" leftIcon={<Archive />} disabled={pending}>
                    Supprimer
                  </Button>
                }
                title="Supprimer cette tâche ?"
                description={`Elle a été créée par ${todo.owner.name}. Elle disparaît pour tout le monde. Son auteur peut la restaurer pendant 30 jours.`}
                confirmLabel="Supprimer la tâche"
                onConfirm={remove}
              />
            )}
          </div>
        </form>
      ) : (
        todo.note && (
          <section aria-labelledby={`${ids}-note`} className="flex flex-col gap-1">
            <h3 id={`${ids}-note`} className="text-small font-medium text-muted">
              Note
            </h3>
            <p className="text-body whitespace-pre-line text-ink">{todo.note}</p>
          </section>
        )
      )}

      {!todo.canManage && (
        <p className="text-small text-ink-2">
          Dans la liste de :{" "}
          {todo.assignees.map((a) => (a.id === actorId ? "toi" : a.name)).join(", ")}
        </p>
      )}

      {mine && todo.owner.id !== actorId && (
        <Button
          type="button"
          variant="outline"
          leftIcon={<LogOut />}
          disabled={pending}
          onClick={() => {
            run(() => withdrawFromTodoAction({ todoId: todo.id }), onClosed);
          }}
          className="self-start"
        >
          Ce n&apos;est pas pour moi
        </Button>
      )}

      {error && (
        <p role="alert" className="text-small font-medium text-danger-ink">
          {error}
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {saved}
      </p>

      <section
        aria-labelledby={`${ids}-comments`}
        className="flex flex-col gap-3 border-t border-line pt-5"
      >
        <h3 id={`${ids}-comments`} className="text-section text-ink">
          Commentaires
        </h3>
        {todo.comments.length === 0 ? (
          <p className="text-small text-muted">Aucun commentaire.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {todo.comments.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 rounded-inner bg-veil/60 px-4 py-3">
                <span className="text-small text-muted">
                  {c.author.id === actorId ? "Toi" : c.author.name}, le{" "}
                  {formatDateTime(c.createdAt)}
                </span>
                <span className="text-body whitespace-pre-line text-ink">{c.body}</span>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!comment.trim()) return;
            run(async () => {
              const result = await commentTodoAction({ todoId: todo.id, body: comment });
              if (result.ok) setComment("");
              return result;
            });
          }}
        >
          <Field
            label="Ajouter un commentaire"
            hint="N'écris pas de donnée de santé ni d'information sensible ici."
          >
            <Textarea
              value={comment}
              rows={2}
              maxLength={TODO_COMMENT_MAX}
              onChange={(event) => {
                setComment(event.target.value);
              }}
            />
          </Field>
          <Button
            type="submit"
            variant="outline"
            leftIcon={<Send />}
            disabled={pending}
            className="self-start"
          >
            Commenter
          </Button>
        </form>
      </section>
    </div>
  );
}
