-- Owner decisions 2026-12-19: the Slutfaktura task (final_invoice_pending) tells staff the
-- actual last billing day and the rule behind it, instead of "fakturera perioden till och med
-- slutdatumet": the notice-period end (tillsvidare with a notice), the contract end (fixed term),
-- the confirmed market end, the supply's civil end or the move-out day. The day comes from
-- gridex_billing_source.supply_billing_end_v1 (20261219411000), the same rule the billing
-- store, gate and application use, and is also stored in the task metadata (last_billing_day,
-- billing_end_basis). supply_end_date and every other key stay unchanged (the due date
-- trigger of 20261212520000 still reads supply_end_date).
--
-- Fail closed: gridex_supply_end_followup_v1 must be the exact current body (prosrc sha256
-- 9fbe140c..., the 20261124152000 post-image, equal to supabase/schema.sql) with each anchor
-- once, or this migration's post-image (re-apply is a no-op). Signature, SECURITY DEFINER,
-- search_path, owner and grants are kept (pg_proc metadata compared).
BEGIN;
CREATE OR REPLACE FUNCTION gridex_billing_source.final_invoice_billing_end_v1(period public.customer_supply_periods)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT gridex_billing_source.supply_billing_end_v1(period, (
    SELECT ct FROM public.customer_contracts ct
    WHERE ct.company_id=period.company_id AND ct.customer_id=period.customer_id
      AND ct.id=coalesce(nullif(to_jsonb(period)->>'customer_contract_id','')::uuid, period.contract_id)))
$body$;
REVOKE ALL ON FUNCTION gridex_billing_source.final_invoice_billing_end_v1(public.customer_supply_periods)
FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION gridex_billing_source.final_invoice_text_v1(billing jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT CASE WHEN billing->>'last_day' IS NULL
    THEN 'Invänta slutavläsningen och fakturera perioden till och med slutdatumet.'
    ELSE 'Sista faktureringsdag är ' || (billing->>'last_day') || ' (' || CASE billing->>'basis'
      WHEN 'notice_period_end' THEN 'uppsägningstidens slut'
      WHEN 'contract_end' THEN 'avtalets slutdatum'
      WHEN 'market_end' THEN 'bekräftat leveransslut'
      WHEN 'move_out' THEN 'utflyttning'
      ELSE 'leveransens slutdatum' END
      || '). Invänta slutavläsningen och fakturera perioden till och med den dagen.' END
$body$;
REVOKE ALL ON FUNCTION gridex_billing_source.final_invoice_text_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $final_invoice_text$
DECLARE
  owner_oid constant regprocedure := 'public.gridex_supply_end_followup_v1()'::regprocedure;
  owner_row record;
  new_body text;
  old_text constant text := $old_text$    'Leveransen upphör ' || to_char(v_end, 'YYYY-MM-DD') || '. Invänta slutavläsningen och fakturera perioden till och med slutdatumet.',$old_text$;
  new_text constant text := $new_text$    'Leveransen upphör ' || to_char(v_end, 'YYYY-MM-DD') || '. '
      || gridex_billing_source.final_invoice_text_v1(gridex_billing_source.final_invoice_billing_end_v1(NEW)),$new_text$;
  old_meta constant text := $old_meta$    jsonb_build_object('supply_end_date', v_end, 'end_reason', 'supply_end', 'end_key', v_key, 'supply_period_id', NEW.id)
      || CASE$old_meta$;
  new_meta constant text := $new_meta$    jsonb_build_object('supply_end_date', v_end, 'end_reason', 'supply_end', 'end_key', v_key, 'supply_period_id', NEW.id)
      || (SELECT jsonb_build_object('last_billing_day', billing->'last_day', 'billing_end_basis', billing->'basis')
        FROM (SELECT gridex_billing_source.final_invoice_billing_end_v1(NEW) AS billing) final_billing)
      || CASE$new_meta$;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT p.prosrc,pg_get_functiondef(p.oid) AS definition,to_jsonb(p)-'prosrc' AS metadata
    INTO STRICT owner_row FROM pg_proc p WHERE p.oid=owner_oid;
  IF encode(sha256(convert_to(owner_row.prosrc,'UTF8')),'hex')='b69bfba2971b52191b13b5ef0872b03b2498ec966a5e4b74419d220140397632' THEN RETURN; END IF;
  IF encode(sha256(convert_to(owner_row.prosrc,'UTF8')),'hex') IS DISTINCT FROM
    '9fbe140c5ca26265215cdbf765167a66495995c647672f758e7811963a6b96dc'
    OR (length(owner_row.prosrc)-length(replace(owner_row.prosrc,old_text,'')))/length(old_text)<>1
    OR (length(owner_row.prosrc)-length(replace(owner_row.prosrc,old_meta,'')))/length(old_meta)<>1
  THEN RAISE EXCEPTION 'final_invoice_text_preimage_changed:public.gridex_supply_end_followup_v1' USING ERRCODE='55000'; END IF;

  new_body:=replace(replace(owner_row.prosrc,old_text,new_text),old_meta,new_meta);
  IF encode(sha256(convert_to(new_body,'UTF8')),'hex') IS DISTINCT FROM 'b69bfba2971b52191b13b5ef0872b03b2498ec966a5e4b74419d220140397632'
  THEN RAISE EXCEPTION 'final_invoice_text_postimage_changed:public.gridex_supply_end_followup_v1' USING ERRCODE='55000'; END IF;

  EXECUTE replace(owner_row.definition,owner_row.prosrc,new_body);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=owner_oid) IS DISTINCT FROM owner_row.metadata
    OR (SELECT p.prosrc FROM pg_proc p WHERE p.oid=owner_oid) IS DISTINCT FROM new_body
  THEN RAISE EXCEPTION 'final_invoice_text_metadata_changed:public.gridex_supply_end_followup_v1' USING ERRCODE='55000'; END IF;
END
$final_invoice_text$;

DO $final_invoice_text_post$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p
      WHERE p.oid='gridex_billing_source.final_invoice_billing_end_v1(public.customer_supply_periods)'::regprocedure)
    IS DISTINCT FROM 'fb7adbf055abc332ff5caf9cf429e39ce8ff1bec56e83b2545cf49bc6aabb469'
  OR (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p
      WHERE p.oid='gridex_billing_source.final_invoice_text_v1(jsonb)'::regprocedure)
    IS DISTINCT FROM '032733c7a63052897a09ae40539f69d529bc4b33d1fe9dfa10a99a43dc116670' THEN
    RAISE EXCEPTION 'final_invoice_text_helper_postimage_changed' USING ERRCODE='55000';
  END IF;
END
$final_invoice_text_post$;
COMMIT;
