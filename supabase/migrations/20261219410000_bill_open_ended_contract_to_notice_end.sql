-- Owner decision 2026-12-19: "Avtal som har tillsvidare fortsätter med fakturering enligt
-- uppsägningstid eller bekräftelse på upphört." A tillsvidare contract (no ends_at/end_date)
-- is not "unknown end, no extension" (20261219390000). Its last billable day is:
--   * with a registered customer notice: the notice-period end stored with the latest notice
--     receipt (gridex_contract_notice_receipts.receipts.planned_contract_end_on, derived by the
--     application's contract-notice rule when the notice was registered). A latest receipt
--     without a planned end (notice on an already final contract, or no derivable end) gives
--     no extension (fail closed);
--   * without a notice: no contract cap; the confirmed market end is the end.
-- ended_at is not read for a tillsvidare contract: the supply end stamps the civil end there.
-- Fixed-term contracts keep the 20261219390000 rule (earlier of ends_at/end_date and the
-- Stockholm day of ended_at). The market end, the ordinary supply end (terminated with
-- supply_end) and the move-out caps are unchanged: billing never runs past the confirmed
-- market end or a move-out.
--
-- New: gridex_billing_source.contract_last_billing_day_v1(contract) (NULL = no extension,
-- 'infinity' = no contract cap). Replaced: gridex_billing_source.market_end_extension_v1,
-- which now caps the window at that day. Store and gate bodies are unchanged.
-- Mirrored in lib/billing/contractBillingEnd.ts (engine, staff and portal views).
--
-- Fail closed: the helper body must be the exact 20261219390000 body (prosrc sha256
-- pre-image) or this migration's post-image (re-apply is a no-op).
BEGIN;
DO $open_ended_billing_pre$
DECLARE
  body_hash text;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO STRICT body_hash
  FROM pg_proc p
  WHERE p.oid='gridex_billing_source.market_end_extension_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure;
  IF body_hash NOT IN (
    '77e8e7709cf8e315962d5e96e221ef2e1e92cce9dedcde993ea42e2b85e551e8',
    'c60aae7809131d300fd6bd7c2091471d214b4dca0b4455ce9988ebf9a5ee82ad'
  ) THEN
    RAISE EXCEPTION 'open_ended_billing_preimage_changed:gridex_billing_source.market_end_extension_v1' USING ERRCODE='55000';
  END IF;
END
$open_ended_billing_pre$;

CREATE OR REPLACE FUNCTION gridex_billing_source.contract_last_billing_day_v1(contract public.customer_contracts)
RETURNS date
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT CASE
    WHEN nullif(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),'') IS NOT NULL THEN least(
      left(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),10)::date,
      (nullif(to_jsonb(contract)->>'ended_at','')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date)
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

CREATE OR REPLACE FUNCTION gridex_billing_source.market_end_extension_v1(
  period public.customer_supply_periods, contract public.customer_contracts, start_at timestamptz, end_at timestamptz)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT coalesce(
    period.end_date IS NOT NULL
    AND end_at>((period.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
    AND end_at<=((gridex_billing_source.contract_last_billing_day_v1(contract)+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
    AND coalesce(period.metadata->>'planned_end_reason','')<>'move_out'
    AND gridex_billing_source.ordinary_ended_supply_v1(period,contract,start_at,end_at)
    AND NOT EXISTS (
      SELECT FROM public.customer_sites site
      WHERE site.company_id=period.company_id AND site.id IN (contract.customer_site_id,contract.site_id)
        AND site.move_out_date IS NOT NULL
        AND ((site.move_out_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
    AND NOT EXISTS (
      SELECT FROM public.customers customer
      WHERE customer.company_id=period.company_id AND customer.id=period.customer_id
        AND customer.moved_out_at IS NOT NULL
        AND ((customer.moved_out_at+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at),
    false)
$body$;
REVOKE ALL ON FUNCTION gridex_billing_source.market_end_extension_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)
FROM PUBLIC,anon,authenticated,service_role;

DO $open_ended_billing_post$
BEGIN
  IF (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    FROM pg_proc p
    WHERE p.oid='gridex_billing_source.market_end_extension_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure
  ) IS DISTINCT FROM 'c60aae7809131d300fd6bd7c2091471d214b4dca0b4455ce9988ebf9a5ee82ad'
  OR (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    FROM pg_proc p
    WHERE p.oid='gridex_billing_source.contract_last_billing_day_v1(public.customer_contracts)'::regprocedure
  ) IS DISTINCT FROM '4a5d8764a90775b6c7130051c57d5f34485c2692069bb1de51ff49c7929b6500' THEN
    RAISE EXCEPTION 'open_ended_billing_postimage_changed:gridex_billing_source.market_end_extension_v1' USING ERRCODE='55000';
  END IF;
END
$open_ended_billing_post$;
COMMIT;
