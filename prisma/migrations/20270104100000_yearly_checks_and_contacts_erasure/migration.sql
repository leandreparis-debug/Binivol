-- Lot 13: the yearly checks (ADR-092) and the date of the erasure of the people to notify (ADR-093).
-- Nobody is marked, nothing is erased from a page, no setting changes.
-- The version still online keeps working: a new table, a new empty column, nothing removed.
-- All or nothing, in one block (Prisma commits each statement on its own), while nobody writes there. A long
-- transaction elsewhere makes it give up after 5 s, nothing done: docs/deploy.md.

DO $migration$
BEGIN
SET LOCAL lock_timeout = '5s';
LOCK TABLE "persons" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "person_sensitive" IN ACCESS EXCLUSIVE MODE;

-- CreateEnum
CREATE TYPE "YearlyCheckKind" AS ENUM ('B3', 'DRIVING');

-- AlterTable
ALTER TABLE "person_sensitive" ADD COLUMN     "contacts_erased_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "yearly_checks" (
    "id" TEXT NOT NULL,
    "person_id" TEXT NOT NULL,
    "kind" "YearlyCheckKind" NOT NULL,
    "year" INTEGER NOT NULL,
    "checked_on" DATE NOT NULL,
    "checked_by_id" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "yearly_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "yearly_checks_person_id_idx" ON "yearly_checks"("person_id");

-- CreateIndex
CREATE UNIQUE INDEX "yearly_checks_one_standing" ON "yearly_checks"("person_id", "kind", "year") WHERE (cancelled_at IS NULL);

-- AddForeignKey
ALTER TABLE "yearly_checks" ADD CONSTRAINT "yearly_checks_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "persons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- No outcome of a B3 is kept any more, whoever writes: the version still online, or an older one
-- put back. The column stays, always empty, because those versions read it.
CREATE FUNCTION "person_sensitive_no_b3_outcome"() RETURNS trigger AS $$
BEGIN
    NEW."b3_status" := NULL;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "person_sensitive_no_b3_outcome"
BEFORE INSERT OR UPDATE ON "person_sensitive"
FOR EACH ROW WHEN (NEW."b3_status" IS NOT NULL)
EXECUTE FUNCTION "person_sensitive_no_b3_outcome"();

UPDATE "person_sensitive" SET "b3_status" = NULL WHERE "b3_status" IS NOT NULL;

-- The last known check of each person becomes the tick of its year.
INSERT INTO "yearly_checks" ("id", "person_id", "kind", "year", "checked_on", "checked_by_id", "updated_at")
SELECT gen_random_uuid()::text, "person_id", 'B3', EXTRACT(YEAR FROM "b3_checked_at")::int,
       "b3_checked_at", "b3_checked_by_id", CURRENT_TIMESTAMP
FROM "person_sensitive" WHERE "b3_checked_at" IS NOT NULL;

END $migration$;
