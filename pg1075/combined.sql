SET statement_timeout='8s';
DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;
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
ROLLBACK; SELECT (select count(*) from public.ediel_outbox),(select count(*) from public.tenant_email_outbox),(select count(*) from public.customer_contract_acceptances);
