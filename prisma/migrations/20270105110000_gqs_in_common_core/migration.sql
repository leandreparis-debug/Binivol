-- The GQS is asked of everybody (ADR-095). An old default of CORE_TRAINING_CODES lacks it: it is
-- added after CRB, only when the value is exactly that default. Any other value is a choice, kept.
-- The version still online stands it: it asks the GQS of trainees only.
UPDATE "settings"
SET "value" = '["CRB", "GQS", "TCAU", "TCAS"]'::jsonb, "updated_at" = now()
WHERE "key" = 'CORE_TRAINING_CODES' AND "value" = '["CRB", "TCAU", "TCAS"]'::jsonb;
