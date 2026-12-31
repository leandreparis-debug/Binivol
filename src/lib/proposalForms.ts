import { z } from "zod";

/* « C'est envoyé »: the dates proposed by mail, noted in the journal of each person (ADR-104). */

export const PROPOSAL_PEOPLE_MAX = 1000;
export const PROPOSAL_DATES_MAX = 10;

const id = z.string().min(1).max(40);
const day = z.iso.date("Choisis le jour.");

export const noteProposalSchema = z.object({
  referenceId: id,
  personIds: z
    .array(id)
    .min(1, "Choisis au moins une personne.")
    .max(PROPOSAL_PEOPLE_MAX, "Trop de personnes à la fois."),
  dates: z
    .array(z.object({ day, lastDay: day.nullable() }))
    .min(1, "Ajoute au moins une date.")
    .max(PROPOSAL_DATES_MAX, "10 dates au plus."),
});
export type NoteProposal = z.output<typeof noteProposalSchema>;
