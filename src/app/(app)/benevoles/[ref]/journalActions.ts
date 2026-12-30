"use server";

import { revalidatePath } from "next/cache";
import { addCommentSchema, archiveCommentSchema, saveNoteSchema } from "@/lib/journalForms";
import { defineAction } from "@/server/actions/defineAction";
import { getDb } from "@/server/db";
import { DomainError } from "@/server/errors";
import { loadPersonFacts } from "@/server/policy/facts";
import {
  addComment,
  archiveComment,
  commentPerson,
  unknownComment,
} from "@/server/services/journal";
import { saveNote } from "@/server/services/personNote";

/* Journal and note of a person. */

const refresh = () => {
  revalidatePath("/benevoles/[ref]", "page");
};

async function personResource(personId: string) {
  const facts = await loadPersonFacts(getDb(), personId);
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
  resource: async (input) => {
    const personId = await commentPerson(getDb(), input.commentId);
    if (!personId) throw unknownComment();
    return personResource(personId);
  },
  handler: async ({ input, actor }) => {
    await archiveComment(getDb(), actor, input);
    refresh();
    return null;
  },
});

export const saveNoteAction = defineAction({
  action: "journal.write",
  input: saveNoteSchema,
  resource: (input) => personResource(input.personId),
  handler: async ({ input, actor }) => {
    const outcome = await saveNote(getDb(), actor, input);
    refresh();
    return outcome;
  },
});
