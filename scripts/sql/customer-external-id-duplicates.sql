-- Read-only: customers that share one external_customer_id inside one company
-- (samlad åtgärdsplan 2026-12-19, plan 4.3 punkt 4.5).
--
-- Run before migration 20261219452000_customers_external_customer_id_unique.sql.
-- That migration stops (and changes nothing) while any group below exists.
-- Nothing here writes: the transaction is READ ONLY and ends with ROLLBACK.
-- The output holds ids and counts only, no names or identity numbers; the
-- external id itself is shown so staff can find the source record.
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/sql/customer-external-id-duplicates.sql
-- or scripts/customer-identity-readonly-report.sh (both reports).

BEGIN TRANSACTION READ ONLY;

-- 1. Exact duplicates: these block the unique index.
SELECT 'exact_duplicate' AS finding,
       c.company_id,
       c.external_customer_id,
       count(*) AS customer_count,
       array_agg(c.id ORDER BY c.created_at, c.id) AS customer_ids,
       array_agg(c.customer_number ORDER BY c.created_at, c.id) AS customer_numbers,
       array_agg(c.status ORDER BY c.created_at, c.id) AS statuses,
       array_agg(c.merged_into_customer_id ORDER BY c.created_at, c.id) AS merged_into_customer_ids
  FROM public.customers c
 WHERE nullif(btrim(c.external_customer_id), '') IS NOT NULL
 GROUP BY c.company_id, c.external_customer_id
HAVING count(*) > 1
 ORDER BY c.company_id, c.external_customer_id;

-- 2. Near duplicates (same value apart from case or surrounding spaces). They do
-- not block the index, but the portal and imports may treat them as one customer.
SELECT 'near_duplicate' AS finding,
       c.company_id,
       lower(btrim(c.external_customer_id)) AS normalized_external_customer_id,
       count(*) AS customer_count,
       count(DISTINCT c.external_customer_id) AS distinct_spellings,
       array_agg(c.id ORDER BY c.created_at, c.id) AS customer_ids
  FROM public.customers c
 WHERE nullif(btrim(c.external_customer_id), '') IS NOT NULL
 GROUP BY c.company_id, lower(btrim(c.external_customer_id))
HAVING count(DISTINCT c.external_customer_id) > 1
 ORDER BY c.company_id, 3;

ROLLBACK;
