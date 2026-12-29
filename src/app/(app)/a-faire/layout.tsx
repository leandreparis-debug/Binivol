import { requirePageAccess } from "@/server/auth/page";
import { QuickAddDraftProvider } from "./QuickAddDraft";
import { TodoPanel } from "./TodoPanel";
import { todoOptions } from "./todoOptions";

/**
 * The pages of tasks (step 16): Ma liste, Confiées, Projets, tabs of
 * « Aujourd'hui ». They share the task panel (`?tache=`) and the draft of the
 * quick-add field; each one gives its title, then that field.
 */
export default async function TodoLayout({ children }: { children: React.ReactNode }) {
  await requirePageAccess("todo.read");
  return (
    <>
      <QuickAddDraftProvider>{children}</QuickAddDraftProvider>
      <TodoPanel {...await todoOptions()} />
    </>
  );
}
