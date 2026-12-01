-- OPS-1711-67: a blocked customer_operation_task is actionable (lib/operations/actionableStatus.ts)
-- and open on the operations task page, but the work-queue summary view selected
-- only open/new/pending/action_required. Add 'blocked' to that one predicate.
-- The rest of the current invoker view (from 20261123215000) is kept byte-for-byte:
-- the definition is read from the catalog and exactly one predicate is replaced.
DO $migration$
DECLARE
  queue_view oid := to_regclass('public.gridex_work_queue_v');
  prior_search_path text := current_setting('search_path');
  old_predicate constant text := '(cot.status = ANY (ARRAY[''open''::text, ''new''::text, ''pending''::text, ''action_required''::text]))';
  new_predicate constant text := '(cot.status = ANY (ARRAY[''open''::text, ''new''::text, ''pending''::text, ''action_required''::text, ''blocked''::text]))';
  current_definition text;
BEGIN
  PERFORM set_config('search_path', 'pg_catalog,pg_temp', true);
  IF queue_view IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = queue_view AND relkind = 'v' AND reloptions = ARRAY['security_invoker=true']
  ) THEN
    RAISE EXCEPTION 'gridex_work_queue_view_predecessor_changed';
  END IF;

  current_definition := pg_get_viewdef(queue_view, false);
  IF (length(current_definition) - length(replace(current_definition, old_predicate, ''))) <> length(old_predicate) THEN
    RAISE EXCEPTION 'gridex_work_queue_view_task_predicate_changed';
  END IF;

  EXECUTE 'CREATE OR REPLACE VIEW public.gridex_work_queue_v WITH (security_invoker=''true'') AS '
    || replace(current_definition, old_predicate, new_predicate);

  PERFORM set_config('search_path', prior_search_path, true);
END
$migration$;
