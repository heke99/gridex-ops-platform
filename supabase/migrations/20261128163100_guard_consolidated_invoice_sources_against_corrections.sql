-- Serialize grouped preparation and the new approval/issuance it revalidates with native corrections.
DO $migration$
DECLARE
  target constant regprocedure := 'public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)'::regprocedure;
  owner_fn record;
  next_body text;
  preimage constant text := $preimage$  FOR source IN SELECT value FROM jsonb_array_elements(intent) LOOP
    PERFORM gridex_invoice_groups.lock_source(p_company_id,(source->>'underlayId')::uuid);$preimage$;
  replacement constant text := $replacement$  -- Reserve the exact group before acquiring the native correction locks.
  FOR source IN SELECT value FROM jsonb_array_elements(intent) LOOP
    PERFORM gridex_invoice_groups.lock_source(p_company_id,(source->>'underlayId')::uuid);
  END LOOP;
  PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company_id,selected_ids);

  FOR source IN SELECT value FROM jsonb_array_elements(intent) LOOP$replacement$;
BEGIN
  IF to_regprocedure('gridex_billing_source.assert_invoice_sources_uncorrected_v1(uuid,uuid[])') IS NULL THEN
    RAISE EXCEPTION 'invoice_group_correction_guard_missing';
  END IF;
  SELECT oid,prosrc,pg_get_functiondef(oid) AS definition,to_jsonb(p)-'prosrc' AS metadata,proowner,prosecdef
    INTO STRICT owner_fn FROM pg_proc p WHERE oid=target;
  IF owner_fn.proowner IS DISTINCT FROM current_user::regrole OR owner_fn.prosecdef IS DISTINCT FROM TRUE
    OR encode(sha256(convert_to(owner_fn.prosrc,'UTF8')),'hex') <> '5fda96620db8d6e7588c0614e4d21183609d9581c32de91a3efc61a7f5b3c24c'
  THEN RAISE EXCEPTION 'invoice_group_correction_preimage_required'; END IF;

  next_body:=replace(owner_fn.prosrc,preimage,replacement);
  EXECUTE replace(owner_fn.definition,owner_fn.prosrc,next_body);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=owner_fn.oid) IS DISTINCT FROM owner_fn.metadata
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=owner_fn.oid) <> '81f59fdd62fe5ec1bb1124f14ee0248d651b9f13e9302edbb16ba2f7994b8cfc'
  THEN RAISE EXCEPTION 'invoice_group_correction_install_failed'; END IF;
END
$migration$;
