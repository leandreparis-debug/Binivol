-- Note of a person page (persons.notes): who changed it last and when. Two empty columns,
-- no data changed: the notes already there have no known author. The version still online
-- reads and writes persons without them. The lock is short: no default, no check.
ALTER TABLE "persons" ADD COLUMN     "notes_updated_at" TIMESTAMPTZ(3),
ADD COLUMN     "notes_updated_by_id" TEXT;
