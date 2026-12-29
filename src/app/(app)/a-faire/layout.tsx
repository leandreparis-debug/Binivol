import { requirePageAccess } from "@/server/auth/page";
import { TodoPanel } from "./TodoPanel";
import { todoOptions } from "./todoOptions";

/**
 * The pages of tasks (step 16): Ma liste, Confiées, Projets, tabs of
 * « Aujourd'hui ». They share the task panel (`?tache=`); each one gives its
 * title, then the quick-add field.
 */
export default async function TodoLayout({ children }: { children: React.ReactNode }) {
  await requirePageAccess("todo.read");
  return (
    <>
      {children}
      <TodoPanel {...await todoOptions()} />
    </>
  );
}
