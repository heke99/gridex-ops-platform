-- Owner decision 2026-12-19 (10): an ended supply is billed up to the Ediel-confirmed
-- market end (Z05) when that is later than the supply period's and the contract's civil
-- end, except when the customer moved out before the market end: then billing stops at
-- the move-out day. Nothing is ever billed after a move-out.
--
-- gridex_billing_source.market_end_extension_v1 is true only for an ordinary ended
-- supply (ordinary_ended_supply_v1: status ended, contract terminated with
-- termination_reason supply_end, qualified Z04/Z05 sources, end_at <= market_end_at)
-- whose window runs past the civil end, with no planned move-out end and no stored
-- move-out (site move_out_date or customer moved_out_at, the last supplied day) before
-- end_at. Only then do the store and the billing gate accept a consumption window after
-- sp.end_date / ct.ends_at. The price snapshot's valid_to is still enforced.
--
-- Fail closed: each body must be the exact current body (prosrc sha256 pre-image) or
-- the already-forwarded post-image (re-apply is a no-op); each anchor occurs once.
BEGIN;
CREATE OR REPLACE FUNCTION gridex_billing_source.market_end_extension_v1(
  period public.customer_supply_periods, contract public.customer_contracts, start_at timestamptz, end_at timestamptz)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT coalesce(
    period.end_date IS NOT NULL
    AND end_at>((period.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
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

DO $market_end_store$
DECLARE
  target constant regprocedure := 'public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)'::regprocedure;
  body text;
  definition text;
  body_hash text;
  old_1 constant text := $old_1$OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)$old_1$;
  new_1 constant text := $new_1$OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at
   AND NOT coalesce(p_underlay->>'energy_direction'='consumption' AND gridex_billing_source.market_end_extension_v1(sp,ct,start_at,end_at),false))$new_1$;
  old_2 constant text := $old_2$OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)$old_2$;
  new_2 constant text := $new_2$OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at
   AND NOT coalesce(p_underlay->>'energy_direction'='consumption' AND gridex_billing_source.market_end_extension_v1(sp,ct,start_at,end_at),false))$new_2$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body,definition FROM pg_proc p WHERE p.oid=target;
  body_hash:=encode(sha256(convert_to(body,'UTF8')),'hex');
  IF body_hash='51cf7b484e636bd1a46b7cb521f3e1af4c253249a8d6c129d7e1eb6b48a33851' THEN RETURN; END IF;
  IF body_hash IS DISTINCT FROM 'ce260ffd83523b045e1d42b8b3c459c158aae648ce0cacc186df5ae3078d106f' THEN
    RAISE EXCEPTION 'market_end_billing_preimage_changed:public.gridex_store_billing_underlay' USING ERRCODE='55000';
  END IF;
  IF (length(definition)-length(replace(definition,old_1,'')))/length(old_1)<>1 THEN
    RAISE EXCEPTION 'market_end_billing_anchor_missing:public.gridex_store_billing_underlay:1' USING ERRCODE='55000';
  END IF;
  definition:=replace(definition,old_1,new_1);
  IF (length(definition)-length(replace(definition,old_2,'')))/length(old_2)<>1 THEN
    RAISE EXCEPTION 'market_end_billing_anchor_missing:public.gridex_store_billing_underlay:2' USING ERRCODE='55000';
  END IF;
  definition:=replace(definition,old_2,new_2);
  EXECUTE definition;
  SELECT p.prosrc INTO STRICT body FROM pg_proc p WHERE p.oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM '51cf7b484e636bd1a46b7cb521f3e1af4c253249a8d6c129d7e1eb6b48a33851' THEN
    RAISE EXCEPTION 'market_end_billing_postimage_changed:public.gridex_store_billing_underlay' USING ERRCODE='55000';
  END IF;
END
$market_end_store$;

DO $market_end_gate$
DECLARE
  target constant regprocedure := 'public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)'::regprocedure;
  body text;
  definition text;
  body_hash text;
  old_1 constant text := $old_1$OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<n.period_end)$old_1$;
  new_1 constant text := $new_1$OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<n.period_end
    AND NOT coalesce(n.direction='consumption' AND n.quantity_kwh>=0 AND gridex_billing_source.market_end_extension_v1(sp,ct,n.period_start,n.period_end),false))$new_1$;
  old_2 constant text := $old_2$OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<n.period_end)$old_2$;
  new_2 constant text := $new_2$OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<n.period_end
    AND NOT coalesce(n.direction='consumption' AND n.quantity_kwh>=0 AND gridex_billing_source.market_end_extension_v1(sp,ct,n.period_start,n.period_end),false))$new_2$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body,definition FROM pg_proc p WHERE p.oid=target;
  body_hash:=encode(sha256(convert_to(body,'UTF8')),'hex');
  IF body_hash='e3dff9e5b4d0c8543af4beaf235ab9867ccf922f7bb59c68f8a6f63c5b99ecaf' THEN RETURN; END IF;
  IF body_hash IS DISTINCT FROM '7d602cdde62b42edc8d291ec023f3acae22ec3b29eccba5772a55de3f8728cf5' THEN
    RAISE EXCEPTION 'market_end_billing_preimage_changed:public.gridex_set_metering_billing_gate' USING ERRCODE='55000';
  END IF;
  IF (length(definition)-length(replace(definition,old_1,'')))/length(old_1)<>1 THEN
    RAISE EXCEPTION 'market_end_billing_anchor_missing:public.gridex_set_metering_billing_gate:1' USING ERRCODE='55000';
  END IF;
  definition:=replace(definition,old_1,new_1);
  IF (length(definition)-length(replace(definition,old_2,'')))/length(old_2)<>1 THEN
    RAISE EXCEPTION 'market_end_billing_anchor_missing:public.gridex_set_metering_billing_gate:2' USING ERRCODE='55000';
  END IF;
  definition:=replace(definition,old_2,new_2);
  EXECUTE definition;
  SELECT p.prosrc INTO STRICT body FROM pg_proc p WHERE p.oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM 'e3dff9e5b4d0c8543af4beaf235ab9867ccf922f7bb59c68f8a6f63c5b99ecaf' THEN
    RAISE EXCEPTION 'market_end_billing_postimage_changed:public.gridex_set_metering_billing_gate' USING ERRCODE='55000';
  END IF;
END
$market_end_gate$;
COMMIT;
