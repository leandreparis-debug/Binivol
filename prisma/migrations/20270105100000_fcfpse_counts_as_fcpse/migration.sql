-- An FCFPSE counts as an FCPSE until its own expiry (ADR-094): Binitenue reads one more line,
-- under the code FCPSE, for each FCFPSE passed. Same columns and types: the version still online,
-- which does not read this view, and Binitenue go on as before.
-- Like the app: only for who passed the PSE, and an undated pass counts only when none is dated.
CREATE OR REPLACE VIEW binivol_share.qualifications AS
SELECT
  tr.id,
  tr.person_id,
  r.code,
  r.label,
  CASE
    WHEN tr.result = 'PASSED'
      AND tr.expires_at IS NOT NULL
      AND tr.expires_at < (now() AT TIME ZONE 'Europe/Paris')::date THEN 'EXPIRED'
    WHEN tr.result = 'PASSED' THEN 'VALID'
    ELSE 'IN_PROGRESS'
  END AS status,
  tr.date AS obtained_at,
  tr.expires_at AS valid_until,
  tr.updated_at::timestamptz AS updated_at
FROM training_records tr
JOIN reference_items r ON r.id = tr.reference_id
JOIN persons p ON p.id = tr.person_id
WHERE tr.cancelled_at IS NULL
  AND tr.result IN ('PASSED', 'REGISTERED', 'TO_CONFIRM')
  AND r.kind = 'TRAINING'
  AND p.status <> 'CANDIDATE' AND p.archived_at IS NULL
UNION ALL
SELECT
  tr.id || ':FCPSE',
  tr.person_id,
  fcpse.code,
  fcpse.label,
  CASE
    WHEN tr.expires_at < (now() AT TIME ZONE 'Europe/Paris')::date THEN 'EXPIRED'
    ELSE 'VALID'
  END,
  tr.date,
  tr.expires_at,
  tr.updated_at::timestamptz
FROM training_records tr
JOIN reference_items r ON r.id = tr.reference_id AND r.code = 'FCFPSE'
JOIN reference_items fcpse ON fcpse.code = 'FCPSE'
JOIN persons p ON p.id = tr.person_id
WHERE tr.cancelled_at IS NULL
  AND tr.result = 'PASSED'
  AND p.status <> 'CANDIDATE' AND p.archived_at IS NULL
  AND EXISTS (
    SELECT 1 FROM training_records pse JOIN reference_items pr ON pr.id = pse.reference_id
    WHERE pse.person_id = tr.person_id AND pr.code IN ('PSE', 'PSE1', 'PSE2')
      AND pse.result = 'PASSED' AND pse.cancelled_at IS NULL)
  AND (tr.date IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM training_records dated JOIN reference_items dr ON dr.id = dated.reference_id
    WHERE dated.person_id = tr.person_id AND dr.code IN ('FCPSE', 'FCFPSE')
      AND dated.result = 'PASSED' AND dated.cancelled_at IS NULL AND dated.date IS NOT NULL));
