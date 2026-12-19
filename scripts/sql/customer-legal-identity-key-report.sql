-- Read-only: customers whose legal identity key is missing, or who are the same
-- person or organisation stored in different formats (samlad åtgärdsplan
-- 2026-12-19, plan 4.3 punkt 4.2, "read-only-rapport över ogiltiga nycklar").
--
-- Matching on customers.legal_identity_key (migration 20261219451000 and
-- lib/customers/matchingService.ts) finds a customer stored as 10 or 12 digits.
-- A customer without a key is still found by the digit-only columns, but two
-- customers of one identity make every later match ambiguous until staff merge
-- them. Run before and after deploying the matching change.
-- Nothing here writes: the transaction is READ ONLY and ends with ROLLBACK.
-- The output holds ids, counts and reasons only, no identity numbers.
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/sql/customer-legal-identity-key-report.sql
-- or scripts/customer-identity-readonly-report.sh (both reports).

BEGIN TRANSACTION READ ONLY;

-- 1. Per company: customers with an identity value but no key, by reason.
SELECT 'missing_key' AS finding,
       c.company_id,
       CASE
         WHEN public.gridex_swedish_legal_identity_v1(c.org_number, c.personal_number,
                (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date) IS NULL
           THEN 'identity_format_or_date_invalid'
         WHEN EXISTS (SELECT 1 FROM public.data_attribution_anomalies a
                       WHERE a.company_id IS NOT DISTINCT FROM c.company_id
                         AND a.anomaly_kind = 'customer_identity_duplicate'
                         AND a.source_row_id = c.id
                         AND a.resolved_at IS NULL)
           THEN 'listed_duplicate'
         ELSE 'key_not_backfilled'
       END AS reason,
       count(*) AS customer_count,
       (array_agg(c.id ORDER BY c.created_at, c.id))[1:50] AS sample_customer_ids
  FROM public.customers c
 WHERE c.legal_identity_key IS NULL
   AND (nullif(btrim(c.personal_number), '') IS NOT NULL OR nullif(btrim(c.org_number), '') IS NOT NULL)
 GROUP BY 1, 2, 3
 ORDER BY 2, 3;

-- 2. One identity, several customers in the same company (any format, keyed or
-- not). These need a manual merge; matching reports them as ambiguous.
SELECT 'same_identity_several_customers' AS finding,
       x.company_id,
       count(*) AS customer_count,
       count(*) FILTER (WHERE x.legal_identity_key IS NULL) AS without_key,
       array_agg(x.id ORDER BY x.created_at, x.id) AS customer_ids
  FROM (
    SELECT c.id, c.company_id, c.created_at, c.legal_identity_key,
           public.gridex_swedish_legal_identity_v1(c.org_number, c.personal_number,
             (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date) AS computed_key
      FROM public.customers c
     WHERE c.merged_into_customer_id IS NULL
  ) x
 WHERE x.computed_key IS NOT NULL
 GROUP BY x.company_id, x.computed_key
HAVING count(*) > 1
 ORDER BY x.company_id, customer_count DESC;

-- 3. Stored key that no longer equals the key computed from the stored values.
SELECT 'stale_key' AS finding,
       c.company_id,
       count(*) AS customer_count,
       (array_agg(c.id ORDER BY c.created_at, c.id))[1:50] AS sample_customer_ids
  FROM public.customers c
 WHERE c.legal_identity_key IS NOT NULL
   AND c.legal_identity_key IS DISTINCT FROM public.gridex_swedish_legal_identity_v1(c.org_number, c.personal_number,
         (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)
 GROUP BY c.company_id
 ORDER BY c.company_id;

ROLLBACK;
