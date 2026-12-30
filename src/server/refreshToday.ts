import { revalidatePath } from "next/cache";

/**
 * To call from every action that changes something « Aujourd'hui » reads (a
 * test lists the others). The badge is in the layout: every page is computed
 * again, so no other address is to add.
 */
export function refreshToday(): void {
  revalidatePath("/", "layout");
}
