-- Owner decision 2026-12-19: a fixed-term contract ended by its supply end is billed to the
-- earlier of the confirmed market end and the contract end, and that contract end is the
-- agreed term (ends_at/end_date). The supply-end follow-up stamps ended_at with the civil
-- supply end, so the 20261219390000 rule (earlier of ends_at and ended_at) never extended.
-- For a contract terminated with supply_end the last billable day is now ends_at; every
-- other contract keeps the earlier of ends_at and ended_at. Tillsvidare contracts keep the
-- 20261219410000 rule (notice-period end from the latest notice receipt, no cap without a
-- notice). Move-out and other terminations are still never extended
-- (market_end_extension_v1 and ordinary_ended_supply_v1 are unchanged).
--
-- New, so the application uses the database's own values and never disagrees with it:
--   * gridex_billing_source.supply_billing_end_v1(period, contract): the last billing day
--     and its basis (notice_period_end, contract_end, market_end, supply_end, move_out);
--   * public.gridex_read_contract_billing_ends_v1(company, contract ids): per contract the
--     contract's last billable day (date, 'infinity' or NULL) and the billing end above.
--     SECURITY DEFINER, service_role only, scoped to the company and at most 100 contracts.
--
-- Fail closed: contract_last_billing_day_v1 must be the exact 20261219410000 body (prosrc
-- sha256) or this migration's post-image (re-apply is a no-op).
BEGIN;
DO $fixed_term_billing_pre$
DECLARE
  body_hash text;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO STRICT body_hash
  FROM pg_proc p
  WHERE p.oid='gridex_billing_source.contract_last_billing_day_v1(public.customer_contracts)'::regprocedure;
  IF body_hash NOT IN (
    '4a5d8764a90775b6c7130051c57d5f34485c2692069bb1de51ff49c7929b6500',
    'c6719ce3112a04358c45d0929733dcc6afdae38a35e0e1efe2070370ae8b553c'
  ) THEN
    RAISE EXCEPTION 'fixed_term_billing_preimage_changed:gridex_billing_source.contract_last_billing_day_v1' USING ERRCODE='55000';
  END IF;
END
$fixed_term_billing_pre$;

CREATE OR REPLACE FUNCTION gridex_billing_source.contract_last_billing_day_v1(contract public.customer_contracts)
RETURNS date
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT CASE
    WHEN nullif(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),'') IS NOT NULL THEN CASE
      WHEN contract.status='terminated' AND contract.termination_reason='supply_end'
        THEN left(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),10)::date
      ELSE least(
        left(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),10)::date,
        (nullif(to_jsonb(contract)->>'ended_at','')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date) END
    ELSE nullif(coalesce((
      SELECT CASE WHEN event.id IS NULL THEN '-infinity'::date
        ELSE coalesce(receipt.planned_contract_end_on,'-infinity'::date) END
      FROM gridex_contract_notice_receipts.receipts receipt
      LEFT JOIN public.customer_contract_events event
        ON event.id=receipt.event_id AND event.company_id=receipt.company_id
        AND event.customer_id=receipt.customer_id AND event.customer_contract_id=receipt.contract_id
        AND event.event_type='termination_notice_received'
      WHERE receipt.company_id=contract.company_id AND receipt.customer_id=contract.customer_id
        AND receipt.contract_id=contract.id
      ORDER BY receipt.recorded_order DESC
      LIMIT 1),'infinity'::date),'-infinity'::date)
  END
$body$;
REVOKE ALL ON FUNCTION gridex_billing_source.contract_last_billing_day_v1(public.customer_contracts)
FROM PUBLIC,anon,authenticated,service_role;

-- The last billed day of a contract's supply (inclusive) and why. An ended supply runs to the
-- civil end, or to the confirmed market end when that is later and the contract was ended by
-- its supply end, capped at the contract's last billable day; a supply still running ends at
-- the contract's last billable day when one is known. A move-out day always caps.
CREATE OR REPLACE FUNCTION gridex_billing_source.supply_billing_end_v1(
  period public.customer_supply_periods, contract public.customer_contracts)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $body$
  WITH facts AS (
    SELECT
      CASE WHEN period.status IN ('ending','ended') THEN period.end_date END AS civil,
      CASE WHEN period.status='ended' AND isfinite(period.market_end_at)
        THEN ((period.market_end_at-'1 microsecond'::interval) AT TIME ZONE 'Europe/Stockholm')::date END AS market,
      gridex_billing_source.contract_last_billing_day_v1(contract) AS cap,
      CASE WHEN nullif(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),'') IS NOT NULL
        THEN 'contract_end' ELSE 'notice_period_end' END AS cap_basis,
      coalesce(contract.status='terminated' AND contract.termination_reason='supply_end'
        AND contract.company_id=period.company_id AND contract.customer_id=period.customer_id
        AND coalesce(period.metadata->>'planned_end_reason','')<>'move_out', false) AS extensible,
      (SELECT min(day) FROM (VALUES
        (CASE WHEN period.metadata->>'planned_end_reason'='move_out' THEN period.end_date END),
        (CASE WHEN contract.termination_reason='move_out' AND contract.customer_id=period.customer_id
          THEN coalesce((contract.ended_at AT TIME ZONE 'Europe/Stockholm')::date,
            left(nullif(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),''),10)::date,
            period.end_date) END),
        ((SELECT min(site.move_out_date) FROM public.customer_sites site
          WHERE site.company_id=contract.company_id AND site.id IN (contract.customer_site_id,contract.site_id))),
        ((SELECT min(customer.moved_out_at::date) FROM public.customers customer
          WHERE customer.company_id=contract.company_id AND customer.id=contract.customer_id))
      ) move_out(day)) AS move_out
  ), billed AS (
    SELECT move_out, CASE
      WHEN civil IS NOT NULL AND market IS NOT NULL AND market>civil AND extensible AND cap IS NOT NULL AND cap>civil
        THEN CASE WHEN cap<market THEN jsonb_build_object('last_day',cap,'basis',cap_basis)
          ELSE jsonb_build_object('last_day',market,'basis','market_end') END
      WHEN civil IS NOT NULL AND (market IS NULL OR civil<=market) THEN jsonb_build_object('last_day',civil,'basis','supply_end')
      WHEN market IS NOT NULL THEN jsonb_build_object('last_day',market,'basis','market_end')
      WHEN isfinite(cap) THEN jsonb_build_object('last_day',cap,'basis',cap_basis)
      ELSE jsonb_build_object('last_day',NULL,'basis',NULL) END AS result
    FROM facts
  )
  SELECT CASE WHEN move_out IS NOT NULL AND (result->>'last_day' IS NULL OR move_out<(result->>'last_day')::date)
    THEN jsonb_build_object('last_day',move_out,'basis','move_out') ELSE result END
  FROM billed
$body$;
REVOKE ALL ON FUNCTION gridex_billing_source.supply_billing_end_v1(public.customer_supply_periods,public.customer_contracts)
FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.gridex_read_contract_billing_ends_v1(p_company_id uuid, p_contract_ids uuid[])
RETURNS TABLE(contract_id uuid, customer_id uuid, contract_last_day text, billing_last_day date, billing_end_basis text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $body$
  SELECT ct.id, ct.customer_id, gridex_billing_source.contract_last_billing_day_v1(ct)::text,
    (billing.result->>'last_day')::date, billing.result->>'basis'
  FROM public.customer_contracts ct
  LEFT JOIN LATERAL (
    SELECT sp FROM public.customer_supply_periods sp
    WHERE sp.company_id=ct.company_id AND sp.contract_id=ct.id AND sp.customer_id=ct.customer_id
      AND sp.status IS DISTINCT FROM 'cancelled'
    ORDER BY sp.start_date DESC NULLS LAST, sp.id DESC
    LIMIT 1
  ) latest ON true
  CROSS JOIN LATERAL (SELECT gridex_billing_source.supply_billing_end_v1(latest.sp, ct) AS result) billing
  WHERE p_company_id IS NOT NULL AND coalesce(cardinality(p_contract_ids),0) BETWEEN 1 AND 100
    AND ct.company_id=p_company_id AND ct.id=ANY(p_contract_ids)
$body$;
REVOKE ALL ON FUNCTION public.gridex_read_contract_billing_ends_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_read_contract_billing_ends_v1(uuid,uuid[]) TO service_role;

DO $fixed_term_billing_post$
BEGIN
  IF (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p
    WHERE p.oid='gridex_billing_source.contract_last_billing_day_v1(public.customer_contracts)'::regprocedure
  ) IS DISTINCT FROM 'c6719ce3112a04358c45d0929733dcc6afdae38a35e0e1efe2070370ae8b553c'
  OR (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p
    WHERE p.oid='gridex_billing_source.supply_billing_end_v1(public.customer_supply_periods,public.customer_contracts)'::regprocedure
  ) IS DISTINCT FROM '01f28909e6560997cea5325963898185d150629c08e69adbc9944a8341044103'
  OR (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p
    WHERE p.oid='public.gridex_read_contract_billing_ends_v1(uuid,uuid[])'::regprocedure AND p.prosecdef
  ) IS DISTINCT FROM '3ec5ee684674b0e107dd61d0aa1caf7f2dbd6ece2cb89b4da4513031a19ac23f' THEN
    RAISE EXCEPTION 'fixed_term_billing_postimage_changed' USING ERRCODE='55000';
  END IF;
END
$fixed_term_billing_post$;
COMMIT;
