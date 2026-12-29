-- CreateTable
CREATE TABLE "person_comments" (
    "id" TEXT NOT NULL,
    "person_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by_id" TEXT,

    CONSTRAINT "person_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "person_comments_person_id_created_at_idx" ON "person_comments"("person_id", "created_at");

-- AddForeignKey
ALTER TABLE "person_comments" ADD CONSTRAINT "person_comments_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "persons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_comments" ADD CONSTRAINT "person_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- CHECK constraints (written by hand: Prisma cannot express them)
-- ---------------------------------------------------------------------------

ALTER TABLE "person_comments"
  ADD CONSTRAINT "person_comments_body_length" CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  -- A comment taken off says when and by whom.
  ADD CONSTRAINT "person_comments_archived_complete" CHECK ((archived_at IS NULL) = (archived_by_id IS NULL));
