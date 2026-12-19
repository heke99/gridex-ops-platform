-- Owner decision 2026-12-19: an ended supply is billed to the Ediel-confirmed market end
-- (Z05), but NEVER past the contract's end, and never after the customer's move-out.
-- Billing end = min(market end, contract end), earlier on a move-out. Running past the
-- supply period's civil end is allowed up to the market end only while still inside
-- the contract.
--
-- 20261219341000 let gridex_store_billing_underlay and gridex_set_metering_billing_gate
-- accept a consumption window past sp.end_date OR ct.ends_at whenever
-- gridex_billing_source.market_end_extension_v1 holds. This forward migration replaces
-- only that helper: it now also requires the window to end on or before the contract's
-- end (the earlier of ends_at/end_date and, for the terminated contract, the Stockholm
-- civil date of ended_at; same rule as the application's contract coverage). A contract
-- without a known end gives no extension (fail closed). The store and gate bodies are
-- unchanged, so their ct.ends_at clause can no longer be bypassed: consumption past the
-- contract end is refused even when the market end is later.
--
-- Fail closed: the helper body must be the exact 20261219341000 body (prosrc sha256
-- pre-image) or this migration's post-image (re-apply is a no-op).
BEGIN;
DO $market_end_cap_pre$
DECLARE
  body_hash text;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO STRICT body_hash
  FROM pg_proc p
  WHERE p.oid='gridex_billing_source.market_end_extension_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure;
  IF body_hash NOT IN (
    '4bce5ab9371bc275699aacd87651e617b4c8ce22d0e01ab2025a2a8060035e5b',
    '77e8e7709cf8e315962d5e96e221ef2e1e92cce9dedcde993ea42e2b85e551e8'
  ) THEN
    RAISE EXCEPTION 'market_end_cap_preimage_changed:gridex_billing_source.market_end_extension_v1' USING ERRCODE='55000';
  END IF;
END
$market_end_cap_pre$;

CREATE OR REPLACE FUNCTION gridex_billing_source.market_end_extension_v1(
  period public.customer_supply_periods, contract public.customer_contracts, start_at timestamptz, end_at timestamptz)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT coalesce(
    period.end_date IS NOT NULL
    AND end_at>((period.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
    AND end_at<=((least(
      left(nullif(coalesce(to_jsonb(contract)->>'ends_at',to_jsonb(contract)->>'end_date'),''),10)::date,
      (nullif(to_jsonb(contract)->>'ended_at','')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date
    )+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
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

DO $market_end_cap_post$
BEGIN
  IF (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    FROM pg_proc p
    WHERE p.oid='gridex_billing_source.market_end_extension_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure
  ) IS DISTINCT FROM '77e8e7709cf8e315962d5e96e221ef2e1e92cce9dedcde993ea42e2b85e551e8' THEN
    RAISE EXCEPTION 'market_end_cap_postimage_changed:gridex_billing_source.market_end_extension_v1' USING ERRCODE='55000';
  END IF;
END
$market_end_cap_post$;
COMMIT;
