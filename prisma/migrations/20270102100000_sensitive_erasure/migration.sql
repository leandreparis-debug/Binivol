-- Lot 11: dates of the erasure of the address and of the birth, and the mark « an erasure is owed ».
-- Three empty columns: no row is written, nobody is marked, nothing is erased (ADR-084).

-- AlterTable
ALTER TABLE "person_sensitive" ADD COLUMN     "address_erased_at" TIMESTAMPTZ(3),
ADD COLUMN     "birth_erased_at" TIMESTAMPTZ(3),
ADD COLUMN     "erasure_due_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "person_sensitive_erasure_due" ON "person_sensitive"("erasure_due_at") WHERE (erasure_due_at IS NOT NULL);
