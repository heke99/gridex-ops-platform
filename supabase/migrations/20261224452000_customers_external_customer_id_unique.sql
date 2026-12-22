-- One customer per external customer id in a company (samlad åtgärdsplan
-- 2026-12-19, plan 4.3 punkt 4.5).
--
-- customers.external_customer_id had only a plain index, so the portal resolver
-- (lib/customer-portal/customerResolver.ts) could not tell a duplicate from a
-- match. This adds a unique index on (company_id, external_customer_id) for
-- non-blank values. The same external id in two companies stays allowed.
--
-- Fail closed, no data change: while any company holds two customers with the
-- same external id, the migration stops with the number of groups and the
-- affected company ids, and nothing is created, merged or deleted. List the
-- customers with the read-only scripts/sql/customer-external-id-duplicates.sql
-- (or scripts/customer-identity-readonly-report.sh external-id), resolve them
-- manually, then apply again.
BEGIN;

-- Writers wait until the index exists, so no duplicate can slip in between the
-- check and the build (CREATE INDEX takes the same lock).
LOCK TABLE public.customers IN SHARE MODE;

DO $qb11_external_id_duplicates$
DECLARE
  v_groups integer;
  v_customers integer;
  v_companies text;
BEGIN
  SELECT count(*), coalesce(sum(d.n), 0), string_agg(DISTINCT d.company_id::text, ', ')
    INTO v_groups, v_customers, v_companies
    FROM (
      SELECT c.company_id, c.external_customer_id, count(*) AS n
        FROM public.customers c
       WHERE nullif(btrim(c.external_customer_id), '') IS NOT NULL
       GROUP BY c.company_id, c.external_customer_id
      HAVING count(*) > 1
    ) d;
  IF v_groups > 0 THEN
    RAISE EXCEPTION 'customers_external_customer_id_duplicates_found: % external ids are used by % customers (companies: %)',
      v_groups, v_customers, v_companies
      USING ERRCODE = '23505',
            HINT = 'Run scripts/sql/customer-external-id-duplicates.sql (read-only), merge or correct the listed customers, then apply this migration again. Nothing was changed.';
  END IF;
END
$qb11_external_id_duplicates$;

CREATE UNIQUE INDEX IF NOT EXISTS customers_company_external_customer_id_uidx
  ON public.customers (company_id, external_customer_id)
  WHERE nullif(btrim(external_customer_id), '') IS NOT NULL;

DO $qb11_external_id_postflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = to_regclass('public.customers_company_external_customer_id_uidx')
       AND i.indrelid = 'public.customers'::regclass
       AND i.indisunique AND i.indisvalid
  ) THEN
    RAISE EXCEPTION 'customers_external_customer_id_unique_index_missing' USING ERRCODE = '42704';
  END IF;
END
$qb11_external_id_postflight$;

COMMENT ON INDEX public.customers_company_external_customer_id_uidx IS
  'One customer per non-blank external customer id in a company (plan 4.5). Duplicates are listed by scripts/sql/customer-external-id-duplicates.sql.';

COMMIT;
