-- Optional. In snapshot1062's single isolated transaction, before DO $fixture$ in poa_app.sql.
-- Run only inside the coordinating rollback test. No recipient or route is approved.
DO $enrich1067$
DECLARE
 co CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 cu CONSTANT uuid:='10610000-0000-4000-8000-000000000002';
 si CONSTANT uuid:='10610000-0000-4000-8000-000000000004';
 mp CONSTANT uuid:='10610000-0000-4000-8000-000000000005';
 ct CONSTANT uuid:='10610000-0000-4000-8000-000000000007';
 ow CONSTANT uuid:='10670000-0000-4000-8000-000000000001';
 old_es CONSTANT uuid:='10670000-0000-4000-8000-000000000002';
 own_es CONSTANT uuid:='10670000-0000-4000-8000-000000000003';
 contract_row public.customer_contracts%ROWTYPE;
 before_source jsonb;
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_database()<>'snapshot1062'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR inet_client_addr() IS NOT NULL
    OR current_setting('session_replication_role')<>'origin' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'enrich1067_not_isolated_seed'; END IF;
 PERFORM FROM public.companies WHERE id=co AND slug='provbolag-1061' AND name='Provbolag 1061'
    AND operating_environment='test' AND is_active AND status='active' AND lifecycle_status='active'
    AND outbound_frozen AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
    AND NOT live_ediel_enabled AND NOT ediel_production_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_scope'; END IF;
 PERFORM FROM public.customers WHERE id=cu AND company_id=co AND source='seed1061' AND customer_type='private'
    AND is_test_data AND status='active' AND archived_at IS NULL AND anonymized_at IS NULL
    AND merged_into_customer_id IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_customer'; END IF;
 SELECT * INTO STRICT contract_row FROM public.customer_contracts WHERE id=ct AND company_id=co AND customer_id=cu
    AND site_id=si AND customer_site_id=si AND metering_point_id=mp AND signed_at IS NULL
    AND status='pending_signature' AND start_date_source='internal_offer_switch' FOR SHARE;
 before_source:=gridex_contract_source_intake.bound_v1(contract_row,NULL::text);
 IF (before_source ?& ARRAY['identity','name','point','network','address','date'] AND NOT before_source ? 'gap') IS NOT TRUE
    OR EXISTS(SELECT FROM public.customer_contracts WHERE company_id=co AND id<>ct)
    OR EXISTS(SELECT FROM public.grid_owners WHERE company_id=co OR id=ow OR ediel_id='99061' OR owner_code='QXZ1067')
    OR EXISTS(SELECT FROM public.electricity_suppliers WHERE company_id=co OR id IN (old_es,own_es))
 THEN RAISE EXCEPTION 'enrich1067_seed_changed'; END IF;
 INSERT INTO public.grid_owners(id,company_id,name,owner_code,ediel_id,environment,source)
 VALUES(ow,co,'Provnät 1067','QXZ1067','99061','test','enrich1067');
 INSERT INTO public.electricity_suppliers(id,company_id,name,is_active,is_own_supplier)
 VALUES(old_es,co,'Tidigare provleverantör 1067',true,false),(own_es,co,'Provbolag 1061',true,true);
 -- The point is the authoritative input here. Do not assign canonical site geography or infer it from a postal address.
 UPDATE public.metering_points SET grid_owner_id=ow, grid_owner_name='Provnät 1067'
 WHERE id=mp AND company_id=co AND customer_id=cu AND site_id=si AND customer_site_id=si
   AND meter_point_id='000000000000001061' AND status='active' AND is_test_data
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND grid_owner_name IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_meter_changed'; END IF;
 -- Trigger gridex_normalize_customer_site_current_supplier_unknown_v1 converts true to false when the name is present.
 UPDATE public.customer_sites SET current_supplier_id=old_es,current_supplier_name='Tidigare provleverantör 1067'
 WHERE id=si AND company_id=co AND customer_id=cu AND is_test_data AND facility_id='000000000000001061'
   AND grid_area_code='QXZ' AND price_area_code='SE3' AND grid_owner_ediel_id='99061'
   AND grid_owner_id IS NULL AND selected_grid_owner_id IS NULL AND current_supplier_unknown IS TRUE
   AND current_supplier_name IS NULL AND current_supplier_id IS NULL AND current_supplier_org_number IS NULL
   AND current_supplier_ediel_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'enrich1067_site_changed'; END IF;
 IF NOT EXISTS (
   SELECT FROM public.customer_sites s
   JOIN public.metering_points m ON (m.company_id,m.customer_id,m.site_id)=(s.company_id,s.customer_id,s.id)
   JOIN public.grid_owners o ON o.id=coalesce(m.grid_owner_id,s.grid_owner_id) AND o.company_id=s.company_id
   JOIN public.electricity_suppliers a ON a.id=s.current_supplier_id AND a.company_id=s.company_id
   JOIN public.electricity_suppliers b ON b.company_id=s.company_id AND b.is_own_supplier AND b.is_active
   WHERE s.company_id=co AND s.customer_id=cu AND s.id=si AND m.id=mp AND o.id=ow AND o.environment='test'
     AND o.ediel_id=m.grid_owner_ediel_id AND o.ediel_id=s.grid_owner_ediel_id AND o.is_active
     AND NOT o.verified_for_customer_flow AND NOT o.supplier_switch_ready
     AND NOT s.current_supplier_unknown AND s.current_supplier_name=a.name AND a.id=old_es AND a.is_active
     AND NOT a.is_own_supplier AND b.id=own_es AND b.name='Provbolag 1061')
   OR gridex_contract_source_intake.bound_v1(contract_row,NULL::text) IS DISTINCT FROM before_source
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.supplier_switch_requests)
   OR EXISTS(SELECT FROM public.event_outbox) OR EXISTS(SELECT FROM public.outbound_requests)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'enrich1067_unsafe_result'; END IF;
END $enrich1067$;
