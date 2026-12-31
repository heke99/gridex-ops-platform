-- Private isolated PostgreSQL 17 only. Caller must abort on first error and close the session.
begin isolation level read committed;
set local statement_timeout = '15s';
set local lock_timeout = '2s';
do $guard$
begin
 if current_setting('server_version_num')::int not between 170000 and 179999
 or current_setting('listen_addresses')<>'' or inet_client_addr() is not null
 or current_setting('session_replication_role')<>'origin' or current_setting('role')<>'none'
 or (current_database()='snapshot1062' and current_setting('data_directory') like '/dev/shm/%/data'
 and inet_server_addr() is null and (select count(*) from public.companies)=1
 and exists (select from public.companies where id='10610000-0000-4000-8000-000000000001'
  and status='active' and lifecycle_status='active' and operating_environment='test' and not live_ediel_enabled and outbound_frozen and not ediel_production_enabled)
 and not exists(select from public.ediel_production_state where state='live')
 and (select count(*) from public.customers)=1
 and exists(select from public.customers where source='seed1061' and id='10610000-0000-4000-8000-000000000002'
  and company_id='10610000-0000-4000-8000-000000000001' and customer_type='private')
 and exists(select from public.customer_contracts where id='10610000-0000-4000-8000-000000000007'
  and company_id='10610000-0000-4000-8000-000000000001' and customer_id='10610000-0000-4000-8000-000000000002'
  and status='pending_signature' and signed_at is null and contract_version='v1' and terms_version='terms-7')
 and not exists(select from public.billing_underlays) and not exists(select from auth.users where email like '%@credit1119.invalid')) is not true
 or exists (select from public.customer_invoices)
 or exists (select from public.webhook_subscriptions where status='active')
 or exists (select from public.ediel_outbox)
 or exists (select from public.outbound_requests)
 then raise exception 'isolated_snapshot1062_required'; end if;
 if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc
     where oid='public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)'::regprocedure)
      is distinct from 'e9ed225fb188216e8ec39735833426fe671cec2e7f12cd9e2ffe82dfeb4309f2'
 then raise exception '79284_required'; end if;
end $guard$;
do $catalog$ begin
if exists (select * from gridex_ediel_retention.finance_class_catalog except all values 
 ('billing_underlay_source_body','gridex_billing_source','underlay_bindings','underlay_id',ARRAY['source_basis'],'ediel.retention.billing_source_evidence','underlay','redact_finance_copy_body'),
 ('billing_underlay_payload_body','public','billing_underlays','id',ARRAY['payload','pricing_snapshot'],'ediel.retention.billing_source_evidence','underlay','redact_finance_copy_body'),
 ('invoice_calculation_body','public','customer_invoices','id',ARRAY['raw_payload','metadata','calculation_snapshot','portfolio_settlement_snapshot'],'ediel.retention.invoice_copy_evidence','invoice','redact_finance_copy_body'),
 ('invoice_line_body','public','customer_invoice_lines','id',ARRAY['description','metadata'],'ediel.retention.invoice_copy_evidence','invoice_line','redact_finance_copy_body'),
 ('invoice_export_item_body','public','invoice_export_items','id',ARRAY['request_payload','response_payload','error_payload','status_payload','metadata'],'ediel.retention.invoice_copy_evidence','item','redact_finance_copy_body'),
 ('invoice_export_run_body','public','invoice_export_runs','id',ARRAY['readiness_snapshot','metadata'],'ediel.retention.invoice_copy_evidence','run','redact_finance_copy_body'),
 ('invoice_provider_event_body','public','invoice_provider_events','id',ARRAY['payload'],'ediel.retention.invoice_copy_evidence','provider_event','redact_finance_copy_body'),
 ('invoice_purchase_event_body','public','invoice_purchase_events','id',ARRAY['payload'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_document_provider_body','public','invoice_documents','id',ARRAY['provider_payload'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_dead_letter_body','public','invoice_dead_letters','id',ARRAY['payload','error_message'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_export_attempt_body','public','invoice_export_attempts','id',ARRAY['response_excerpt'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('billing_export_item_body','public','billing_export_run_items','id',ARRAY['payload','invoice_address_snapshot','site_address_snapshot','payload_snapshot','adapter_payload_snapshot'],'ediel.retention.invoice_copy_evidence','underlay_child','redact_finance_copy_body'),
 ('partner_export_body','public','partner_exports','id',ARRAY['payload','response_payload','partner_response_log'],'ediel.retention.invoice_copy_evidence','underlay_child','redact_finance_copy_body'),
 ('settlement_calculation_body','public','portfolio_monthly_settlements','id',ARRAY['calculation_snapshot'],'ediel.retention.settlement_copy_evidence','settlement','redact_finance_copy_body'),
 ('settlement_audit_body','public','portfolio_settlement_audit_log','id',ARRAY['old_values','new_values','reason'],'ediel.retention.settlement_copy_evidence','settlement_child','redact_finance_copy_body'),
 ('settlement_invoice_binding_body','public','portfolio_settlement_invoice_bindings','id',ARRAY['settlement_snapshot'],'ediel.retention.settlement_copy_evidence','settlement_child','redact_finance_copy_body')) then raise exception 'unexpected gridex_ediel_retention.finance_class_catalog'; end if;
if exists (select * from gridex_ediel_retention.process_class_catalog except all values 
 ('correction_process_fact_body','facts','redact_process_fact_body'),
 ('correction_process_readset_body','readsets','redact_process_readset_body'),
 ('correction_process_combined_readset_body','combined_snapshots','redact_process_combined_readset_body')) then raise exception 'unexpected gridex_ediel_retention.process_class_catalog'; end if;
if exists (values 
 ('correction_process_fact_body','facts','redact_process_fact_body'),
 ('correction_process_readset_body','readsets','redact_process_readset_body'),
 ('correction_process_combined_readset_body','combined_snapshots','redact_process_combined_readset_body') except all select * from gridex_ediel_retention.process_class_catalog) then raise exception 'missing base.sql gridex_ediel_retention.process_class_catalog'; end if;
if exists (select * from gridex_ediel_retention.invoice_file_catalog except all values 
 ('customer_invoice_document_pdf_bytes','customer_invoice_documents','file_path'),
 ('invoice_export_document_pdf_bytes','invoice_documents','storage_path'),
 ('customer_invoice_pdf_bytes','customer_invoices','pdf_path')) then raise exception 'unexpected gridex_ediel_retention.invoice_file_catalog'; end if;
insert into gridex_ediel_retention.finance_class_catalog select * from (values 
 ('billing_underlay_source_body','gridex_billing_source','underlay_bindings','underlay_id',ARRAY['source_basis'],'ediel.retention.billing_source_evidence','underlay','redact_finance_copy_body'),
 ('billing_underlay_payload_body','public','billing_underlays','id',ARRAY['payload','pricing_snapshot'],'ediel.retention.billing_source_evidence','underlay','redact_finance_copy_body'),
 ('invoice_calculation_body','public','customer_invoices','id',ARRAY['raw_payload','metadata','calculation_snapshot','portfolio_settlement_snapshot'],'ediel.retention.invoice_copy_evidence','invoice','redact_finance_copy_body'),
 ('invoice_line_body','public','customer_invoice_lines','id',ARRAY['description','metadata'],'ediel.retention.invoice_copy_evidence','invoice_line','redact_finance_copy_body'),
 ('invoice_export_item_body','public','invoice_export_items','id',ARRAY['request_payload','response_payload','error_payload','status_payload','metadata'],'ediel.retention.invoice_copy_evidence','item','redact_finance_copy_body'),
 ('invoice_export_run_body','public','invoice_export_runs','id',ARRAY['readiness_snapshot','metadata'],'ediel.retention.invoice_copy_evidence','run','redact_finance_copy_body'),
 ('invoice_provider_event_body','public','invoice_provider_events','id',ARRAY['payload'],'ediel.retention.invoice_copy_evidence','provider_event','redact_finance_copy_body'),
 ('invoice_purchase_event_body','public','invoice_purchase_events','id',ARRAY['payload'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_document_provider_body','public','invoice_documents','id',ARRAY['provider_payload'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_dead_letter_body','public','invoice_dead_letters','id',ARRAY['payload','error_message'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_export_attempt_body','public','invoice_export_attempts','id',ARRAY['response_excerpt'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('billing_export_item_body','public','billing_export_run_items','id',ARRAY['payload','invoice_address_snapshot','site_address_snapshot','payload_snapshot','adapter_payload_snapshot'],'ediel.retention.invoice_copy_evidence','underlay_child','redact_finance_copy_body'),
 ('partner_export_body','public','partner_exports','id',ARRAY['payload','response_payload','partner_response_log'],'ediel.retention.invoice_copy_evidence','underlay_child','redact_finance_copy_body'),
 ('settlement_calculation_body','public','portfolio_monthly_settlements','id',ARRAY['calculation_snapshot'],'ediel.retention.settlement_copy_evidence','settlement','redact_finance_copy_body'),
 ('settlement_audit_body','public','portfolio_settlement_audit_log','id',ARRAY['old_values','new_values','reason'],'ediel.retention.settlement_copy_evidence','settlement_child','redact_finance_copy_body'),
 ('settlement_invoice_binding_body','public','portfolio_settlement_invoice_bindings','id',ARRAY['settlement_snapshot'],'ediel.retention.settlement_copy_evidence','settlement_child','redact_finance_copy_body') except all select * from gridex_ediel_retention.finance_class_catalog) as missing;
if exists (values 
 ('billing_underlay_source_body','gridex_billing_source','underlay_bindings','underlay_id',ARRAY['source_basis'],'ediel.retention.billing_source_evidence','underlay','redact_finance_copy_body'),
 ('billing_underlay_payload_body','public','billing_underlays','id',ARRAY['payload','pricing_snapshot'],'ediel.retention.billing_source_evidence','underlay','redact_finance_copy_body'),
 ('invoice_calculation_body','public','customer_invoices','id',ARRAY['raw_payload','metadata','calculation_snapshot','portfolio_settlement_snapshot'],'ediel.retention.invoice_copy_evidence','invoice','redact_finance_copy_body'),
 ('invoice_line_body','public','customer_invoice_lines','id',ARRAY['description','metadata'],'ediel.retention.invoice_copy_evidence','invoice_line','redact_finance_copy_body'),
 ('invoice_export_item_body','public','invoice_export_items','id',ARRAY['request_payload','response_payload','error_payload','status_payload','metadata'],'ediel.retention.invoice_copy_evidence','item','redact_finance_copy_body'),
 ('invoice_export_run_body','public','invoice_export_runs','id',ARRAY['readiness_snapshot','metadata'],'ediel.retention.invoice_copy_evidence','run','redact_finance_copy_body'),
 ('invoice_provider_event_body','public','invoice_provider_events','id',ARRAY['payload'],'ediel.retention.invoice_copy_evidence','provider_event','redact_finance_copy_body'),
 ('invoice_purchase_event_body','public','invoice_purchase_events','id',ARRAY['payload'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_document_provider_body','public','invoice_documents','id',ARRAY['provider_payload'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_dead_letter_body','public','invoice_dead_letters','id',ARRAY['payload','error_message'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('invoice_export_attempt_body','public','invoice_export_attempts','id',ARRAY['response_excerpt'],'ediel.retention.invoice_copy_evidence','item_child','redact_finance_copy_body'),
 ('billing_export_item_body','public','billing_export_run_items','id',ARRAY['payload','invoice_address_snapshot','site_address_snapshot','payload_snapshot','adapter_payload_snapshot'],'ediel.retention.invoice_copy_evidence','underlay_child','redact_finance_copy_body'),
 ('partner_export_body','public','partner_exports','id',ARRAY['payload','response_payload','partner_response_log'],'ediel.retention.invoice_copy_evidence','underlay_child','redact_finance_copy_body'),
 ('settlement_calculation_body','public','portfolio_monthly_settlements','id',ARRAY['calculation_snapshot'],'ediel.retention.settlement_copy_evidence','settlement','redact_finance_copy_body'),
 ('settlement_audit_body','public','portfolio_settlement_audit_log','id',ARRAY['old_values','new_values','reason'],'ediel.retention.settlement_copy_evidence','settlement_child','redact_finance_copy_body'),
 ('settlement_invoice_binding_body','public','portfolio_settlement_invoice_bindings','id',ARRAY['settlement_snapshot'],'ediel.retention.settlement_copy_evidence','settlement_child','redact_finance_copy_body') except all select * from gridex_ediel_retention.finance_class_catalog) then raise exception 'missing fixture gridex_ediel_retention.finance_class_catalog'; end if;
insert into gridex_ediel_retention.invoice_file_catalog select * from (values 
 ('customer_invoice_document_pdf_bytes','customer_invoice_documents','file_path'),
 ('invoice_export_document_pdf_bytes','invoice_documents','storage_path'),
 ('customer_invoice_pdf_bytes','customer_invoices','pdf_path') except all select * from gridex_ediel_retention.invoice_file_catalog) as missing;
if exists (values 
 ('customer_invoice_document_pdf_bytes','customer_invoice_documents','file_path'),
 ('invoice_export_document_pdf_bytes','invoice_documents','storage_path'),
 ('customer_invoice_pdf_bytes','customer_invoices','pdf_path') except all select * from gridex_ediel_retention.invoice_file_catalog) then raise exception 'missing fixture gridex_ediel_retention.invoice_file_catalog'; end if;
end $catalog$;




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
select (current_database()='snapshot1062' and current_setting('data_directory') like '/dev/shm/%/data'
 and inet_server_addr() is null and (select count(*) from public.companies)=1
 and exists (select from public.companies where id='10610000-0000-4000-8000-000000000001'
  and status='active' and lifecycle_status='active' and operating_environment='test' and not live_ediel_enabled and outbound_frozen and not ediel_production_enabled)
 and not exists(select from public.ediel_production_state where state='live')
 and (select count(*) from public.customers)=1
 and exists(select from public.customers where source='seed1061' and id='10610000-0000-4000-8000-000000000002'
  and company_id='10610000-0000-4000-8000-000000000001' and customer_type='private')
 and exists(select from public.customer_contracts where id='10610000-0000-4000-8000-000000000007'
  and company_id='10610000-0000-4000-8000-000000000001' and customer_id='10610000-0000-4000-8000-000000000002'
  and status='pending_signature' and signed_at is null and contract_version='v1' and terms_version='terms-7')
 and not exists(select from public.billing_underlays) and not exists(select from auth.users where email like '%@credit1119.invalid')) is true and not exists(select from public.customer_invoices)
 and not exists(select from public.ediel_outbox) and not exists(select from public.outbound_requests)
 and current_setting('session_replication_role')='origin' as rolled_back_clean;
