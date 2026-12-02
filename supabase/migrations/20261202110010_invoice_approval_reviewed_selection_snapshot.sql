-- OPS-1811-08: a first approval binds the reviewed invoice version of the shown selection.
-- OPS-1711-71, OPS-1811B-05, DELIVERY01.05: it also stores the frozen file/export snapshot
-- and its sha256 after comparing every section with the current rows.
-- Earlier approvals are replayed before these checks and keep what they saved (no backfill).
BEGIN;
DO $change$
DECLARE
  target regprocedure := 'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure;
  body text;
  definition text;
  body_hash text;
  old_1 constant text := $old_1$  v_customer_identity jsonb;$old_1$;
  new_1 constant text := $new_1$  v_customer_identity jsonb;
  v_snapshot jsonb;
  v_snapshot_sha256 text;
  v_selection_sha256 text;
  v_expected_section jsonb;
  v_section record;$new_1$;
  old_2 constant text := $old_2$  v_approved_at:=clock_timestamp();
  v_approval:=jsonb_build_object($old_2$;
  new_2 constant text := $new_2$  -- OPS-1811-08: only the invoice version shown in the reviewed selection is approved.
  IF jsonb_typeof(p_expected_context->'reviewed') IS DISTINCT FROM 'object'
     OR coalesce(p_expected_context#>>'{reviewed,selection_sha256}','') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invoice_approval_context_required' USING ERRCODE='22023';
  END IF;
  IF p_expected_context#>>'{reviewed,invoice_export_item_id}' IS DISTINCT FROM v_item.id::text
     OR p_expected_context#>>'{reviewed,customer_invoice_id}' IS DISTINCT FROM v_invoice.id::text
     OR p_expected_context#>>'{reviewed,calculation_snapshot_sha256}' IS DISTINCT FROM v_invoice.calculation_snapshot_sha256 THEN
    RAISE EXCEPTION 'invoice_approval_selection_changed' USING ERRCODE='40001';
  END IF;
  v_selection_sha256:=p_expected_context#>>'{reviewed,selection_sha256}';

  -- OPS-1711-71: every field the file or export reads later is frozen here.
  v_snapshot:=p_expected_context->'invoice_snapshot';
  v_snapshot_sha256:=p_expected_context->>'invoice_snapshot_sha256';
  IF jsonb_typeof(v_snapshot) IS DISTINCT FROM 'object'
     OR coalesce(v_snapshot_sha256,'') !~ '^[0-9a-f]{64}$'
     OR v_snapshot->>'schema' IS DISTINCT FROM 'gridex_invoice_approval_snapshot_v1'
     OR (SELECT array_agg(k COLLATE "C" ORDER BY k COLLATE "C") FROM jsonb_object_keys(v_snapshot) k)
        IS DISTINCT FROM ARRAY['contract','customer','distribution','metering_point','payment_terms','schema','site']::text[]
     OR jsonb_typeof(v_snapshot->'payment_terms') IS DISTINCT FROM 'object'
     OR (SELECT array_agg(k COLLATE "C" ORDER BY k COLLATE "C") FROM jsonb_object_keys(v_snapshot->'payment_terms') k)
        IS DISTINCT FROM ARRAY['basis','payment_days']::text[]
     OR NOT coalesce(
          (v_item.provider IN ('file_export','nordfin')
            AND v_snapshot#>>'{payment_terms,basis}'='file_default'
            AND jsonb_typeof(v_snapshot#>'{payment_terms,payment_days}')='number'
            AND (v_snapshot#>>'{payment_terms,payment_days}') ~ '^[1-9][0-9]{0,2}$'
            AND (v_snapshot#>>'{payment_terms,payment_days}')::integer<=365)
          OR (v_item.provider NOT IN ('file_export','nordfin')
            AND v_snapshot#>>'{payment_terms,basis}'='provider_config'
            AND v_snapshot#>'{payment_terms,payment_days}'='null'::jsonb),false) THEN
    RAISE EXCEPTION 'invoice_approval_snapshot_required' USING ERRCODE='22023';
  END IF;
  FOR v_section IN
    SELECT 'customer' AS name,
      (SELECT to_jsonb(r) FROM public.customers r WHERE r.company_id=p_company_id AND r.id=v_item.customer_id) AS row_data,
      ARRAY['id','customer_number','external_customer_id','customer_type','name','full_name','company_name',
        'first_name','last_name','org_number','personal_number','vat_number','email','phone','invoice_channel',
        'street','address_line_1','full_address','postal_code','city','country'] AS columns
    UNION ALL SELECT 'site',
      (SELECT to_jsonb(r) FROM public.customer_sites r WHERE r.company_id=p_company_id
        AND r.id::text=coalesce(nullif(to_jsonb(v_underlay)->>'customer_site_id',''),nullif(to_jsonb(v_underlay)->>'site_id',''))),
      ARRAY['id','facility_id','street','postal_code','city','grid_area_code','annual_consumption_kwh']
    UNION ALL SELECT 'metering_point',
      (SELECT to_jsonb(r) FROM public.metering_points r WHERE r.company_id=p_company_id
        AND r.id::text=nullif(to_jsonb(v_underlay)->>'metering_point_id','')),
      ARRAY['id','metering_point_id','ediel_metering_point_id','site_facility_id','grid_area_code',
        'grid_owner_name','estimated_annual_consumption_kwh']
    UNION ALL SELECT 'contract',
      (SELECT to_jsonb(r) FROM public.customer_contracts r WHERE r.company_id=p_company_id
        AND r.id=coalesce(v_underlay.customer_contract_id,v_underlay.contract_id)),
      ARRAY['id','contract_name','contract_number','contract_type','actual_start_date','actual_start_at',
        'confirmed_start_date','confirmed_start_at','starts_at','expected_start_at','ends_at','binding_months',
        'notice_months','auto_renew_enabled','fixed_price_ore_per_kwh','spot_markup_ore_per_kwh','markup_ore_per_kwh',
        'monthly_fee_sek']
    UNION ALL SELECT 'distribution',
      (SELECT to_jsonb(r) FROM public.billing_export_run_items r WHERE r.company_id=p_company_id AND r.id=v_item.id),
      ARRAY['id','invoice_recipient','invoice_email','invoice_reference','invoice_address_snapshot']
  LOOP
    v_expected_section:=CASE WHEN v_section.row_data IS NULL THEN 'null'::jsonb ELSE coalesce(
      (SELECT jsonb_object_agg(e.key,e.value) FROM jsonb_each(v_section.row_data) e WHERE e.key=ANY(v_section.columns)),
      '{}'::jsonb) END;
    IF v_expected_section IS DISTINCT FROM v_snapshot->v_section.name
       OR (v_section.name='customer' AND v_section.row_data IS NULL) THEN
      RAISE EXCEPTION 'invoice_approval_context_changed' USING ERRCODE='40001';
    END IF;
  END LOOP;

  v_approved_at:=clock_timestamp();
  v_approval:=jsonb_build_object($new_2$;
  old_3 constant text := $old_3$  IF v_customer_identity IS NOT NULL THEN
    v_approval:=v_approval||jsonb_build_object('customer_identity',v_customer_identity);
  END IF;$old_3$;
  new_3 constant text := $new_3$  IF v_customer_identity IS NOT NULL THEN
    v_approval:=v_approval||jsonb_build_object('customer_identity',v_customer_identity);
  END IF;
  v_approval:=v_approval||jsonb_build_object('invoice_snapshot',v_snapshot,
    'invoice_snapshot_sha256',v_snapshot_sha256,'selection_sha256',v_selection_sha256);$new_3$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body,definition
  FROM pg_proc p WHERE p.oid=target;
  body_hash:=encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex');
  IF body_hash='3f4dcb4e8d1a52ad24a632b21cf9a4765b800768a8ddb3580853436dce965e91' THEN RETURN; END IF;
  IF body_hash IS DISTINCT FROM '321260c37890dc1b694beed3ac498884951b33dc4a1dd2e5ef5c4adc495f2a9c' THEN
    RAISE EXCEPTION 'invoice_approval_snapshot_preimage_changed:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
  IF strpos(definition,old_1)=0 OR strpos(definition,old_2)=0 OR strpos(definition,old_3)=0 THEN
    RAISE EXCEPTION 'invoice_approval_snapshot_anchor_missing:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
  definition:=replace(replace(replace(definition,old_1,new_1),old_2,new_2),old_3,new_3);
  EXECUTE definition;
  SELECT p.prosrc INTO STRICT body FROM pg_proc p WHERE p.oid=target;
  IF encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex') IS DISTINCT FROM '3f4dcb4e8d1a52ad24a632b21cf9a4765b800768a8ddb3580853436dce965e91' THEN
    RAISE EXCEPTION 'invoice_approval_snapshot_postimage_changed:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
END $change$;
COMMIT;
