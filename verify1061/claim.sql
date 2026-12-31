SET statement_timeout='8s';
BEGIN;
SET LOCAL gridex.cases1062='seed1061-disposable';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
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
 IF current_database()<>'snapshot1062' OR current_setting('data_directory')<>'/dev/shm/c1007-916a2jqg/data'
  OR NOT EXISTS(SELECT FROM public.companies WHERE id=co AND outbound_frozen)
 THEN RAISE EXCEPTION 'test_scope_required';END IF;
 result:=public.gridex_finalize_customer_contract_signature_v4(tok,iphash,'claim1064',NULL,false,'{}',NULL,'Z03',ans);
 IF result->'already_signed' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'not_a_new_signing'; END IF;
 result:=public.gridex_finalize_customer_contract_signature_v4(tok,iphash,'claim1064-retry',NULL,false,'{}',NULL,'Z03',ans);
 IF result->'already_signed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'not_a_replay'; END IF;
END $cases1062$;
SELECT job_type,status,run_after<=now() AS due,attempts, count(*) FROM public.customer_operation_jobs GROUP BY 1,2,3,4 ORDER BY 1,2,3,4;
SET LOCAL ROLE service_role;
DO $only_one$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 rq constant uuid:='10610000-0000-4000-8000-000000000008';
 other constant uuid:='10610000-0000-4000-8000-000000000099';
 worker text:='signed-switch-'||gen_random_uuid()::text;
 job record;
BEGIN
 IF EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(other,cu,ct,rq,null,worker)) OR
    EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,other,ct,rq,null,worker)) OR
    EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,cu,ct,other,null,worker)) OR
    EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,cu,ct,rq,rq,worker)) OR
    EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,cu,other,rq,null,worker)) THEN
    RAISE EXCEPTION 'invalid_claim';END IF;
 SELECT * INTO STRICT job FROM public.gridex_claim_signed_switch_job_v1(co,cu,ct,rq,null,worker);
 IF (job.payload->>'trigger'='contract_signed' AND job.payload->>'signature_request_id'=rq::text AND
    job.status='running' AND job.lock_token IS NOT NULL AND job.attempts=1 AND job.locked_by=worker
    AND job.idempotency_key='contract-signed:'||ct::text AND job.company_id=co AND job.customer_id=cu
    AND job.job_type='start_supplier_switch') IS NOT TRUE THEN RAISE EXCEPTION 'wrong_claim'; END IF;
 IF EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,cu,ct,rq,null,worker)) OR
    EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,cu,ct,rq,null,'signed-switch-'||gen_random_uuid()::text)) THEN
    RAISE EXCEPTION 'duplicate_claim';END IF;
 RAISE NOTICE 'PASS one matching claim, 5 wrong scopes and 2 replays stopped';
END $only_one$;
RESET ROLE;
SELECT (select count(*) from public.ediel_outbox),(select count(*) from public.tenant_email_outbox),(select count(*) from public.manual_email_outbox);
ROLLBACK;
