"use server";

import { revalidatePath } from "next/cache";
import { addCommentSchema, archiveCommentSchema } from "@/lib/journalForms";
import { defineAction } from "@/server/actions/defineAction";
import { getDb } from "@/server/db";
import { DomainError } from "@/server/errors";
import { loadPersonFacts } from "@/server/policy/facts";
import { addComment, archiveComment, commentPerson } from "@/server/services/journal";

/* Journal of a person. */

const refresh = () => {
  revalidatePath("/benevoles/[ref]", "page");
};

async function personResource(personId: string | null) {
  const facts = personId ? await loadPersonFacts(getDb(), personId) : null;
  if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
  return { person: facts };
}

export const addCommentAction = defineAction({
  action: "journal.write",
  input: addCommentSchema,
  resource: (input) => personResource(input.personId),
  handler: async ({ input, actor }) => {
    const result = await addComment(getDb(), actor, input);
    refresh();
    return result;
  },
});

export const archiveCommentAction = defineAction({
  action: "journal.write",
  input: archiveCommentSchema,
  resource: async (input) => personResource(await commentPerson(getDb(), input.commentId)),
  handler: async ({ input, actor }) => {
    await archiveComment(getDb(), actor, input);
    refresh();
    return null;
  },
});
