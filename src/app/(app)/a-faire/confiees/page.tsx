import type { Metadata } from "next";
import { Send } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { toParisDay } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listConfidedTodos } from "@/server/services/todos";
import { TodoList } from "../TodoList";
import { TodoQuickAdd } from "../TodoQuickAdd";

export const metadata: Metadata = { title: "Tâches confiées" };
export const dynamic = "force-dynamic";

/** « Confiées »: what I put in someone else's list, with who has it and its state. */
export default async function Page() {
  const actor = await requirePageAccess("todo.read");
  const todos = await listConfidedTodos(getDb(), actor);
  const open = todos.filter((t) => t.completedAt === null);
  const done = todos.filter((t) => t.completedAt !== null);
  return (
    <>
      <PageHeader title="Aujourd'hui" />
      <div className="flex flex-col gap-6">
        <TodoQuickAdd />
        {todos.length === 0 ? (
          <EmptyState
            icon={<Send />}
            title="Tu n'as rien confié"
            description="Ajoute « @Prénom » à une tâche, ou choisis un responsable dans les options : elle arrive dans sa liste, et tu la suis ici."
          />
        ) : (
          <div className="rounded-card bg-surface p-4 card-edge sm:p-6">
            <TodoList
              open={open}
              done={done}
              today={isoDay(toParisDay())}
              actorId={actor.userId}
              layout="flat"
              confidedView
            />
          </div>
        )}
      </div>
    </>
  );
}
