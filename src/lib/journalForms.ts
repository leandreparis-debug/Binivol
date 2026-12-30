import { z } from "zod";

/* Forms of the journal and of the note of a person, shared by the service, the actions and the tests. */

export const COMMENT_MAX = 2000;

/** « Voir plus » shows the whole journal; the card says it if there are even more. */
export const WHOLE_JOURNAL = 1000;

const id = z.string().min(1).max(40);

/** Line breaks are kept, the other control characters are dropped. */
const cleanText = (v: string) =>
  v
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .trim();

/** Invisible characters alone are not a text; they stay in a real one (emoji joiners). */
const hasText = (v: string) => /[^\p{Cf}\s]/u.test(v);

/** Text of a comment. */
export const commentBodySchema = z
  .string({ error: "Écris un commentaire." })
  .transform(cleanText)
  .pipe(
    z
      .string()
      .refine(hasText, "Écris un commentaire.")
      .max(COMMENT_MAX, "2 000 caractères au plus."),
  );

export const addCommentSchema = z.object({ personId: id, body: commentBodySchema });

export const archiveCommentSchema = z.object({ commentId: id });

/** Limit when somebody writes; a longer imported note is kept until then. */
export const NOTE_MAX = 500;

/** Note of the page: an empty one is removed. `seen`: the one on screen, as it was read. */
export const saveNoteSchema = z.object({
  personId: id,
  note: z
    .string()
    .transform((v) => {
      const text = cleanText(v);
      return hasText(text) ? text : null;
    })
    .superRefine((v, ctx) => {
      if (v !== null && v.length > NOTE_MAX) {
        ctx.addIssue({
          code: "custom",
          message: `${String(NOTE_MAX)} caractères au plus. Il y en a ${String(v.length)}.`,
        });
      }
    }),
  seen: z.string().nullable(),
});
export type SaveNote = z.output<typeof saveNoteSchema>;
