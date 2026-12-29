-- Same rights for every active account (lot 2). Data only: no table nor column changes.
--
-- Why: until now an active account without any row in user_profiles could not sign in. From now
-- on every active account has all the rights, whatever its functions. Without this step, those
-- blocked accounts would silently receive full access. They are deactivated before the new
-- version starts.
--
-- Afterwards an account without function is normal and stays active: this runs only once.
-- To give access back to somebody: Administration, Comptes, « Réactiver ».
--
-- Each account is left as « Désactiver » leaves it (setActive and releaseTodosOfUser, compared
-- by src/test/db/deactivateAccountsMigration.db.test.ts): sessions deleted, assignments of
-- « À faire » removed, a task left with nobody given back to its author, a project without
-- another OWNER handed to its oldest active member, and every change in audit_logs with the
-- label « Mise à jour ».
--
-- If no active account has a profile, no active account remains. Nobody loses an access, since
-- none of them could sign in before either, but nobody can open Comptes. Run
-- `pnpm admin:grant <email>` on the server (docs/auth.md): it reactivates the account, or
-- creates it, and prints an access link. To know beforehand, count the accounts that will stay:
--   SELECT count(*) FROM users u
--   WHERE u.active AND EXISTS (SELECT 1 FROM user_profiles p WHERE p.user_id = u.id);
--
-- On a database without such accounts (or an empty one), nothing changes.

DO $$
DECLARE
  moment CONSTANT timestamptz(3) := now();
  -- Dates are written in the audit log as ISO strings, like the application does.
  moment_json CONSTANT jsonb :=
    to_jsonb(to_char(moment AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  who CONSTANT text := 'Mise à jour';
  account record;
  assignment record;
  project record;
  heir record;
  back_id text;
  back_position integer;
BEGIN
  FOR account IN
    SELECT u.id FROM users u
    WHERE u.active AND NOT EXISTS (SELECT 1 FROM user_profiles p WHERE p.user_id = u.id)
    ORDER BY u.id
  LOOP
    DELETE FROM sessions WHERE user_id = account.id;

    FOR assignment IN
      SELECT a.id, a.todo_id, t.owner_id
      FROM todo_assignees a JOIN todos t ON t.id = a.todo_id
      WHERE a.user_id = account.id AND a.removed_at IS NULL
      ORDER BY a.id
    LOOP
      UPDATE todo_assignees SET removed_at = moment WHERE id = assignment.id;
      INSERT INTO audit_logs (id, at, actor_label, action, entity, entity_id, field, new_value)
      VALUES (gen_random_uuid()::text, moment, who, 'UPDATE', 'TodoAssignee', assignment.id,
              'removedAt', moment_json);

      IF assignment.owner_id <> account.id AND NOT EXISTS (
        SELECT 1 FROM todo_assignees WHERE todo_id = assignment.todo_id AND removed_at IS NULL
      ) THEN
        back_id := gen_random_uuid()::text;
        SELECT COALESCE(min(position), 1) - 1 INTO back_position
        FROM todo_assignees WHERE user_id = assignment.owner_id AND removed_at IS NULL;
        INSERT INTO todo_assignees (id, todo_id, user_id, assigned_at, position)
        VALUES (back_id, assignment.todo_id, assignment.owner_id, moment, back_position);
        INSERT INTO audit_logs (id, at, actor_label, action, entity, entity_id, new_value)
        VALUES (gen_random_uuid()::text, moment, who, 'CREATE', 'TodoAssignee', back_id,
                jsonb_build_object(
                  'todoId', assignment.todo_id, 'userId', assignment.owner_id,
                  'assignedById', NULL, 'assignedAt', moment_json,
                  'removedAt', NULL, 'position', back_position));
      END IF;
    END LOOP;

    FOR project IN
      SELECT m.project_id FROM todo_project_members m
      WHERE m.user_id = account.id AND m.removed_at IS NULL AND m.role = 'OWNER'
        AND NOT EXISTS (
          SELECT 1 FROM todo_project_members o JOIN users u ON u.id = o.user_id
          WHERE o.project_id = m.project_id AND o.removed_at IS NULL AND o.role = 'OWNER'
            AND o.user_id <> account.id AND u.active)
    LOOP
      SELECT m.id INTO heir
      FROM todo_project_members m JOIN users u ON u.id = m.user_id
      WHERE m.project_id = project.project_id AND m.removed_at IS NULL
        AND m.user_id <> account.id AND u.active
      ORDER BY m.added_at, m.id
      LIMIT 1;
      CONTINUE WHEN NOT FOUND;
      UPDATE todo_project_members SET role = 'OWNER' WHERE id = heir.id;
      INSERT INTO audit_logs
        (id, at, actor_label, action, entity, entity_id, field, old_value, new_value)
      VALUES (gen_random_uuid()::text, moment, who, 'UPDATE', 'TodoProjectMember', heir.id,
              'role', '"MEMBER"', '"OWNER"');
    END LOOP;

    UPDATE users SET active = false, updated_by_id = NULL, updated_at = moment
    WHERE id = account.id;
    INSERT INTO audit_logs
      (id, at, actor_label, action, entity, entity_id, field, old_value, new_value)
    VALUES (gen_random_uuid()::text, moment, who, 'UPDATE', 'User', account.id,
            'active', 'true', 'false');
  END LOOP;
END
$$;
