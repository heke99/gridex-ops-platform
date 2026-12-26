-- r4456, 25.23: ett leverantörsbyte får bara peka på bolagets egna rader, och på rätt kund där raden har en kund.
-- Fullmakt, fullmaktsdokument, körning och stopp saknar främmande nyckel, så databasen tog emot vilket id som helst.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE SCHEMA gridex_switch_references;
REVOKE ALL ON SCHEMA gridex_switch_references FROM PUBLIC, anon, authenticated, service_role;

-- Ett id hos ett annat bolag och ett id som inte finns ger samma fel.
CREATE FUNCTION gridex_switch_references.assert_own_v1(p_company_id uuid, p_customer_id uuid, p_refs jsonb, p_block_source text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_name text; v_id uuid; v_found boolean;
BEGIN
  FOR v_name, v_id IN
    SELECT e.key, nullif(e.value, '')::uuid FROM jsonb_each_text(coalesce(p_refs, '{}'::jsonb)) e
    WHERE e.key IN ('customer_id', 'site_id', 'customer_site_id', 'metering_point_id', 'contract_id', 'customer_contract_id', 'power_of_attorney_id',
      'authorization_document_id', 'operation_id', 'lifecycle_block_id', 'inbound_z04_message_id') AND nullif(e.value, '') IS NOT NULL
    ORDER BY e.key
  LOOP
    v_found := CASE v_name
      WHEN 'customer_id' THEN EXISTS (SELECT FROM public.customers r WHERE r.id=v_id AND r.company_id=p_company_id)
      WHEN 'site_id' THEN EXISTS (SELECT FROM public.customer_sites r WHERE r.id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
      WHEN 'customer_site_id' THEN EXISTS (SELECT FROM public.customer_sites r WHERE r.id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
      WHEN 'metering_point_id' THEN EXISTS (SELECT FROM public.metering_points r WHERE r.id=v_id AND r.company_id=p_company_id)
      WHEN 'contract_id' THEN EXISTS (SELECT FROM public.customer_contracts r WHERE r.id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
      WHEN 'customer_contract_id' THEN EXISTS (SELECT FROM public.customer_contracts r WHERE r.id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
      WHEN 'power_of_attorney_id' THEN EXISTS (SELECT FROM public.powers_of_attorney r WHERE r.id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
      -- Äldre dokument, beslut och uppgifter kan sakna bolag. Kunden, som hör till bolaget, avgör då.
      WHEN 'authorization_document_id' THEN EXISTS (SELECT FROM public.customer_authorization_documents r
        WHERE r.id=v_id AND r.customer_id=p_customer_id AND coalesce(r.company_id,p_company_id)=p_company_id)
      WHEN 'inbound_z04_message_id' THEN EXISTS (SELECT FROM public.ediel_messages r WHERE r.id=v_id AND r.company_id=p_company_id)
      WHEN 'lifecycle_block_id' THEN
        (coalesce(p_block_source,'customer_lifecycle_decision')='customer_lifecycle_decision' AND EXISTS (SELECT FROM public.customer_lifecycle_decisions r
          WHERE r.id=v_id AND r.customer_id=p_customer_id AND coalesce(r.company_id,p_company_id)=p_company_id))
        OR (coalesce(p_block_source,'customer_operation_task')='customer_operation_task' AND EXISTS (SELECT FROM public.customer_operation_tasks r
          WHERE r.id=v_id AND (r.company_id=p_company_id AND r.customer_id IS NULL OR r.customer_id=p_customer_id AND coalesce(r.company_id,p_company_id)=p_company_id)))
        OR (coalesce(p_block_source,'customer_case')='customer_case' AND EXISTS (SELECT FROM public.customer_cases r
          WHERE r.id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id))
      -- Körningen har ingen egen tabell. Den finns på bolagets jobb, ansökningar, händelser och begäranden.
      ELSE EXISTS (SELECT FROM public.customer_operation_jobs r WHERE r.operation_id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
        OR EXISTS (SELECT FROM public.customer_application_workflows r WHERE r.operation_id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
        OR EXISTS (SELECT FROM public.customer_operation_events r WHERE r.operation_id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
        OR EXISTS (SELECT FROM public.customer_info_requests r WHERE r.operation_id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
        OR EXISTS (SELECT FROM public.grid_owner_data_requests r WHERE r.operation_id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
        OR EXISTS (SELECT FROM public.supplier_switch_requests r WHERE r.operation_id=v_id AND r.company_id=p_company_id AND r.customer_id=p_customer_id)
    END;
    IF NOT v_found THEN
      RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='supplier_switch_reference_not_found_for_tenant', DETAIL=v_name;
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_switch_references.assert_own_v1(uuid,uuid,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;

DO $change$
DECLARE v record; v_definition text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.gridex_transition_supplier_switch_v1(uuid,uuid,jsonb,jsonb)','ca5255ce3f0e87d943af3d874e4c78b84f5e9da142d7353a19f898c1bd2a1dd1',$old$
  -- Only the keys the caller sent are written; identity and tenant columns never move.
$old$,$new$
  -- Bara det som faktiskt ändras prövas, så att en äldre rad kan uppdateras i övrigt.
  perform gridex_switch_references.assert_own_v1(p_company_id, v_before.customer_id,
    (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each_text(v_patch) e
      where e.key in ('power_of_attorney_id', 'authorization_document_id', 'operation_id', 'lifecycle_block_id', 'inbound_z04_message_id')
        and e.value is distinct from to_jsonb(v_before)->>e.key),
    coalesce(v_patch->>'lifecycle_block_source', v_before.lifecycle_block_source));

  -- Only the keys the caller sent are written; identity and tenant columns never move.
$new$),
    ('public.gridex_create_supplier_switch_v1(uuid,jsonb,jsonb)','c324f5f5b6ad96f951a5c21ce7ae41cbe9744e7cff87131c0ddfe3cf2e890ca8',$old$
  -- Insert only the columns the caller sent so table defaults still apply;
$old$,$new$
  perform gridex_switch_references.assert_own_v1(p_company_id, (p_request->>'customer_id')::uuid, p_request, p_request->>'lifecycle_block_source');

  -- Insert only the columns the caller sent so table defaults still apply;
$new$)) t(name,hash,old_text,new_text) LOOP
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(v.name)) IS DISTINCT FROM v.hash THEN
      RAISE EXCEPTION 'supplier_switch_reference_predecessor_changed: %', v.name USING ERRCODE='55000';
    END IF;
    v_definition := pg_get_functiondef(to_regprocedure(v.name));
    IF cardinality(string_to_array(v_definition,v.old_text))<>2 THEN RAISE EXCEPTION 'supplier_switch_reference_text_changed: %', v.name USING ERRCODE='55000'; END IF;
    EXECUTE replace(v_definition,v.old_text,v.new_text);
  END LOOP;
END $change$;
COMMIT;
