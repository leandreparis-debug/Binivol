-- Missions: a start and an end instead of a length, and whose mission it is (ADR-096, ADR-097).
-- The version online while this runs goes on writing a length without an end: see the triggers.

-- CreateEnum
CREATE TYPE "MissionOrganizer" AS ENUM ('UL_VERSAILLES', 'DT78', 'AUTRE');

-- AlterTable
ALTER TABLE "missions" ADD COLUMN     "end_time" TEXT,
ADD COLUMN     "organizer" "MissionOrganizer",
ADD COLUMN     "organizer_other" TEXT;

-- AlterTable
ALTER TABLE "mission_attendances" ADD COLUMN     "end_time" TEXT,
ADD COLUMN     "start_time" TEXT;

-- ---------------------------------------------------------------------------
-- Written by hand: Prisma cannot express what follows
-- ---------------------------------------------------------------------------

-- Same rule as `engagementMinutes` (src/lib/missions.ts), compared by a test. The hours of the
-- clock, an end before the start is the next day. NULL when an hour is missing or malformed: the
-- format has its own constraint. 0 when both are the same, which no length may be.
CREATE FUNCTION "binivol_engagement_minutes"(start_time text, end_time text) RETURNS integer
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    THEN (left(end_time, 2)::int * 60 + right(end_time, 2)::int
        - left(start_time, 2)::int * 60 - right(start_time, 2)::int + 1440) % 1440
  END
$$;

-- The end that a known start and a length under 24 hours give; NULL otherwise.
CREATE FUNCTION "binivol_end_time"(start_time text, minutes integer) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND minutes BETWEEN 1 AND 1439
    THEN lpad(((left(start_time, 2)::int * 60 + right(start_time, 2)::int + minutes) % 1440 / 60)::text, 2, '0')
      || ':' || lpad(((right(start_time, 2)::int + minutes) % 60)::text, 2, '0')
  END
$$;

-- What is there already. No length changes: only the end is derived, and only when it is certain.
UPDATE "missions" SET "end_time" = "binivol_end_time"("start_time", "duration_minutes");
UPDATE "mission_attendances" ma
  SET "start_time" = m."start_time", "end_time" = "binivol_end_time"(m."start_time", ma."minutes")
  FROM "missions" m
  WHERE m."id" = ma."mission_id" AND "binivol_end_time"(m."start_time", ma."minutes") IS NOT NULL;

ALTER TABLE "missions"
  ADD CONSTRAINT "missions_end_time_format" CHECK (end_time IS NULL OR end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "missions_end_needs_start" CHECK (end_time IS NULL OR start_time IS NOT NULL),
  -- With its hours, a mission has no other length than theirs.
  ADD CONSTRAINT "missions_engagement" CHECK (end_time IS NULL OR duration_minutes = "binivol_engagement_minutes"(start_time, end_time)),
  -- « Autre » says which, and nothing else does.
  ADD CONSTRAINT "missions_organizer_other" CHECK (
    (organizer IS NOT DISTINCT FROM 'AUTRE') = (organizer_other IS NOT NULL)
    AND (organizer_other IS NULL OR char_length(btrim(organizer_other)) BETWEEN 1 AND 60));

ALTER TABLE "mission_attendances"
  ADD CONSTRAINT "mission_attendances_time_format" CHECK (
    (start_time IS NULL OR start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    AND (end_time IS NULL OR end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')),
  ADD CONSTRAINT "mission_attendances_hours_complete" CHECK (num_nulls(start_time, end_time) IN (0, 2)),
  ADD CONSTRAINT "mission_attendances_engagement" CHECK (
    start_time IS NULL OR (minutes IS NOT NULL AND minutes = "binivol_engagement_minutes"(start_time, end_time)));

-- A write that knows only the length (the previous version, while it is still online or after a
-- return to it): the end follows, so that the hours never say something else than the length.
CREATE FUNCTION "binivol_mission_end"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.end_time IS NULL THEN
      NEW.end_time := public.binivol_end_time(NEW.start_time, NEW.duration_minutes);
    END IF;
  ELSIF NEW.end_time IS NOT DISTINCT FROM OLD.end_time
    AND (NEW.start_time IS DISTINCT FROM OLD.start_time OR NEW.duration_minutes <> OLD.duration_minutes)
  THEN
    NEW.end_time := public.binivol_end_time(NEW.start_time, NEW.duration_minutes);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "missions_end_follows" BEFORE INSERT OR UPDATE ON "missions"
  FOR EACH ROW EXECUTE FUNCTION "binivol_mission_end"();

CREATE FUNCTION "binivol_attendance_hours"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  begins text;
BEGIN
  IF NEW.minutes IS NOT DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.minutes END) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.start_time IS NOT NULL OR NEW.end_time IS NOT NULL THEN RETURN NEW; END IF;
  ELSIF NEW.start_time IS DISTINCT FROM OLD.start_time OR NEW.end_time IS DISTINCT FROM OLD.end_time THEN
    RETURN NEW;
  END IF;
  begins := COALESCE(NEW.start_time, (SELECT m.start_time FROM public.missions m WHERE m.id = NEW.mission_id));
  NEW.end_time := public.binivol_end_time(begins, NEW.minutes);
  NEW.start_time := CASE WHEN NEW.end_time IS NOT NULL THEN begins END;
  RETURN NEW;
END $$;

CREATE TRIGGER "mission_attendances_hours_follow" BEFORE INSERT OR UPDATE ON "mission_attendances"
  FOR EACH ROW EXECUTE FUNCTION "binivol_attendance_hours"();
