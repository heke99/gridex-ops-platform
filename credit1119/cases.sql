-- Private isolated PostgreSQL 17 only. Caller must abort on first error and close the session.
begin isolation level read committed;
set local statement_timeout = '15s';
set local lock_timeout = '2s';
do $guard$
begin
 if current_setting('server_version_num')::int not between 170000 and 179999
 or current_setting('listen_addresses')<>'' or inet_client_addr() is not null
 or current_setting('session_replication_role')<>'origin' or current_setting('role')<>'none'
 or exists (select from public.companies)
 or exists (select from public.customer_invoices)
 or exists (select from public.webhook_subscriptions where status='active')
 or exists (select from public.ediel_outbox)
 or exists (select from public.outbound_requests)
 then raise exception 'isolated_empty_credit1119_scope_required'; end if;
 if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc
     where oid='public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)'::regprocedure)
      is distinct from 'e9ed225fb188216e8ec39735833426fe671cec2e7f12cd9e2ffe82dfeb4309f2'
 then raise exception '79284_required'; end if;
end $guard$;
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
   power_of_attorney_mode,invoice_fee_sek,monthly_fee_sek,default_binding_months,default_notice_months,automatic_renewal)
 VALUES(offer,co,'Provavtal','prov-1061','v1','active','published',true,prod,pv,plan_id,ppv,lb,'private','variable_monthly',
   'consumption',pricing,'terms-7',false,'not_required',0,0,0,1,false);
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
-- No GRANT, role grants, superusers or impersonation of existing users.
-- Use the same two independent permission rows as the invoice-chain fixture.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 a uuid;
 k text;
 addr text;
begin
 foreach k in array array['billing_underlay.write','billing_adjustment.full_credit_decide'] loop
  a:=gen_random_uuid(); addr:=a::text||'@credit1119.invalid';
  insert into auth.users(id,email,email_confirmed_at) values(a,addr,now());
  insert into public.user_profiles(id,email,full_name,user_status) values(a,addr,'Prov 1119','active');
  insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
  values(co,a,'member','active',true,now());
  insert into public.permissions(key,name,is_active) values(k,k,true) on conflict(key) do nothing;
  insert into public.user_permissions(company_id,user_id,permission_id) select co,a,id from public.permissions where key=k;
  if public.gridex_actor_has_company_permission(a,co,k) is not true then raise exception 'credit1119_permission_%',k; end if;
  perform set_config(case when k='billing_underlay.write' then 'credit1119.operator' else 'credit1119.finance' end,a::text,true);
 end loop;
 if public.gridex_actor_has_company_permission(current_setting('credit1119.operator')::uuid,co,'billing_adjustment.full_credit_decide') is not false
 or public.gridex_actor_has_company_permission(current_setting('credit1119.finance')::uuid,co,'billing_underlay.write') is not false
 then raise exception 'credit1119_permission_overlap'; end if;
end $fixture$;
set local request.jwt.claim.role='service_role';
set local request.jwt.claims='{"role":"service_role"}';
savepoint one_case;
set local credit1119.source='manual';
set local credit1119.variant='full';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='manual';
set local credit1119.variant='split';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_group_v1';
set local credit1119.variant='issuer';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_group_v1';
set local credit1119.variant='missing';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_group_v1';
set local credit1119.variant='partial';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_group_v1';
set local credit1119.variant='excess';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_group_v1';
set local credit1119.variant='mismatch';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_group_v1';
set local credit1119.variant='exact';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_price_series_test_v1';
set local credit1119.variant='issuer';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_price_series_test_v1';
set local credit1119.variant='missing';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_price_series_test_v1';
set local credit1119.variant='partial';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_price_series_test_v1';
set local credit1119.variant='excess';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_price_series_test_v1';
set local credit1119.variant='mismatch';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;
savepoint one_case;
set local credit1119.source='invoice_price_series_test_v1';
set local credit1119.variant='exact';
-- Initial state only. The grouped and series cases with a synthetic note
-- test the decision reader only. Their real issuer refusal is checked separately.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 st constant uuid:='10610000-0000-4000-8000-000000000004';
 pt constant uuid:='10610000-0000-4000-8000-000000000005';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=gen_random_uuid(); li uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
 ba uuid:=gen_random_uuid(); untouched uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
 r uuid; run_id uuid; ord int:=0;
begin
 if current_setting('session_replication_role')<>'origin' then raise exception 'origin_required'; end if;
 perform set_config('credit1119.original',iv::text,true);
 perform set_config('credit1119.line',li::text,true);
 perform set_config('credit1119.task',task::text,true);
 perform set_config('credit1119.basis',ba::text,true);
 perform set_config('credit1119.untouched',untouched::text,true);
 insert into public.billing_underlays(id,company_id,customer_id,site_id,metering_point_id,underlay_month,underlay_year,status,total_kwh,billing_period_start,billing_period_end)
 values (ba,co,cu,st,pt,11,2099,'received',case when src='manual' then 100 else 50 end,'2099-11-01','2099-11-15'),
 (untouched,co,cu,st,pt,11,2099,'received',50,'2099-11-16','2099-11-30');
 insert into public.customer_invoices(id,company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,invoice_number,status,issued_at,currency,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,source_system)
 values(iv,co,cu,case when src='manual' then ba else null end,'TEST-1119','TEST-1119','1119',
  case when typ in ('full','split','issuer') then 'issued' else 'credited' end,now(),'SEK',100,100,25,125,src);
 insert into public.customer_invoice_lines(id,company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
 values(li,co,iv,cu,'Prov',100,1,100,25,125,0.25);
 if src='invoice_group_v1' then
  foreach r in array array[ba,untouched] loop
   insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot)
   values(co,r,iv,'{"calculation":{"total_kwh":"50","total_sek_inc_vat":"62.50"}}');
  end loop;
 elsif src='invoice_price_series_test_v1' then
  insert into gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
  values(reservation,co,cu,ct,st,pt,'2099-11','{}',encode(sha256(convert_to('{}','UTF8')),'hex'));
  foreach r in array array[ba,untouched] loop
   ord:=ord+1;
   insert into public.pricing_runs(company_id,customer_id,billing_underlay_id,total_ex_vat,vat_amount,total_inc_vat)
   values(co,cu,r,50,12.5,62.5) returning id into run_id;
   insert into gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
   values(co,reservation,ord,r,run_id);
  end loop;
  insert into gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash)
  values(co,reservation,iv,repeat('b',64));
 elsif src<>'manual' then raise exception 'unknown case'; end if;
 update public.billing_underlays set billing_block_reason='billing_underlay_correction_review_required'
 where company_id=co and id=ba;
 insert into public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,status,title,metadata)
 values(task,co,cu,st,pt,'billing_underlay_correction_review','open','Prov',jsonb_build_object('billingUnderlayId',ba,'reason','invoiced'));
 if typ in ('partial','excess','exact','mismatch') then
  insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
  values(co,iv,'1119','KR-100001','amount','synthetic:1',repeat('a',64),'Prov','SEK',-20,-5,-25,fin);
  if typ<>'partial' then
   insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
   values(co,iv,case when typ='mismatch' then '1118' else '1119' end,'KR-100002','amount','synthetic:2',repeat('b',64),'Prov','SEK',
    case when typ='excess' then -84 else -80 end,case when typ='excess' then -21 else -20 end,
    case when typ='excess' then -105 else -100 end,fin);
  end if;
 end if;
end $fixture$;
set local role service_role;
do $check$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 op uuid:=current_setting('credit1119.operator')::uuid;
 fin uuid:=current_setting('credit1119.finance')::uuid;
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; li uuid:=current_setting('credit1119.line')::uuid;
 task uuid:=current_setting('credit1119.task')::uuid; ba uuid:=current_setting('credit1119.basis')::uuid;
 ref text:='KR-100001'; receipt jsonb; result jsonb; req jsonb;
begin
 if auth.role() is distinct from 'service_role' or current_setting('session_replication_role')<>'origin'
 then raise exception 'service_origin_required'; end if;
 if typ='issuer' then
  begin
   perform public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:source','Prov',null);
   raise exception 'group_credited_as_single';
  exception when sqlstate '55000' then
   if sqlerrm<>'single_invoice_credit_original_not_creditable' then raise; end if;
  end;
 elsif typ in ('full','split') then
  if typ='split' then
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','20.00'));
   receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:part','Prov',req);
   if not (receipt @> '{"existing":false,"originalStatus":"issued","mode":"amount"}')
    or (receipt->>'remainingAmountIncVat')::numeric is distinct from 100
    or (receipt->>'amountIncVat')::numeric is distinct from -25 then raise exception 'partial_amount_wrong'; end if;
   begin
    perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',receipt->>'creditNumber');
    raise exception 'partial_accepted';
   exception when sqlstate '55000' then
    if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
   end;
   req:=jsonb_build_array(jsonb_build_object('line_id',li,'amount_ex_vat','80.00'));
  end if;
  receipt:=public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req);
  if not (receipt @> '{"existing":false,"originalStatus":"credited"}')
   or (receipt->>'remainingAmountIncVat')::numeric is distinct from 0
   or (receipt->>'amountIncVat')::numeric is distinct from (case when typ='split' then -100 else -125 end)
   or (receipt->>'creditedAmountIncVat')::numeric is distinct from 125
   or public.gridex_issue_single_invoice_credit_v1(co,iv,fin,'credit1119:done','Prov',req)
      is distinct from (receipt||'{"existing":true}'::jsonb) then raise exception 'credit_amount_or_retry_wrong'; end if;
  ref:=receipt->>'creditNumber';
 end if;
 begin
  perform public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',
   case when typ in ('full','split','exact') then 'KR-900000' else ref end);
  raise exception 'bad_credit_or_reference_accepted';
 exception when sqlstate '55000' then
  if sqlerrm<>'billing_correction_full_credit_required' then raise; end if;
 end;
 if typ in ('full','split','exact') then
  for i in 1..2 loop
   result:=public.gridex_decide_billing_underlay_correction_v1(co,task,op,'credited','Syntetisk kredit',ref);
   if (result @> jsonb_build_object('kind','credited','billingUnderlayId',ba,'taskId',task,'replayed',i=2)) is not true
   then raise exception 'decision_not_idempotent'; end if;
  end loop;
 end if;
end $check$;
reset role;
do $verify$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 src text:=current_setting('credit1119.source');
 typ text:=current_setting('credit1119.variant');
 iv uuid:=current_setting('credit1119.original')::uuid; task uuid:=current_setting('credit1119.task')::uuid;
 ba uuid:=current_setting('credit1119.basis')::uuid; other_ba uuid:=current_setting('credit1119.untouched')::uuid;
 ok boolean:=typ in ('full','split','exact');
 n int:=case when typ in ('issuer','missing') then 0 when typ in ('full','partial') then 1 else 2 end;
begin
 if (select count(*) from gridex_billing_source.correction_decisions where company_id=co and task_id=task)<>ok::int
 or (select count(*) from public.audit_logs where company_id=co and action='billing_underlay_correction.credited' and entity_id=ba::text)<>ok::int
 or (select status from public.customer_operation_tasks where company_id=co and id=task) is distinct from (case when ok then 'done' else 'open' end)
 or (select billing_block_reason from public.billing_underlays where company_id=co and id=ba) is distinct from
    (case when ok then 'billing_underlay_replaced' else 'billing_underlay_correction_review_required' end)
 or not exists(select from public.billing_underlays where company_id=co and id=other_ba and status='received' and billing_block_reason is null)
 or (select count(*) from public.customer_invoices)<>1
 or (select count(*) from gridex_invoice_groups.single_credit_notes where company_id=co and original_invoice_id=iv)<>n
 or not exists(select from public.customer_invoices where company_id=co and id=iv and source_system=src and issued_at is not null and currency='SEK'
     and invoice_number='1119' and amount_inc_vat=125 and (billing_underlay_id is not null)=(src='manual')
     and status=(case when typ='issuer' then 'issued' else 'credited' end))
 or exists (select from public.ediel_outbox) or exists (select from public.outbound_requests)
 or exists (select from public.invoice_export_runs where company_id=co)
 then raise exception 'credit1119_bad_effects_%_%',src,typ; end if;
 raise notice 'credit1119 OK % % decision=% notes=%',src,typ,ok,n;
end $verify$;
rollback to one_case;
release one_case;

rollback;
select not exists(select from public.companies) and not exists(select from public.customer_invoices)
 and not exists(select from public.ediel_outbox) and not exists(select from public.outbound_requests)
 and current_setting('session_replication_role')='origin' as rolled_back_clean;
