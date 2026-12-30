-- The owner wants « Formation ECG » alone. Only the old default label is replaced: another one is
-- a choice, kept. The version still online shows whatever label is there.
UPDATE "reference_items"
SET "label" = 'Formation ECG', "updated_at" = now()
WHERE "code" = 'ECG' AND "label" = 'Formation ECG (réseau de secours)';
