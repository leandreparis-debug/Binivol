-- « Assistant de formation » is a skill, like « Initiateur GQS », no longer a function (lot 13,
-- ADR-091). Data only: no table nor column changes.
--
-- The seed only adds missing reference items, so the existing one is changed here. `managed_by`
-- is emptied in the same step: only a function may have one
-- (reference_items_managed_by_functions_only).
--
-- An appointment must point to a function (appointments_reference_is_function). If somebody was
-- ever appointed, even cancelled, nothing changes. The previous version is still online while
-- this runs: the lock makes an appointment being entered wait, then it is refused. That version
-- reads the item as any other training.
--
-- Running it again, or on a database without this item, changes nothing.

DO $$
DECLARE
  moment CONSTANT timestamptz(3) := now();
  who CONSTANT text := 'Mise à jour';
  item record;
BEGIN
  -- Behind a long transaction, it gives up after 5 s, nothing done (docs/deploy.md).
  PERFORM set_config('lock_timeout', '5s', true);
  LOCK TABLE appointments IN SHARE MODE;

  SELECT r.id, r.managed_by INTO item
  FROM reference_items r
  WHERE r.code = 'ASSIST_FORM' AND r.kind = 'FUNCTION'
    AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.reference_id = r.id)
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE reference_items SET kind = 'TRAINING', managed_by = '{}', updated_at = moment
  WHERE id = item.id;

  INSERT INTO audit_logs
    (id, at, actor_label, action, entity, entity_id, field, old_value, new_value)
  VALUES (gen_random_uuid()::text, moment, who, 'UPDATE', 'ReferenceItem', item.id,
          'kind', '"FUNCTION"', '"TRAINING"');
  IF cardinality(item.managed_by) > 0 THEN
    INSERT INTO audit_logs
      (id, at, actor_label, action, entity, entity_id, field, old_value, new_value)
    VALUES (gen_random_uuid()::text, moment, who, 'UPDATE', 'ReferenceItem', item.id,
            'managedBy', to_jsonb(item.managed_by), '[]');
  END IF;
END
$$;
