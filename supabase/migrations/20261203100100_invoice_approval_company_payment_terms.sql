-- Owner decision 2026-12-02: each company's own payment terms reach every invoice, not only consolidated ones.
-- Single-invoice preparation freezes the terms into the invoice's immutable calculation snapshot
-- (payment_terms.due_days, source company_billing_settings) next to the underlay's frozen
-- billing_configuration_v1 hash. The first approval must then store exactly those days
-- (basis company_settings) and they must equal the underlay's frozen configuration in this company.
-- Invoices prepared before this change carry no frozen terms and keep the earlier rule unchanged
-- (file: fixed term, API provider: its connection term). Nothing is backfilled.
BEGIN;

CREATE FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(
  p_company_id uuid,
  p_provider text,
  p_terms jsonb,
  p_calculation jsonb,
  p_configuration jsonb,
  p_configuration_sha256 text
) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $$
  SELECT coalesce(CASE
    WHEN jsonb_typeof(p_calculation) = 'object' AND p_calculation ? 'payment_terms' THEN
      p_terms->>'basis' = 'company_settings'
      AND jsonb_typeof(p_terms->'payment_days') = 'number'
      AND (p_terms->>'payment_days') ~ '^[0-9]{1,3}$'
      AND (p_terms->>'payment_days')::integer <= 365
      AND jsonb_typeof(p_calculation->'payment_terms') = 'object'
      AND p_calculation#>>'{payment_terms,source}' = 'company_billing_settings'
      AND p_calculation#>'{payment_terms,due_days}' = p_terms->'payment_days'
      AND coalesce(p_configuration_sha256, '') ~ '^[0-9a-f]{64}$'
      AND p_calculation->>'billing_configuration_snapshot_sha256' = p_configuration_sha256
      AND p_configuration->>'schema' = 'billing_configuration_v1'
      AND p_configuration->>'company_id' = p_company_id::text
      AND p_configuration#>>'{payment_terms,defaulted}' = 'false'
      AND p_configuration#>'{payment_terms,dueDays}' = p_terms->'payment_days'
    ELSE
      (p_provider IN ('file_export','nordfin')
        AND p_terms->>'basis' = 'file_default'
        AND jsonb_typeof(p_terms->'payment_days') = 'number'
        AND (p_terms->>'payment_days') ~ '^[1-9][0-9]{0,2}$'
        AND (p_terms->>'payment_days')::integer <= 365)
      OR (p_provider NOT IN ('file_export','nordfin')
        AND p_terms->>'basis' = 'provider_config'
        AND p_terms->'payment_days' = 'null'::jsonb)
  END, false)
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text) TO service_role;

-- Föregångare är kroppen efter 20261202211000 (konkurrerande utkast-spärren); båda ändringarna behålls.
DO $change$
DECLARE
  target regprocedure := 'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure;
  body text;
  definition text;
  body_hash text;
  old_1 constant text := $old_1$     OR NOT coalesce(
          (v_item.provider IN ('file_export','nordfin')
            AND v_snapshot#>>'{payment_terms,basis}'='file_default'
            AND jsonb_typeof(v_snapshot#>'{payment_terms,payment_days}')='number'
            AND (v_snapshot#>>'{payment_terms,payment_days}') ~ '^[1-9][0-9]{0,2}$'
            AND (v_snapshot#>>'{payment_terms,payment_days}')::integer<=365)
          OR (v_item.provider NOT IN ('file_export','nordfin')
            AND v_snapshot#>>'{payment_terms,basis}'='provider_config'
            AND v_snapshot#>'{payment_terms,payment_days}'='null'::jsonb),false) THEN$old_1$;
  new_1 constant text := $new_1$     OR public.gridex_invoice_approval_payment_terms_valid_v1(p_company_id,v_item.provider,
          v_snapshot->'payment_terms',v_invoice.calculation_snapshot,
          v_underlay.billing_configuration_snapshot,v_underlay.billing_configuration_snapshot_sha256) IS NOT TRUE THEN$new_1$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body,definition
  FROM pg_proc p WHERE p.oid=target;
  body_hash:=encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex');
  IF body_hash='38d1f68e4d72f790340886c29105b3b8be582be319b087d0cf069e3acf23c6b4' THEN RETURN; END IF;
  IF body_hash IS DISTINCT FROM '5057ae4975b4068ac73ded022d2423a3a287092325565e98505d07cac15eeccc' THEN
    RAISE EXCEPTION 'invoice_approval_company_terms_preimage_changed:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
  IF strpos(definition,old_1)=0 THEN
    RAISE EXCEPTION 'invoice_approval_company_terms_anchor_missing:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
  definition:=replace(definition,old_1,new_1);
  EXECUTE definition;
  SELECT p.prosrc INTO STRICT body FROM pg_proc p WHERE p.oid=target;
  IF encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex') IS DISTINCT FROM '38d1f68e4d72f790340886c29105b3b8be582be319b087d0cf069e3acf23c6b4' THEN
    RAISE EXCEPTION 'invoice_approval_company_terms_postimage_changed:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
END $change$;
COMMIT;
