BEGIN;
-- Only for disposable verify1061 after seed1061 and inactive.sql. No COMMIT here.
-- This is synthetic waiting data for a lock-order test, never a proof of readiness or attestation.
SET LOCAL request.jwt.claims='{"role":"service_role"}';
DO $waiting$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 rq constant uuid:='10610000-0000-4000-8000-000000000008';
 tok constant text:=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex');
 doc jsonb; ans jsonb; terms jsonb; result jsonb;
BEGIN
 IF current_setting('server_version_num')::integer/10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR auth.role() IS DISTINCT FROM 'service_role'
    OR NOT EXISTS(SELECT FROM public.companies WHERE id=co AND operating_environment='test'
       AND NOT live_ediel_enabled AND NOT ediel_production_enabled AND outbound_frozen)
    OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled)
    OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
    OR NOT EXISTS(SELECT FROM public.customers WHERE id=cu AND source='seed1061' AND company_id=co)
    OR NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=rq
      AND customer_id=cu AND customer_contract_id=ct AND used_at IS NULL AND token_hash=tok
      AND NOT metadata ? 'accepted_order')
    OR NOT EXISTS(SELECT FROM public.customer_addresses WHERE customer_id=cu AND company_id=co
      AND id='10620000-0000-4000-8000-000000000009' AND NOT is_active)
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
 THEN RAISE EXCEPTION 'waiting_requires_seed1061'; END IF;
 doc:=public.gridex_get_customer_contract_signature_receipt_v1(tok);
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',doc#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',doc#>>'{switch_start,review}','early_version',NULL));
 terms:=doc#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;
 INSERT INTO public.ediel_new_business_gate_settings (id,enforcement_enabled,enforcement_changed_by,enforcement_changed_at,enforcement_reason)
    VALUES(true,true,'10610000-0000-4000-8000-000000001062',clock_timestamp(),'race1062 NY.68 isolated synthetic hold')
    ON CONFLICT(id) DO UPDATE SET enforcement_enabled=true,enforcement_changed_by=excluded.enforcement_changed_by,
       enforcement_changed_at=excluded.enforcement_changed_at,enforcement_reason=excluded.enforcement_reason;
 IF gridex_ediel_readiness.new_business_hold_v1(co,cu,'contract_sign') IS NULL THEN RAISE EXCEPTION 'hold_missing'; END IF;
 result:=public.gridex_finalize_customer_contract_signature_v4(tok,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
    'race1062',NULL,false,'{}',NULL,'Z03',ans);
 IF (result->'waiting'='true'::jsonb AND result->>'request_id'=rq::text AND EXISTS(
     SELECT FROM gridex_ediel_readiness.waiting_new_business WHERE id=(result->>'waiting_id')::uuid AND company_id=co AND customer_id=cu
       AND customer_contract_id=ct AND request_key=rq::text AND action='contract_sign' AND channel='online_link'
       AND status='waiting' AND finished_at IS NULL)
    AND EXISTS(SELECT FROM public.customer_contracts WHERE id=ct AND company_id=co AND status='pending_signature' AND signed_at IS NULL)
    AND EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=rq AND company_id=co AND used_at IS NULL AND metadata->'order_answer'=ans)
    AND NOT EXISTS(SELECT FROM public.customer_contract_acceptances WHERE customer_contract_id=ct)
    AND NOT EXISTS(SELECT FROM public.customer_contract_confirmation_deliveries WHERE signature_request_id=rq))
    IS NOT TRUE THEN RAISE EXCEPTION 'waiting_not_preserved'; END IF;
 UPDATE public.ediel_new_business_gate_settings SET enforcement_enabled=false WHERE id AND enforcement_changed_by='10610000-0000-4000-8000-000000001062';
 IF NOT FOUND OR gridex_ediel_readiness.new_business_gate_enabled_v1() THEN RAISE EXCEPTION 'gate_not_restored'; END IF;
END $waiting$;
select (select count(*) from gridex_ediel_readiness.waiting_new_business),(select count(*) from public.ediel_outbox),(select count(*) from public.tenant_email_outbox);COMMIT;
