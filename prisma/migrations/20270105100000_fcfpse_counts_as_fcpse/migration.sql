-- An FCFPSE counts as an FCPSE until its own expiry (ADR-094): Binitenue reads it under the code
-- FCPSE. Same columns and types: the version still online, which does not read this view, and
-- Binitenue go on as before.
--
-- Like the app (`heldFrom`): only for who passed the PSE; of each training the most recent pass
-- counts, a dated one before an undated one; then the dated one, then the one valid the longest,
-- the FCPSE itself on a tie.
--
-- `instead`: the people whose FCFPSE decides, with that pass. Their line FCPSE is the one of the
-- FCFPSE, and it replaces the FCPSE they passed: never an expired line beside a valid one.
-- Nothing else changes: everybody else keeps every line as it is written.
--
-- Waiting behind a long read would make Binitenue wait too: it gives up after 5 s (docs/deploy.md).
DO $migration$
BEGIN
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE VIEW binivol_share.qualifications AS
WITH counting AS (
  SELECT DISTINCT ON (tr.person_id, r.code)
    tr.id, tr.person_id, r.code, tr.date, tr.expires_at, tr.updated_at
  FROM training_records tr
  JOIN reference_items r ON r.id = tr.reference_id
  WHERE r.code IN ('FCPSE', 'FCFPSE') AND tr.result = 'PASSED' AND tr.cancelled_at IS NULL
  ORDER BY tr.person_id, r.code, tr.date DESC NULLS LAST, tr.expires_at DESC NULLS FIRST, tr.id
), instead AS (
  SELECT f.*
  FROM counting f
  LEFT JOIN counting own ON own.person_id = f.person_id AND own.code = 'FCPSE'
  WHERE f.code = 'FCFPSE'
    AND (own.id IS NULL
      OR (f.date IS NOT NULL AND own.date IS NULL)
      OR ((f.date IS NULL) = (own.date IS NULL)
        AND COALESCE(f.expires_at, 'infinity'::date) > COALESCE(own.expires_at, 'infinity'::date)))
    AND EXISTS (
      SELECT 1 FROM training_records pse JOIN reference_items pr ON pr.id = pse.reference_id
      WHERE pse.person_id = f.person_id AND pr.code IN ('PSE', 'PSE1', 'PSE2')
        AND pse.result = 'PASSED' AND pse.cancelled_at IS NULL)
)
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
  AND NOT (r.code = 'FCPSE' AND tr.result = 'PASSED'
    AND EXISTS (SELECT 1 FROM instead i WHERE i.person_id = tr.person_id))
UNION ALL
SELECT
  i.id || ':FCPSE',
  i.person_id,
  fcpse.code,
  fcpse.label,
  CASE
    WHEN i.expires_at < (now() AT TIME ZONE 'Europe/Paris')::date THEN 'EXPIRED'
    ELSE 'VALID'
  END,
  i.date,
  i.expires_at,
  i.updated_at::timestamptz
FROM instead i
JOIN reference_items fcpse ON fcpse.code = 'FCPSE'
JOIN persons p ON p.id = i.person_id
WHERE p.status <> 'CANDIDATE' AND p.archived_at IS NULL;

END $migration$;
