-- The precise role somebody had at a mission (PSE, CI, driver...), beside « Bénévole » or « Stagiaire »,
-- which the figures and the way of a trainee read (ADR-100). Works with the previous version.
-- All or nothing, in one block (Prisma commits each statement on its own), while nobody writes there. A long
-- transaction elsewhere makes it give up after 5 s, nothing done: docs/deploy.md.
DO $migration$
BEGIN
SET LOCAL lock_timeout = '5s';
LOCK TABLE "mission_attendances" IN ACCESS EXCLUSIVE MODE;
ALTER TABLE "mission_attendances" ADD COLUMN "role_reference_id" TEXT;

ALTER TABLE "mission_attendances"
  ADD CONSTRAINT "mission_attendances_role_reference_id_fkey"
    FOREIGN KEY ("role_reference_id") REFERENCES "reference_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- A trainee has no other role.
  ADD CONSTRAINT "mission_attendances_precise_role" CHECK (role_reference_id IS NULL OR role = 'VOLUNTEER');

CREATE INDEX "mission_attendances_role_reference_id_idx" ON "mission_attendances"("role_reference_id");

-- A write that does not know the precise role (the previous version): making her a trainee, or
-- putting her back on the list, takes it away.
CREATE FUNCTION "binivol_attendance_role"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role_reference_id IS NOT DISTINCT FROM OLD.role_reference_id
    AND ((NEW.role = 'TRAINEE' AND OLD.role <> 'TRAINEE')
      OR (NEW.removed_at IS NULL AND OLD.removed_at IS NOT NULL))
  THEN
    NEW.role_reference_id := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "mission_attendances_role_follows" BEFORE UPDATE ON "mission_attendances"
  FOR EACH ROW EXECUTE FUNCTION "binivol_attendance_role"();

END $migration$;
