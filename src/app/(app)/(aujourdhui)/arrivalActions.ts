"use server";

import { revalidatePath } from "next/cache";
import { candidacyReminderSchema } from "@/lib/candidacyForms";
import { toParisDay } from "@/lib/dates";
import { defineAction } from "@/server/actions/defineAction";
import { getDb } from "@/server/db";
import { DomainError } from "@/server/errors";
import { loadPersonFacts } from "@/server/policy/facts";
import { candidacyPerson, planCandidacyReminder } from "@/server/services/candidacies";

/** « Appeler », « Relancer »: the next step of a candidate and the day to do it. */
export const planCandidacyReminderAction = defineAction({
  action: "candidacy.manage",
  input: candidacyReminderSchema,
  resource: async ({ candidacyId }) => {
    const personId = await candidacyPerson(getDb(), candidacyId);
    const facts = personId ? await loadPersonFacts(getDb(), personId, toParisDay()) : null;
    if (!facts) throw new DomainError("INVALID_DATA", "Personne introuvable.");
    return { person: facts };
  },
  handler: async ({ input, actor }) => {
    await planCandidacyReminder(getDb(), actor, input);
    revalidatePath("/", "layout");
    return null;
  },
});
