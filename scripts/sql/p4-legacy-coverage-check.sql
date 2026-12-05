-- P4 zero-miss monitoring (SELECT-only; no writes, safe on production read replicas/SQL editor).
-- For every legacy masterdata audit row (log_masterdata_change -> masterdata_audit_log) in the window,
-- look for the P4 counterpart (gridex_audit_critical_row_change -> audit_logs): same table, entity id and
-- operation, created within +-2 seconds. Legacy UPDATE rows that only changed the bookkeeping columns which
-- P4 deliberately skips (20261207100100) are excluded, using the same column lists.
-- The legacy triggers may only be disabled after this returns missing = 0 for all four tables for >= 30 days.
-- Change the window in params (default 30 days).
WITH params AS (
  SELECT now() - interval '30 days' AS since
),
legacy AS (
  SELECT l.id, l.entity_type, l.entity_id, l.action, l.created_at, l.old_data, l.new_data
    FROM public.masterdata_audit_log l, params
   WHERE l.created_at >= params.since
     AND l.entity_type IN ('customer_sites', 'metering_points', 'grid_owners', 'customer_internal_notes')
),
comparable AS (
  SELECT legacy.*,
         CASE legacy.entity_type
           WHEN 'grid_owners' THEN ARRAY['updated_at', 'verification_checked_at']
           WHEN 'customer_internal_notes' THEN ARRAY['updated_at']
         END AS bookkeeping
    FROM legacy
),
expected AS (
  SELECT c.*
    FROM comparable c
   WHERE NOT (
     c.action = 'update' AND c.bookkeeping IS NOT NULL
     AND (CASE WHEN c.entity_type = 'grid_owners' AND jsonb_typeof(c.old_data -> 'verification_metadata') = 'object'
               THEN jsonb_set(c.old_data - c.bookkeeping, '{verification_metadata}',
                              (c.old_data -> 'verification_metadata') - 'o6_4_role_aware_readiness_at')
               ELSE c.old_data - c.bookkeeping END)
       = (CASE WHEN c.entity_type = 'grid_owners' AND jsonb_typeof(c.new_data -> 'verification_metadata') = 'object'
               THEN jsonb_set(c.new_data - c.bookkeeping, '{verification_metadata}',
                              (c.new_data -> 'verification_metadata') - 'o6_4_role_aware_readiness_at')
               ELSE c.new_data - c.bookkeeping END)
   )
),
paired AS (
  SELECT e.entity_type, e.action,
         EXISTS (
           SELECT 1 FROM public.audit_logs a
            WHERE a.entity_type = e.entity_type
              AND a.entity_id = e.entity_id::text
              AND a.action = e.entity_type || '_' || e.action
              AND a.metadata ->> 'source' = 'gridex_audit_critical_row_change'
              AND a.created_at BETWEEN e.created_at - interval '2 seconds' AND e.created_at + interval '2 seconds'
         ) AS has_p4
    FROM expected e
),
tables_ops AS (
  SELECT t.entity_type, o.action
    FROM unnest(ARRAY['customer_sites', 'metering_points', 'grid_owners', 'customer_internal_notes']) AS t(entity_type)
   CROSS JOIN unnest(ARRAY['insert', 'update', 'delete']) AS o(action)
)
SELECT tables_ops.entity_type AS table_name,
       tables_ops.action AS operation,
       (SELECT count(*) FROM legacy l WHERE l.entity_type = tables_ops.entity_type AND l.action = tables_ops.action) AS legacy_rows,
       count(p.*) AS expected_p4_rows,
       count(p.*) FILTER (WHERE p.has_p4) AS matched,
       count(p.*) FILTER (WHERE NOT p.has_p4) AS missing
  FROM tables_ops
  LEFT JOIN paired p ON p.entity_type = tables_ops.entity_type AND p.action = tables_ops.action
 GROUP BY tables_ops.entity_type, tables_ops.action
 ORDER BY 1, 2;
