import { requirePageAccess } from "@/server/auth/page";
import { AddTodoDialog } from "./AddTodo";
import { QuickAddDraftProvider } from "./QuickAddDraft";
import { TodoPanel } from "./TodoPanel";
import { todoOptions } from "./todoOptions";

/**
 * The tabs of « Aujourd'hui »: Ma liste, Confiées, Projets. They share the task
 * panel (`?tache=`) and « Ajouter »: each page shows its button, the layout
 * keeps the dialog and its draft.
 */
export default async function TodayLayout({ children }: { children: React.ReactNode }) {
  await requirePageAccess("todo.read");
  const options = await todoOptions();
  return (
    <>
      <QuickAddDraftProvider>
        {/* Before the page: its message stays under a list's own, which holds « Annuler ». */}
        <AddTodoDialog {...options} />
        {children}
      </QuickAddDraftProvider>
      <TodoPanel {...options} />
    </>
  );
}
