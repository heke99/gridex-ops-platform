-- Disposable snapshot1062 only. No transport, claim, worker, approvals or persistent writes.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL search_path=pg_catalog;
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
DO $fixture$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 site constant uuid:='10610000-0000-4000-8000-000000000004';
 point constant uuid:='10610000-0000-4000-8000-000000000005';
 offer constant uuid:='10640000-0000-4000-8000-000000000006';
 ct constant uuid:='10640000-0000-4000-8000-000000000007';
 req constant uuid:='10640000-0000-4000-8000-000000000008';
 prod constant uuid:='10640000-0000-4000-8000-000000000010';
 pv constant uuid:='10640000-0000-4000-8000-000000000011';
 plan_id constant uuid:='10640000-0000-4000-8000-000000000012';
 ppv constant uuid:='10640000-0000-4000-8000-000000000013';
 lb constant uuid:='10640000-0000-4000-8000-000000000014';
 ta constant uuid:='10640000-0000-4000-8000-000000000015';
 pub_id constant uuid:='10640000-0000-4000-8000-000000000016';
 cpv constant uuid:='10640000-0000-4000-8000-000000000017';
 snap constant uuid:='10640000-0000-4000-8000-000000000018';
 addr constant text:='testkund@seed1061.invalid';
 facility constant text:='000000000000001061';
 activation constant date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date + 90;
 proof constant text:=encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex');
 pricing constant jsonb:=jsonb_build_object(
   'snapshot_schema','gridex_contract_pricing_v6_selection','schema_version','gridex_contract_pricing_v6_selection',
   'contract_type','variable_monthly','energy_direction','consumption','pricing_model','spot',
   'price_area','SE3','vat_rate',0.25,'base_price_components_snapshot',
   jsonb_build_array(jsonb_build_object('source_type','spot','label','Provpris','weight_percent',100,'price_area','SE3')),
   'price_components_snapshot','[]'::jsonb,'price_option_reference','test-1064',
   'invoice_delivery_method','email','selected_component_references','[]'::jsonb,'invoice_fee_sek',0);
 doc jsonb; publication jsonb; modules text[]; cid text; stored public.customer_contracts; sources jsonb;

 original_ct constant uuid:='10610000-0000-4000-8000-000000000007';
 original_req constant uuid:='10610000-0000-4000-8000-000000000008';
 profile jsonb; profile_hash text; docs jsonb; bundle_hash text;
 receipt jsonb; ans jsonb; terms jsonb; result jsonb; poa uuid; job uuid;
BEGIN
 IF current_setting('server_version_num')::integer/10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR current_database()<>'snapshot1062' OR auth.role() IS DISTINCT FROM 'service_role'
    OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND backend_type NOT IN ('autovacuum worker','autovacuum launcher'))
    OR (SELECT count(*) FROM public.companies)<>1 OR (SELECT count(*) FROM public.customers)<>1
    OR NOT EXISTS(SELECT FROM public.companies WHERE id=co AND operating_environment='test' AND outbound_frozen
       AND outbound_frozen_channels @> ARRAY['ediel','manual_email','customer_email','invoice_export','webhook']
       AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
    OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR NOT EXISTS(SELECT FROM public.customers WHERE id=cu AND source='seed1061' AND company_id=co AND customer_type='private')
    OR NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=original_req
      AND customer_id=cu AND customer_contract_id=original_ct AND used_at IS NULL AND token_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')
      AND revoked_at IS NULL AND NOT metadata ? 'accepted_order')
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND company_id=co AND customer_id=cu
       AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature')
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54')
 THEN RAISE EXCEPTION 'queue1064_wrong_snapshot_or_unfrozen'; END IF;

 IF EXISTS(SELECT FROM public.customer_contracts WHERE id=ct)
   OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=req OR token_hash=proof)
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'queue1064_fixture_already_used'; END IF;
 -- Separate synthetic offer and unsigned request. The earlier customer's contract remains untouched.
 INSERT INTO public.price_plans(id,company_id,name,plan_code) VALUES(plan_id,co,'Provpris','plan-1064');
 INSERT INTO public.price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,snapshot_json,status,locked_at,published_at)
 VALUES(ppv,co,plan_id,1,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),pricing,'published',now(),now());
 INSERT INTO public.contract_products(id,company_id,product_code,name,product_category,status,energy_direction)
 VALUES(prod,co,'prod-1064','Provmånad','electricity','active','consumption');
 INSERT INTO public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,
   price_plan_id,price_plan_version_id,binding_months,notice_months,price_areas,automatic_renewal,power_of_attorney_required,
   commercial_snapshot,content_sha256,status,locked_at,approved_at,energy_direction)
 VALUES(pv,prod,1,'private','variable_monthly','spot',plan_id,ppv,0,1,ARRAY['SE3'],false,true,
   pricing,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'approved',now(),now(),'consumption')
 RETURNING required_legal_modules INTO modules;
 IF NOT ('withdrawal_right'=ANY(modules)) OR cardinality(modules)<1 THEN RAISE EXCEPTION 'seed1064_missing_terms'; END IF;
 INSERT INTO public.contract_price_options(company_id,contract_product_version_id,price_plan_version_id,option_reference,
   option_code,customer_name,contract_type,binding_months,notice_months,auto_renew_enabled,status)
 VALUES(co,pv,ppv,'test-1064','test-1064','Provval','variable_monthly',0,1,false,'active');

 IF array_position(modules,'power_of_attorney') IS NULL THEN RAISE EXCEPTION 'queue1064_no_authority_module'; END IF;
 SELECT public.gridex_company_legal_profile_defaults(to_jsonb(c)) INTO STRICT profile FROM public.companies c WHERE c.id=co;
 profile_hash:=encode(sha256(convert_to(profile::text,'UTF8')),'hex');
 SELECT jsonb_agg(jsonb_build_object(
   'module_key',k,'title',title,'rendered_body',body,'origin','legacy_tenant_document',
   'legal_template_version_id',NULL,'tenant_legal_override_id',NULL,'template_version','villkor-7',
   'tenant_customized',false,'unresolved_variables','[]'::jsonb,
   'rendered_sha256',encode(sha256(convert_to(title||E'\n'||body,'UTF8')),'hex'),'sort_order',i*10) ORDER BY i)
 INTO docs FROM (
    SELECT k,i,'Provdokument '||k AS title,
      CASE WHEN k='power_of_attorney' THEN 'Endast syntetiskt prov. Fullmakt för leverantörsbyte och inhämtning av anläggningsuppgifter på provanläggningen.'
       ELSE 'Provtext '||k END AS body
    FROM unnest(modules) WITH ORDINALITY AS u(k,i)) q;
 bundle_hash:=encode(sha256(convert_to(jsonb_build_object('schema','gridex_legal_bundle_v5','company_id',co,
   'contract_product_version_id',pv,'profile_sha256',profile_hash,'required_modules',modules,'documents',docs)::text,'UTF8')),'hex');
 doc:=jsonb_build_object('schema','gridex_legal_bundle_v5','required_modules',modules,'tenant_legal_profile',profile,
   'tenant_legal_profile_sha256',profile_hash,'documents',docs);
 INSERT INTO public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,
   rendered_snapshot,content_sha256,status,published_at,locked_at,tenant_legal_profile_snapshot,tenant_legal_profile_sha256)
 VALUES(lb,co,pv,7,'ops_standard',doc,bundle_hash,'published',now(),now(),profile,profile_hash);
 INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
   rendered_body,content_sha256,sort_order,origin)
 SELECT lb,x->>'module_key',x->>'title',x->>'template_version',x->>'rendered_body',x->>'rendered_sha256',
   (x->>'sort_order')::int,x->>'origin' FROM jsonb_array_elements(docs) x;
 INSERT INTO public.tenant_contract_assignments(id,company_id,contract_product_version_id,status,internal_sales_allowed)
 VALUES(ta,co,pv,'active',true);
 INSERT INTO public.tenant_contract_channels(assignment_id,channel,status) VALUES(ta,'internal','active');
 INSERT INTO public.contract_publications(id,assignment_id,channel,status) VALUES(pub_id,ta,'internal','published');
 publication:=jsonb_build_object('source_contract_offer_id',offer,'commercial_snapshot',pricing,'legal_snapshot',doc);
 INSERT INTO public.contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,customer_type,channel,publication_snapshot,offer_reference,
   content_sha256,status,published_at,locked_at,energy_direction)
 VALUES(cpv,pub_id,1,pv,plan_id,ppv,lb,'private','internal',publication,'test-offer-1064',
   encode(sha256(convert_to(publication::text,'UTF8')),'hex'),'published',now(),now(),'consumption');
 INSERT INTO public.contract_offers(id,company_id,name,slug,offer_version,status,lifecycle_status,is_active,
   contract_product_id,contract_product_version_id,price_plan_id,price_plan_version_id,legal_bundle_version_id,
   customer_type,contract_type,energy_direction,commercial_snapshot,terms_version,power_of_attorney_required,
   power_of_attorney_mode,vat_rate,invoice_fee_sek,monthly_fee_sek,default_binding_months,default_notice_months,automatic_renewal)
 VALUES(offer,co,'Provavtal','prov-1064','v1','active','published',true,prod,pv,plan_id,ppv,lb,'private','variable_monthly',
   'consumption',pricing,'terms-7',true,'always_required',0.25,0,0,0,1,false);
 INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
   contract_offer_id,contract_product_id,contract_product_version_id,contract_publication_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,source_type,status,contract_name,contract_type,
   energy_direction,offer_reference,commercial_snapshot,price_snapshot,monthly_fee_sek,invoice_fee_sek,binding_months,
   notice_months,optional_fee_lines,agreement_channel,starts_at,expected_start_at,requested_start_date,requested_start_mode,
   calculated_earliest_start_date,start_date_source,contract_version,terms_version,auto_renew_enabled,metadata)
 VALUES(ct,co,cu,site,site,point,offer,prod,pv,cpv,plan_id,ppv,lb,'catalog','pending_signature','Provavtal','variable_monthly',
   'consumption','test-offer-1064',pricing,pricing,0,0,0,1,'[]','internal',activation,activation,activation,'specific_date',
   NULL,'internal_offer_switch','v1','terms-7',false,'{"source_of_truth":"contract_price_options","price_option_reference":"test-1064"}');
 INSERT INTO public.contract_price_snapshots(id,company_id,contract_id,customer_id,source,price_plan_version_id,
   pricing_model,base_price_components_snapshot,price_components_snapshot,snapshot_json,valid_from,
   snapshot_schema_version,price_option_reference,invoice_delivery_method,snapshot_hash,snapshot_quality)
 VALUES(snap,co,ct,cu,'internal_customer_contract_selection',ppv,'spot',pricing->'base_price_components_snapshot','[]',
   pricing,activation,'gridex_contract_pricing_v6_selection','test-1064','email',
   encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'canonical');
 UPDATE public.customer_contracts SET contract_price_snapshot_id=snap WHERE id=ct AND company_id=co AND customer_id=cu RETURNING * INTO STRICT stored;
 sources:=gridex_contract_source_intake.bound_v1(stored,NULL::text);
 IF (sources ?& ARRAY['identity','name','point','network','address','date'] AND NOT (sources ? 'gap')
     AND stored.starts_at=activation AND stored.signed_at IS NULL AND stored.terms_version='terms-7'
     AND stored.contract_version='v1' AND stored.start_date_source='internal_offer_switch'
     AND EXISTS(SELECT FROM public.contract_price_snapshots p WHERE p.id=snap AND p.contract_id=ct AND p.company_id=co
          AND p.snapshot_hash=encode(sha256(convert_to(p.snapshot_json::text,'UTF8')),'hex'))
     AND EXISTS(SELECT FROM public.companies c WHERE c.id=co AND c.status='active' AND c.lifecycle_status='active'
          AND c.operating_environment='test' AND c.live_ediel_enabled IS FALSE AND c.outbound_frozen)
 ) IS NOT TRUE THEN RAISE EXCEPTION 'seed1061_scope_incomplete %',sources->>'gap'; END IF;
 INSERT INTO public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,
   recipient_email,channel,expires_at)
 VALUES(req,co,cu,ct,proof,addr,'internal',clock_timestamp()+interval '1 day');
 receipt:=public.gridex_get_customer_contract_signature_receipt_v1(proof);
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',receipt#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',receipt#>>'{switch_start,review}','early_version',NULL));
 terms:=receipt#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;

 result:=public.gridex_finalize_customer_contract_signature_v4(proof,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
     'queue1064-poa','192.0.2.61',true,ARRAY['supplier_switch','facility_information_lookup'],'ops_online_poa_v1','Z03',ans);
 poa:=(result->>'power_of_attorney_id')::uuid;
 IF result->'already_signed' IS DISTINCT FROM 'false'::jsonb OR poa IS NULL THEN RAISE EXCEPTION 'queue1064_expected_new_poa'; END IF;
 SELECT j.id INTO STRICT job FROM public.customer_operation_jobs j WHERE j.company_id=co AND j.customer_id=cu
    AND j.payload->>'online_poa_id'=poa::text AND j.payload->>'signature_request_id'=req::text
    AND j.job_type='start_supplier_switch' AND j.idempotency_key='contract-signed:'||ct::text
    AND j.review_reason_code='poa_archive_pending' AND j.status='blocked' AND j.attempts=0;
 IF NOT EXISTS(SELECT FROM public.powers_of_attorney p JOIN public.customer_contracts c ON c.id=p.customer_contract_id
     AND c.company_id=p.company_id AND c.customer_id=p.customer_id
     JOIN public.legal_bundle_version_documents d ON d.id=p.legal_bundle_version_document_id AND d.legal_bundle_version_id=lb
     WHERE p.id=poa AND p.status='signed' AND c.id=ct AND c.company_id=co AND c.customer_id=cu AND c.status='signed'
       AND p.accepted_at=c.signed_at AND p.signed_scope_snapshot='["supplier_switch","facility_information_lookup"]'::jsonb
       AND p.fullmakt_snapshot=c.signature_snapshot->'power_of_attorney_snapshot'
       AND p.evidence_payload->>'signature_request_id'=req::text
       AND p.evidence_payload->>'signature_snapshot_sha256'=c.signature_snapshot_sha256
       AND p.evidence_payload->>'legal_document_sha256'=d.content_sha256 AND d.module_key='power_of_attorney'
       AND p.document_id IS NULL AND p.revoked_at IS NULL AND p.expires_at>c.starts_at)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='supplier_switch' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='facility_information_lookup' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND status='pending_signature' AND signed_at IS NULL)
    OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=original_req AND used_at IS NOT NULL)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'queue1064_unbound_or_unexpected_output'; END IF;
 PERFORM set_config('queue1064.poa',poa::text,true);
 PERFORM set_config('queue1064.job',job::text,true);
END $fixture$;
SELECT 'synthetic-only',current_setting('queue1064.poa'),current_setting('queue1064.job'),'poa_archive_pending';
-- archive1065 insertion point
ROLLBACK;
