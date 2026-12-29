-- CreateEnum
CREATE TYPE "TraineeEndReason" AS ENUM ('PSE_OBTAINED', 'NOT_AIMING', 'LEFT', 'INTEGRATION_UNDONE');

-- CreateTable
CREATE TABLE "trainee_tracks" (
    "id" TEXT NOT NULL,
    "person_id" TEXT NOT NULL,
    "started_on" DATE NOT NULL,
    "gear_planned_on" DATE,
    "gear_done_on" DATE,
    "ended_on" DATE,
    "end_reason" "TraineeEndReason",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,

    CONSTRAINT "trainee_tracks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trainee_tracks_person_id_idx" ON "trainee_tracks"("person_id");

-- CreateIndex
CREATE UNIQUE INDEX "trainee_tracks_one_open" ON "trainee_tracks"("person_id") WHERE (ended_on IS NULL);

-- AddForeignKey
ALTER TABLE "trainee_tracks" ADD CONSTRAINT "trainee_tracks_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "persons"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- CHECK constraints (written by hand: Prisma cannot express them)
-- ---------------------------------------------------------------------------

ALTER TABLE "trainee_tracks"
  -- A track that ended says why.
  ADD CONSTRAINT "trainee_tracks_ended_complete" CHECK ((ended_on IS NULL) = (end_reason IS NULL)),
  ADD CONSTRAINT "trainee_tracks_ended_after_start" CHECK (ended_on >= started_on);
