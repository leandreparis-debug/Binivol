import { z } from "zod";

/* Forms of the journal of a person, shared by the service, the actions and the tests. */

export const COMMENT_MAX = 2000;

/** « Voir plus » shows the whole journal; the card says it if there are even more. */
export const WHOLE_JOURNAL = 1000;

const id = z.string().min(1).max(40);

/** Text of a comment: line breaks are kept, the other control characters are dropped. */
export const commentBodySchema = z
  .string({ error: "Écris un commentaire." })
  .transform((v) =>
    v
      .replace(/\r\n?/g, "\n")
      .replace(/[^\P{Cc}\n\t]/gu, "")
      .trim(),
  )
  .pipe(
    z
      .string()
      // Invisible characters alone are not a text; they stay in a real one (emoji joiners).
      .refine((v) => /[^\p{Cf}\s]/u.test(v), "Écris un commentaire.")
      .max(COMMENT_MAX, "2 000 caractères au plus."),
  );

export const addCommentSchema = z.object({ personId: id, body: commentBodySchema });

export const archiveCommentSchema = z.object({ commentId: id });
