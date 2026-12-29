-- A skill or a language without a level (lot 10): the online dossier no longer asks for one.
-- "level" stays compulsory, because the previous version cannot read an empty value. When the
-- dossier gave no level, a default is stored there and "level_declared" is false: the person
-- page and the GDPR export then show no level.
--
-- Additive only. Every existing row keeps its level, declared. The previous version ignores
-- these columns: what it adds gets the default, true, and it always gives a level.

-- AlterTable
ALTER TABLE "person_languages" ADD COLUMN     "level_declared" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "person_skills" ADD COLUMN     "level_declared" BOOLEAN NOT NULL DEFAULT true;
