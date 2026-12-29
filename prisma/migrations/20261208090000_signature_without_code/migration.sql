-- Signature without an e-mail code (ADR-072).
-- The volunteer and the legal guardian sign from the personal dossier link:
-- new method DOSSIER_LINK. OTP_EMAIL and the otp_challenges table stay, as
-- the proof of the signatures made with a code before this change.

-- AlterEnum
ALTER TYPE "SignatureMethod" ADD VALUE 'DOSSIER_LINK';

-- AlterTable: the method is always given by the code, no default.
ALTER TABLE "signatures" ALTER COLUMN "method" DROP DEFAULT;
