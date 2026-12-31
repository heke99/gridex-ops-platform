BEGIN;
-- ONLY in a new disposable, network-isolated PG17 fixture, with all original triggers enabled.
-- No COMMIT. Caller owns the transaction, role setup and rollback. Staged data only.
-- Fake tenant 0001, private customer 0002, site 0004, point 0005, offer 0006,
-- contract 0007, pending request 0008, address 0009. No owner, login or live authorization.
DO $fixture$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 site constant uuid:='10610000-0000-4000-8000-000000000004';
 point constant uuid:='10610000-0000-4000-8000-000000000005';
 offer constant uuid:='10610000-0000-4000-8000-000000000006';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 req constant uuid:='10610000-0000-4000-8000-000000000008';
 prod constant uuid:='10610000-0000-4000-8000-000000000010';
 pv constant uuid:='10610000-0000-4000-8000-000000000011';
 plan_id constant uuid:='10610000-0000-4000-8000-000000000012';
 ppv constant uuid:='10610000-0000-4000-8000-000000000013';
 lb constant uuid:='10610000-0000-4000-8000-000000000014';
 ta constant uuid:='10610000-0000-4000-8000-000000000015';
 pub_id constant uuid:='10610000-0000-4000-8000-000000000016';
 cpv constant uuid:='10610000-0000-4000-8000-000000000017';
 snap constant uuid:='10610000-0000-4000-8000-000000000018';
 addr constant text:='testkund@seed1061.invalid';
 facility constant text:='000000000000001061';
 activation constant date:=date '2099-11-01';
 proof constant text:=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex');
 pricing constant jsonb:=jsonb_build_object(
   'snapshot_schema','gridex_contract_pricing_v6_selection','schema_version','gridex_contract_pricing_v6_selection',
   'contract_type','variable_monthly','energy_direction','consumption','pricing_model','spot',
   'price_area','SE3','vat_rate',0.25,'base_price_components_snapshot',
   jsonb_build_array(jsonb_build_object('source_type','spot','label','Provpris','weight_percent',100,'price_area','SE3')),
   'price_components_snapshot','[]'::jsonb,'price_option_reference','test-1061',
   'invoice_delivery_method','email','selected_component_references','[]'::jsonb,'invoice_fee_sek',0);
 doc jsonb; publication jsonb; modules text[]; cid text; stored public.customer_contracts; sources jsonb;
BEGIN
 IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
    OR current_setting('listen_addresses')<>'' OR inet_client_addr() IS NOT NULL
    OR current_setting('session_replication_role')<>'origin'
    OR EXISTS (SELECT FROM public.companies c WHERE c.operating_environment='production' OR c.live_ediel_enabled)
    OR EXISTS (SELECT FROM public.webhook_subscriptions w WHERE w.status='active')
    OR EXISTS (SELECT FROM public.companies c WHERE c.id=co)
    OR EXISTS (SELECT FROM public.customer_contract_signature_requests r WHERE r.token_hash=proof)
 THEN RAISE EXCEPTION 'seed1061_isolated_blank_test_scope_required'; END IF;

 -- Only a schema-only scratch restore needs these reference rows from migrations
 -- 20260714160000 + 20260716140000 and 20270120499001. Never change existing rows.
 IF NOT EXISTS (SELECT FROM public.legal_requirement_rules) THEN
   INSERT INTO public.legal_requirement_rules(customer_type,contract_type,channel,required_module_keys,priority)
   SELECT 'private','variable_monthly','all',array_agg(x ORDER BY x),10 FROM unnest(ARRAY[
     'general_consumer_terms','variable_price_terms','price_terms','pre_contract_information',
     'withdrawal_right','withdrawal_form','privacy_policy','power_of_attorney','supplier_switch_terms',
     'billing_terms','complaints_and_disputes','company_information','agreement_confirmation',
     'terms_change_notice','distance_contract_information']) x;
 END IF;
 IF NOT EXISTS (SELECT FROM gridex_contract_notice_receipts.early_start_texts) THEN
   INSERT INTO gridex_contract_notice_receipts.early_start_texts(version,body) VALUES
    (1,'Jag vill att elleveransen startar innan min ångerfrist på 14 dagar har gått ut. Jag vet att jag fortfarande kan ångra avtalet under fristen, men att jag då betalar för den el som har levererats.');
 END IF;
 INSERT INTO public.companies(id,name,legal_name,slug,status,operating_environment,customer_number_prefix,
   contract_number_prefix,outbound_frozen,outbound_frozen_channels,outbound_freeze_reason)
 VALUES(co,'Provbolag 1061','Provbolag 1061','provbolag-1061','active','test','QX','QY',true,
   ARRAY['ediel','manual_email','customer_email','invoice_export','webhook'],'Isolerat prov utan transport');
 -- The address cannot resolve. These rows only satisfy the existing local readiness trigger.
 INSERT INTO public.company_email_settings(company_id,sender_name,sender_email,domain,sender_mode,verification_status,
   verified_at,is_active,fallback_allowed,block_legal_mail_when_unverified)
 VALUES(co,'Provbolag 1061','avsandare@seed1061.invalid','seed1061.invalid','verified_domain','verified',now(),true,false,true);
 INSERT INTO public.company_email_templates(company_id,template_key,name,subject,body_html,body_text,language,is_active)
 SELECT co,k,'Provtext','Provtext','<p>Fiktiv text</p>','Fiktiv text','sv',true
 FROM unnest(ARRAY['contract.confirmation_sent','contract.cooling_off_sent']) k
 WHERE NOT EXISTS (SELECT FROM public.company_email_templates t WHERE t.company_id=co AND t.template_key=k AND t.language='sv');
 -- Deliberately pre-dates personal identity numbering. No current customer identity.
 SELECT '18000101000'||i INTO STRICT cid FROM generate_series(0,9) i
 WHERE public.gridex_luhn_valid('000101000'||i);
 INSERT INTO public.customers(id,company_id,status,customer_type,first_name,last_name,full_name,name,
   personal_number,email,source,is_test_data)
 VALUES(cu,co,'active','private','Prov','Syntetisk','Prov Syntetisk','Prov Syntetisk',cid,addr,'seed1061',true);
 INSERT INTO public.customer_addresses(id,company_id,customer_id,type,street_1,postal_code,city,country,is_active)
 VALUES('10610000-0000-4000-8000-000000000009',co,cu,'registered','Provvägen 1061','11111','Provstad','SE',true);
 INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,facility_id,price_area_code,grid_area_code,grid_owner_ediel_id,is_test_data)
 VALUES(site,co,cu,'Provanläggning',facility,'SE3','QXZ','99061',true);
 INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,
   ediel_metering_point_id,price_area,price_area_code,grid_area_code,grid_owner_ediel_id,status,is_test_data)
 VALUES(point,co,cu,site,site,facility,facility,facility,'SE3','SE3','QXZ','99061','active',true);
 INSERT INTO public.price_plans(id,company_id,name,plan_code) VALUES(plan_id,co,'Provpris','plan-1061');
 INSERT INTO public.price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,snapshot_json,status,locked_at,published_at)
 VALUES(ppv,co,plan_id,1,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),pricing,'published',now(),now());
 INSERT INTO public.contract_products(id,company_id,product_code,name,product_category,status,energy_direction)
 VALUES(prod,co,'prod-1061','Provmånad','electricity','active','consumption');
 INSERT INTO public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,
   price_plan_id,price_plan_version_id,binding_months,notice_months,price_areas,automatic_renewal,power_of_attorney_required,
   commercial_snapshot,content_sha256,status,locked_at,approved_at,energy_direction)
 VALUES(pv,prod,1,'private','variable_monthly','spot',plan_id,ppv,0,1,ARRAY['SE3'],false,false,
   pricing,encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'approved',now(),now(),'consumption')
 RETURNING required_legal_modules INTO modules;
 IF NOT ('withdrawal_right'=ANY(modules)) OR cardinality(modules)<1 THEN RAISE EXCEPTION 'seed1061_missing_terms'; END IF;
 INSERT INTO public.contract_price_options(company_id,contract_product_version_id,price_plan_version_id,option_reference,
   option_code,customer_name,contract_type,binding_months,notice_months,auto_renew_enabled,status)
 VALUES(co,pv,ppv,'test-1061','test-1061','Provval','variable_monthly',0,1,false,'active');
 SELECT jsonb_build_object('documents',jsonb_agg(jsonb_build_object('module_key',k,'body','Provtext '||k,
   'title','Provdokument '||k,'body_sha256',encode(sha256(convert_to('Provtext '||k,'UTF8')),'hex')) ORDER BY k))
 INTO doc FROM unnest(modules) k;
 INSERT INTO public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,
   rendered_snapshot,content_sha256,status,published_at,locked_at)
 VALUES(lb,co,pv,7,'ops_standard',doc,encode(sha256(convert_to(doc::text,'UTF8')),'hex'),'published',now(),now());
 INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
   rendered_body,content_sha256,sort_order)
 SELECT lb,k,'Provdokument '||k,'villkor-7','Provtext '||k,encode(sha256(convert_to('Provtext '||k,'UTF8')),'hex'),i::integer
 FROM unnest(modules) WITH ORDINALITY AS u(k,i);
 INSERT INTO public.tenant_contract_assignments(id,company_id,contract_product_version_id,status,internal_sales_allowed)
 VALUES(ta,co,pv,'active',true);
 INSERT INTO public.tenant_contract_channels(assignment_id,channel,status) VALUES(ta,'internal','active');
 INSERT INTO public.contract_publications(id,assignment_id,channel,status) VALUES(pub_id,ta,'internal','published');
 publication:=jsonb_build_object('source_contract_offer_id',offer,'commercial_snapshot',pricing,'legal_snapshot',doc);
 INSERT INTO public.contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,customer_type,channel,publication_snapshot,offer_reference,
   content_sha256,status,published_at,locked_at,energy_direction)
 VALUES(cpv,pub_id,1,pv,plan_id,ppv,lb,'private','internal',publication,'test-offer-1061',
   encode(sha256(convert_to(publication::text,'UTF8')),'hex'),'published',now(),now(),'consumption');
 INSERT INTO public.contract_offers(id,company_id,name,slug,offer_version,status,lifecycle_status,is_active,
   contract_product_id,contract_product_version_id,price_plan_id,price_plan_version_id,legal_bundle_version_id,
   customer_type,contract_type,energy_direction,commercial_snapshot,terms_version,power_of_attorney_required,
   power_of_attorney_mode,vat_rate,invoice_fee_sek,monthly_fee_sek,default_binding_months,default_notice_months,automatic_renewal)
 VALUES(offer,co,'Provavtal','prov-1061','v1','active','published',true,prod,pv,plan_id,ppv,lb,'private','variable_monthly',
   'consumption',pricing,'terms-7',false,'not_required',0.25,0,0,0,1,false);
 INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
   contract_offer_id,contract_product_id,contract_product_version_id,contract_publication_version_id,
   price_plan_id,price_plan_version_id,legal_bundle_version_id,source_type,status,contract_name,contract_type,
   energy_direction,offer_reference,commercial_snapshot,price_snapshot,monthly_fee_sek,invoice_fee_sek,binding_months,
   notice_months,optional_fee_lines,agreement_channel,starts_at,expected_start_at,requested_start_date,requested_start_mode,
   calculated_earliest_start_date,start_date_source,contract_version,terms_version,auto_renew_enabled,metadata)
 VALUES(ct,co,cu,site,site,point,offer,prod,pv,cpv,plan_id,ppv,lb,'catalog','draft','Provavtal','variable_monthly',
   'consumption','test-offer-1061',pricing,pricing,0,0,0,1,'[]','internal',activation,activation,activation,'specific_date',
   NULL,'internal_offer_switch','v1','terms-7',false,'{"source_of_truth":"contract_price_options","price_option_reference":"test-1061"}');
 INSERT INTO public.contract_price_snapshots(id,company_id,contract_id,customer_id,source,price_plan_version_id,
   pricing_model,base_price_components_snapshot,price_components_snapshot,snapshot_json,valid_from,
   snapshot_schema_version,price_option_reference,invoice_delivery_method,snapshot_hash,snapshot_quality)
 VALUES(snap,co,ct,cu,'internal_customer_contract_selection',ppv,'spot',pricing->'base_price_components_snapshot','[]',
   pricing,activation,'gridex_contract_pricing_v6_selection','test-1061','email',
   encode(sha256(convert_to(pricing::text,'UTF8')),'hex'),'canonical');
 UPDATE public.customer_contracts SET contract_price_snapshot_id=snap WHERE id=ct AND company_id=co AND customer_id=cu;
 UPDATE public.customer_contracts SET status='pending_signature'
 WHERE id=ct AND company_id=co AND customer_id=cu AND status='draft' RETURNING * INTO STRICT stored;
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
END $fixture$;
SET LOCAL gridex.cases1062='seed1061-disposable';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL client_min_messages=notice;
-- Only for a disposable PG17 connected via a Unix socket, inside the seed1061 transaction.
-- No COMMIT. Successful mutations are rolled back inside this block as well.
DO $cases1062$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 rq constant uuid:='10610000-0000-4000-8000-000000000008';
 tok constant text:=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex');
 iphash constant text:=encode(sha256(convert_to('192.0.2.61','UTF8')),'hex');
 proof jsonb; ans jsonb; candidate jsonb; original jsonb; terms jsonb; early integer;
 result jsonb; w uuid; expected text; expected_state text; attempt text; method text;
 md jsonb; sig jsonb; approved_at timestamptz; t0 timestamptz;
 tests integer:=0; was_waiting boolean; before_counts bigint[]; after_counts bigint[];
 signed_ct public.customer_contracts%ROWTYPE;
BEGIN
 IF current_setting('gridex.cases1062',true) IS DISTINCT FROM 'seed1061-disposable'
    OR current_setting('server_version_num')::integer / 10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR EXISTS (SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled)
    OR EXISTS (SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR auth.role() IS DISTINCT FROM 'service_role'
    OR NOT EXISTS (SELECT FROM public.companies WHERE id=co AND operating_environment='test'
       AND outbound_frozen AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
    OR EXISTS (SELECT FROM public.ediel_production_state WHERE company_id=co AND state='live')
    OR NOT EXISTS (SELECT FROM public.customers WHERE id=cu AND company_id=co AND customer_type='private'
       AND source='seed1061')
    OR NOT EXISTS (SELECT FROM public.customer_contracts WHERE id=ct AND company_id=co AND customer_id=cu
       AND status='pending_signature' AND signed_at IS NULL AND start_date_source='internal_offer_switch'
       AND contract_version='v1' AND terms_version='terms-7')
    OR gridex_ediel_readiness.company_is_test_v1(co)
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
    OR EXISTS (SELECT FROM gridex_first_z03.owner_bindings WHERE company_id=co)
 THEN RAISE EXCEPTION 'cases1062_disposable_seed_required'; END IF;
 SELECT metadata INTO STRICT original FROM public.customer_contract_signature_requests
   WHERE company_id=co AND customer_id=cu AND customer_contract_id=ct AND id=rq
     AND token_hash=tok AND used_at IS NULL AND revoked_at IS NULL;
 IF original ?| ARRAY['order_answer','accepted_order','accepted_switch_basis'] THEN
   RAISE EXCEPTION 'cases1062_request_not_fresh';
 END IF;
 SELECT ARRAY[(SELECT count(*) FROM public.ediel_outbox),(SELECT count(*) FROM public.ediel_messages),
   (SELECT count(*) FROM public.tenant_email_outbox),(SELECT count(*) FROM public.manual_email_outbox),
   (SELECT count(*) FROM public.outbound_requests),(SELECT count(*) FROM gridex_first_z03.owner_bindings)] INTO before_counts;
 proof:=public.gridex_get_customer_contract_signature_receipt_v1(tok);
 IF (proof @> jsonb_build_object('company_id',co,'customer_id',cu,'contract_id',ct,'request_id',rq,
        'signed_at',NULL,'used_at',NULL,'status','pending_signature','starts_at','2099-11-01')
    AND proof->'switch_start' @> '{"source":"internal_offer_switch","mode":"specific_date","direction":"consumption","day":"2099-11-01","expected":"2099-11-01","calculated":null}'::jsonb
    AND proof#>>'{switch_start,review}' ~ '^[0-9a-f]{64}$'
    AND proof#>>'{order_terms,payment_obligation,version}'='payment_obligation_v1'
    AND proof#>>'{order_terms,payment_obligation,text}'='Jag godkänner att beställningen av el innebär att jag blir betalningsskyldig enligt avtalet.'
    AND proof#>>'{order_terms,payment_obligation,button}'='Beställ el med betalningsskyldighet'
    AND jsonb_array_length(proof->'legal_versions')>0
    AND proof->>'pricing_snapshot_sha256'=encode(sha256(convert_to((proof->'pricing_snapshot')::text,'UTF8')),'hex')
    AND (public.gridex_get_customer_contract_signature_receipt_v1(tok)#>'{switch_start,review}')=proof#>'{switch_start,review}')
    IS NOT TRUE THEN RAISE EXCEPTION 'cases1062_display_not_bound'; END IF;
 early:=(public.gridex_early_start_text_v1()->>'version')::integer;
 IF early IS NULL THEN RAISE EXCEPTION 'cases1062_early_version_missing'; END IF;
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',proof#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',proof#>>'{switch_start,review}','early_version',NULL));
 terms:=proof#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;
 RAISE NOTICE 'PASS cases1062 receipt, payment wording, legal documents and locked price';
 FOREACH attempt IN ARRAY ARRAY['missing_payment','unchecked','stale_payment','missing_review','stale_review',
   'missing_early_field','stale_early','different_terms','different_contract','direct_v1','direct_v2','direct_v3'] LOOP
   candidate:=ans;
   expected:='signature_switch_date_unconfirmed'; expected_state:='40001';
   IF attempt IN ('missing_payment','unchecked','stale_payment','direct_v2','direct_v3') THEN
     expected:='payment_obligation_required'; expected_state:='23514';
   END IF;
   BEGIN
     CASE attempt
       WHEN 'missing_payment' THEN candidate:=ans-'payment_obligation';
       WHEN 'unchecked' THEN candidate:=jsonb_set(ans,'{payment_obligation,accepted}','false');
       WHEN 'stale_payment' THEN candidate:=jsonb_set(ans,'{payment_obligation,version}','"obsolete"');
       WHEN 'missing_review' THEN candidate:=ans-'switch_review';
       WHEN 'stale_review' THEN candidate:=jsonb_set(ans,'{switch_review,review}',to_jsonb(repeat('0',64)));
       WHEN 'missing_early_field' THEN candidate:=ans#-'{switch_review,early_version}';
       WHEN 'stale_early' THEN candidate:=jsonb_set(ans,'{switch_review,early_version}',to_jsonb(early+1));
       WHEN 'different_terms' THEN UPDATE public.customer_contracts SET terms_version='terms-8' WHERE id=ct AND company_id=co;
       WHEN 'different_contract' THEN UPDATE public.customer_contracts SET contract_version='v2' WHERE id=ct AND company_id=co;
       ELSE NULL;
     END CASE;
     IF attempt IN ('different_terms','different_contract') AND
       (public.gridex_get_customer_contract_signature_receipt_v1(tok)#>'{switch_start,review}') IS NOT DISTINCT FROM proof#>'{switch_start,review}' THEN
       RAISE EXCEPTION 'cases1062_unchanged_review_%',attempt;
     END IF;
     BEGIN
       CASE attempt
         WHEN 'direct_v1' THEN PERFORM public.gridex_finalize_customer_contract_signature_v1(tok,iphash,'cases1062');
         WHEN 'direct_v2' THEN PERFORM public.gridex_finalize_customer_contract_signature_v2(tok,iphash,'cases1062',NULL,false,'{}',NULL);
         WHEN 'direct_v3' THEN PERFORM public.gridex_finalize_customer_contract_signature_v3(tok,iphash,'cases1062',NULL,false,'{}',NULL,'Z03');
         ELSE PERFORM public.gridex_finalize_customer_contract_signature_v4(tok,iphash,'cases1062',NULL,false,'{}',NULL,'Z03',candidate);
       END CASE;
       RAISE EXCEPTION 'cases1062_unexpected_acceptance_%',attempt;
     EXCEPTION WHEN SQLSTATE '23514' OR SQLSTATE '40001' THEN
       IF SQLSTATE<>expected_state OR SQLERRM<>expected THEN RAISE; END IF;
     END;
     RAISE SQLSTATE 'ZX662';
   EXCEPTION WHEN SQLSTATE 'ZX662' THEN NULL;
   END;
   IF NOT EXISTS (SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=rq AND metadata=original AND used_at IS NULL)
    OR EXISTS(SELECT FROM public.customer_contract_acceptances WHERE customer_contract_id=ct)
    OR EXISTS(SELECT FROM public.customer_contract_confirmation_deliveries WHERE signature_request_id=rq)
    OR EXISTS(SELECT FROM gridex_ediel_readiness.waiting_new_business WHERE customer_contract_id=ct)
    THEN RAISE EXCEPTION 'cases1062_partial_acceptance_%',attempt; END IF;
   tests:=tests+1;
   RAISE NOTICE 'PASS cases1062 %',attempt;
 END LOOP;

 FOREACH attempt IN ARRAY ARRAY['direct','direct_without_method','wait_changed_terms','wait_missing_payment','wait_altered_payment','wait_resume'] LOOP
   was_waiting:=attempt LIKE 'wait_%';
   method:=CASE WHEN attempt='direct_without_method' THEN NULL ELSE 'Z03' END;
   BEGIN
     IF was_waiting THEN
       -- A temporary hold on this isolated, synthetic database. No tenant approval.
       INSERT INTO public.ediel_new_business_gate_settings (id,enforcement_enabled,enforcement_changed_by,enforcement_changed_at,enforcement_reason)
         VALUES (true,true,'10610000-0000-4000-8000-000000001062',clock_timestamp(),'cases1062 NY.68 isolated synthetic hold')
         ON CONFLICT (id) DO UPDATE SET enforcement_enabled=true,enforcement_changed_by=excluded.enforcement_changed_by,
           enforcement_changed_at=excluded.enforcement_changed_at,enforcement_reason=excluded.enforcement_reason;
       IF gridex_ediel_readiness.new_business_hold_v1(co,cu,'contract_sign') IS NULL THEN
          RAISE EXCEPTION 'cases1062_hold_not_active'; END IF;
     END IF;
     t0:=clock_timestamp();
     result:=public.gridex_finalize_customer_contract_signature_v4(tok,iphash,'cases1062',NULL,false,'{}',NULL,method,ans);
     SELECT metadata INTO STRICT md FROM public.customer_contract_signature_requests WHERE company_id=co AND id=rq;
     approved_at:=(md#>>'{accepted_order,payment_obligation,accepted_at}')::timestamptz;
     IF (md->'order_answer'=ans AND md#>'{accepted_order,switch_review}'=ans->'switch_review'
       AND md#>'{accepted_order,payment_obligation,accepted}'='true'::jsonb
       AND (md#>'{accepted_order,payment_obligation}')-'accepted'-'accepted_at'=proof#>'{order_terms,payment_obligation}'
       AND approved_at BETWEEN t0 AND clock_timestamp()
       AND (CASE WHEN method IS NULL THEN NOT md ? 'accepted_switch_basis'
            ELSE md#>>'{accepted_switch_basis,requestedMethod}'=method END)
       AND (terms IS NULL OR md#>'{accepted_order,production_receipt_terms,accepted}'='false'::jsonb)) IS NOT TRUE THEN
       RAISE EXCEPTION 'cases1062_bad_order_evidence_%',attempt; END IF;
     IF was_waiting THEN
       w:=(result->>'waiting_id')::uuid;
       IF (result->'waiting'='true'::jsonb AND result->>'request_id'=rq::text AND EXISTS(
         SELECT FROM gridex_ediel_readiness.waiting_new_business WHERE id=w AND company_id=co AND customer_id=cu
           AND customer_contract_id=ct AND request_key=rq::text AND action='contract_sign' AND channel='online_link'
           AND status='waiting' AND finished_at IS NULL)
         AND EXISTS(SELECT FROM public.customer_contracts WHERE id=ct AND company_id=co AND status='pending_signature' AND signed_at IS NULL)
         AND (public.gridex_get_customer_contract_signature_receipt_v1(tok)#>'{switch_start,review}')=proof#>'{switch_start,review}'
         AND NOT EXISTS(SELECT FROM public.customer_contract_acceptances WHERE customer_contract_id=ct)
         AND NOT EXISTS(SELECT FROM public.customer_contract_confirmation_deliveries WHERE signature_request_id=rq))
         IS NOT TRUE THEN RAISE EXCEPTION 'cases1062_wait_not_preserved'; END IF;
       -- Neither a change of method nor a different payment response may replace prior evidence.
       BEGIN
         PERFORM public.gridex_finalize_customer_contract_signature_v4(tok,iphash,'cases1062',NULL,false,'{}',NULL,'Z04',ans);
         RAISE EXCEPTION 'cases1062_changed_method_allowed';
       EXCEPTION WHEN SQLSTATE '40001' THEN IF SQLERRM<>'signature_request_scope_changed' THEN RAISE; END IF; END;
       BEGIN
         PERFORM public.gridex_finalize_customer_contract_signature_v4(tok,iphash,'cases1062',NULL,false,'{}',NULL,method,ans-'payment_obligation');
         RAISE EXCEPTION 'cases1062_changed_order_allowed';
       EXCEPTION WHEN SQLSTATE '40001' THEN IF SQLERRM<>'receipt_version_changed' THEN RAISE; END IF; END;
       result:=public.gridex_release_waiting_new_business_v1(co,w);
       IF result->>'status' IS DISTINCT FROM 'waiting' THEN RAISE EXCEPTION 'cases1062_early_release'; END IF;
       IF NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=rq AND company_id=co AND used_at IS NULL AND metadata=md) THEN
          RAISE EXCEPTION 'cases1062_wait_evidence_mutated'; END IF;
       -- Restore the disposable fixture's gate state for the real resume RPC, without any actor attestation.
       UPDATE public.ediel_new_business_gate_settings SET enforcement_enabled=false WHERE id AND enforcement_changed_by='10610000-0000-4000-8000-000000001062';
       IF NOT FOUND OR gridex_ediel_readiness.new_business_gate_enabled_v1() THEN RAISE EXCEPTION 'cases1062_gate_not_restored'; END IF;
       CASE attempt
         WHEN 'wait_changed_terms' THEN
           UPDATE public.customer_contracts SET terms_version='terms-8' WHERE id=ct AND company_id=co;
           expected:='signature_switch_date_unconfirmed';
         WHEN 'wait_missing_payment' THEN
           UPDATE public.customer_contract_signature_requests SET metadata=metadata#-'{order_answer,payment_obligation}' WHERE id=rq AND company_id=co;
           expected:='payment_obligation_required';
         WHEN 'wait_altered_payment' THEN
           UPDATE public.customer_contract_signature_requests SET metadata=jsonb_set(metadata,'{accepted_order,payment_obligation,accepted}','false') WHERE id=rq AND company_id=co;
           expected:='receipt_version_changed';
         ELSE expected:=NULL;
       END CASE;
       result:=public.gridex_release_waiting_new_business_v1(co,w);
       IF expected IS NOT NULL THEN
         IF (result->>'status'='needs_handler' AND result->>'error'=expected AND EXISTS (
             SELECT FROM gridex_ediel_readiness.waiting_new_business x JOIN public.customer_operation_tasks t
               ON t.id=x.task_id AND t.company_id=x.company_id AND t.customer_id=x.customer_id
             WHERE x.id=w AND x.company_id=co AND x.status='needs_handler' AND x.finished_at IS NULL
               AND x.last_error=expected AND t.status='action_required')
           AND EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=rq AND used_at IS NULL)
           AND EXISTS(SELECT FROM public.customer_contracts WHERE company_id=co AND id=ct AND status='pending_signature' AND signed_at IS NULL)
           AND NOT EXISTS(SELECT FROM public.customer_contract_acceptances WHERE customer_contract_id=ct)
           AND NOT EXISTS(SELECT FROM public.customer_contract_confirmation_deliveries WHERE signature_request_id=rq)
           AND NOT EXISTS(SELECT FROM public.customer_operation_jobs WHERE company_id=co AND idempotency_key='contract-signed:'||ct::text))
           IS NOT TRUE THEN RAISE EXCEPTION 'cases1062_expected_review_%_got_%',attempt,result->>'status'; END IF;
         RAISE SQLSTATE 'ZX662';
       END IF;
       IF result->>'status' IS DISTINCT FROM 'done' OR NOT EXISTS(
         SELECT FROM gridex_ediel_readiness.waiting_new_business WHERE id=w AND company_id=co AND status='done' AND finished_at IS NOT NULL)
       THEN RAISE EXCEPTION 'cases1062_resume_not_done_%',result->>'status'; END IF;
     ELSIF result->'already_signed' IS DISTINCT FROM 'false'::jsonb THEN
       RAISE EXCEPTION 'cases1062_expected_fresh_signature'; END IF;
     SELECT * INTO STRICT signed_ct FROM public.customer_contracts WHERE company_id=co AND customer_id=cu AND id=ct;
     sig:=signed_ct.signature_snapshot;
     IF (signed_ct.status='signed' AND signed_ct.signed_at>=approved_at
       AND signed_ct.signed_version='v1' AND signed_ct.terms_signed_version='terms-7'
       AND sig->>'schema'='gridex_online_contract_signature_v2'
       AND sig->>'signature_request_id'=rq::text AND sig->>'company_id'=co::text AND sig->>'customer_id'=cu::text AND sig->>'contract_id'=ct::text
       AND sig->'switch_review'=ans->'switch_review' AND sig->'payment_obligation'=md#>'{accepted_order,payment_obligation}'
       AND (sig->'switch_basis' IS NOT DISTINCT FROM md->'accepted_switch_basis')
       AND sig->>'pricing_snapshot_sha256'=proof->>'pricing_snapshot_sha256'
       AND signed_ct.signature_snapshot_sha256=encode(sha256(convert_to(sig::text,'UTF8')),'hex')
       AND EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=rq AND company_id=co AND used_at=signed_ct.signed_at AND metadata=md))
       IS NOT TRUE THEN RAISE EXCEPTION 'cases1062_signature_mismatch_%',attempt; END IF;
     IF public.gridex_record_early_start_v1(co,cu,ct,'signing',early,rq::text,NULL,NULL) IS DISTINCT FROM false THEN
       RAISE EXCEPTION 'cases1062_unselected_early_accepted'; END IF;
     -- Replay returns the original evidence only. A second call may not add consent.
     result:=public.gridex_finalize_customer_contract_signature_v4(tok,iphash,'cases1062-replay',NULL,false,'{}',NULL,method,
       jsonb_set(ans,'{switch_review,early_version}',to_jsonb(early)));
     IF (result->'already_signed'='true'::jsonb AND result->>'signature_snapshot_sha256'=signed_ct.signature_snapshot_sha256
       AND NOT (result ? 'switch_start') AND result->'order_terms'='null'::jsonb
       AND EXISTS(SELECT FROM public.customer_contracts WHERE id=ct AND company_id=co AND signed_at=signed_ct.signed_at AND signature_snapshot=sig)
       AND EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=rq AND company_id=co AND used_at=signed_ct.signed_at AND metadata=md)
       AND (SELECT count(*) FROM public.customer_contract_acceptances WHERE company_id=co AND customer_contract_id=ct)=1
       AND (SELECT count(*) FROM public.customer_contract_evidence WHERE company_id=co AND customer_contract_id=ct AND evidence_type='online_acceptance')=1
       AND (SELECT count(*) FROM public.customer_contract_confirmation_deliveries WHERE company_id=co AND customer_contract_id=ct)=1
       AND EXISTS(SELECT FROM public.customer_contract_confirmation_deliveries WHERE company_id=co AND signature_request_id=rq AND state='pending' AND attempts=0)
       AND (SELECT count(*) FROM public.customer_operation_jobs WHERE company_id=co AND customer_id=cu AND job_type='start_supplier_switch'
         AND idempotency_key='contract-signed:'||ct::text)=1
       AND EXISTS(SELECT FROM public.customer_operation_jobs WHERE company_id=co AND customer_id=cu AND job_type='start_supplier_switch'
         AND idempotency_key='contract-signed:'||ct::text AND status='needs_review' AND review_reason_code='poa_not_granted')
       AND NOT EXISTS(SELECT FROM public.powers_of_attorney WHERE company_id=co AND customer_contract_id=ct)
       AND NOT EXISTS(SELECT FROM gridex_contract_notice_receipts.early_start_requests WHERE company_id=co AND contract_id=ct))
       IS NOT TRUE THEN RAISE EXCEPTION 'cases1062_replay_or_duplicate_%',attempt; END IF;
     SELECT ARRAY[(SELECT count(*) FROM public.ediel_outbox),(SELECT count(*) FROM public.ediel_messages),
       (SELECT count(*) FROM public.tenant_email_outbox),(SELECT count(*) FROM public.manual_email_outbox),
       (SELECT count(*) FROM public.outbound_requests),(SELECT count(*) FROM gridex_first_z03.owner_bindings)] INTO after_counts;
     IF after_counts IS DISTINCT FROM before_counts THEN RAISE EXCEPTION 'cases1062_unexpected_output'; END IF;
     RAISE SQLSTATE 'ZX662';
   EXCEPTION WHEN SQLSTATE 'ZX662' THEN NULL;
   END;
   IF NOT EXISTS (SELECT FROM public.customer_contract_signature_requests WHERE id=rq AND company_id=co AND metadata=original AND used_at IS NULL)
     OR gridex_ediel_readiness.new_business_gate_enabled_v1()
     OR EXISTS(SELECT FROM gridex_ediel_readiness.waiting_new_business WHERE customer_contract_id=ct)
     OR EXISTS(SELECT FROM public.customer_contract_acceptances WHERE customer_contract_id=ct)
     OR EXISTS(SELECT FROM public.customer_contract_confirmation_deliveries WHERE signature_request_id=rq)
     OR (public.gridex_get_customer_contract_signature_receipt_v1(tok)#>'{switch_start,review}') IS DISTINCT FROM proof#>'{switch_start,review}'
     THEN RAISE EXCEPTION 'cases1062_rollback_incomplete_%',attempt; END IF;
   tests:=tests+1;
   RAISE NOTICE 'PASS cases1062 %',attempt;
 END LOOP;
 IF tests<>18 THEN RAISE EXCEPTION 'cases1062_case_count'; END IF;
 RAISE NOTICE 'PASS cases1062 receipt plus % isolated scenarios, every change rolled back',tests;
END $cases1062$;
SELECT 1; ROLLBACK;
