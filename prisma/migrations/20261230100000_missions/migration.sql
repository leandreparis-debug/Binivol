-- CreateEnum
CREATE TYPE "MissionType" AS ENUM ('POSTE', 'RESEAU', 'URGENCE', 'AUTRE');

-- CreateEnum
CREATE TYPE "MissionAttendanceState" AS ENUM ('REGISTERED', 'PRESENT', 'ABSENT');

-- CreateEnum
CREATE TYPE "MissionRole" AS ENUM ('VOLUNTEER', 'TRAINEE');

-- CreateTable
CREATE TABLE "missions" (
    "id" TEXT NOT NULL,
    "type" "MissionType" NOT NULL,
    "name" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "start_time" TEXT,
    "duration_minutes" INTEGER NOT NULL,
    "place" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" TEXT,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,

    CONSTRAINT "missions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mission_attendances" (
    "id" TEXT NOT NULL,
    "mission_id" TEXT NOT NULL,
    "person_id" TEXT NOT NULL,
    "state" "MissionAttendanceState" NOT NULL DEFAULT 'REGISTERED',
    "role" "MissionRole" NOT NULL DEFAULT 'VOLUNTEER',
    "minutes" INTEGER,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,

    CONSTRAINT "mission_attendances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "missions_date_idx" ON "missions"("date");

-- CreateIndex
CREATE INDEX "mission_attendances_person_id_idx" ON "mission_attendances"("person_id");

-- CreateIndex
CREATE UNIQUE INDEX "mission_attendances_mission_id_person_id_key" ON "mission_attendances"("mission_id", "person_id");

-- AddForeignKey
ALTER TABLE "mission_attendances" ADD CONSTRAINT "mission_attendances_mission_id_fkey" FOREIGN KEY ("mission_id") REFERENCES "missions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mission_attendances" ADD CONSTRAINT "mission_attendances_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "persons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- CHECK constraints (written by hand: Prisma cannot express them)
-- ---------------------------------------------------------------------------

ALTER TABLE "missions"
  ADD CONSTRAINT "missions_name_length" CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  ADD CONSTRAINT "missions_place_length" CHECK (place IS NULL OR char_length(place) <= 120),
  -- « HH:MM », 00:00 to 23:59.
  ADD CONSTRAINT "missions_start_time_format" CHECK (start_time IS NULL OR start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- One minute to seven days.
  ADD CONSTRAINT "missions_duration_range" CHECK (duration_minutes BETWEEN 1 AND 10080),
  -- A cancelled mission says when, by whom and why.
  ADD CONSTRAINT "missions_cancelled_complete" CHECK (num_nulls(cancelled_at, cancelled_by_id, cancel_reason) IN (0, 3));

ALTER TABLE "mission_attendances"
  -- Own hours only for a person who was there.
  ADD CONSTRAINT "mission_attendances_minutes" CHECK (minutes IS NULL OR (state = 'PRESENT' AND minutes BETWEEN 1 AND 10080)),
  ADD CONSTRAINT "mission_attendances_removed_complete" CHECK ((removed_at IS NULL) = (removed_by_id IS NULL));
