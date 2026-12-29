import { toParisDay } from "@/lib/dates";
import { isoDay } from "@/lib/todos";
import { QuickAdd } from "./QuickAdd";
import { todoOptions } from "./todoOptions";

/** The quick-add field with its choices, right under the title of each page of tasks. */
export async function TodoQuickAdd() {
  return <QuickAdd today={isoDay(toParisDay())} {...await todoOptions()} />;
}
