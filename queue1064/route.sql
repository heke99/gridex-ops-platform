-- Disposable snapshot1062 only. No transport, claim, worker, approvals or persistent writes.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='800ms';
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL search_path=pg_catalog;
DO $queues$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 ct constant uuid:='10610000-0000-4000-8000-000000000007';
 rq constant uuid:='10610000-0000-4000-8000-000000000008';
 tok constant text:=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex');
 doc jsonb; ans jsonb; terms jsonb; result jsonb;
 step int; src text; curr jsonb; prior jsonb; first_seen jsonb; detail jsonb; report jsonb:='[]'; snap jsonb;
 job uuid; delivery uuid; job_event uuid; job_key text:='contract-signed:'||ct::text;
 outbound constant text[]:=ARRAY[
 'public.ediel_outbox','public.ediel_messages','public.ediel_outbound_queue','public.ediel_message_intents',
 'public.supplier_switch_requests','public.outbound_requests','public.outbound_dispatch_events',
 'public.tenant_email_outbox','public.manual_email_outbox','public.billing_automation_jobs',
 'gridex_first_z03.owner_bindings','gridex_first_z03.decisions','gridex_first_z03.first_messages',
 'gridex_first_z03.receipts','gridex_first_mail.decisions','gridex_ediel_readiness.waiting_new_business'];
 internal constant text[]:=ARRAY[
 'public.customer_contract_confirmation_deliveries','public.customer_operation_jobs','public.customer_operation_tasks',
 'public.customer_operation_events','public.customer_contract_events','public.customer_contract_acceptances',
 'public.customer_contract_evidence','public.event_outbox','public.canonical_event_outbox',
 'public.domain_events','public.canonical_domain_events','public.powers_of_attorney',
 'public.customer_contracts','public.customer_contract_signature_requests'];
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
    OR NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE company_id=co AND id=rq
      AND customer_id=cu AND customer_contract_id=ct AND used_at IS NULL AND token_hash=tok
      AND revoked_at IS NULL AND NOT metadata ? 'accepted_order')
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=ct AND company_id=co AND customer_id=cu
       AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature')
    OR gridex_ediel_readiness.new_business_gate_enabled_v1()
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54')
 THEN RAISE EXCEPTION 'queue1064_wrong_snapshot_or_unfrozen'; END IF;
 doc:=public.gridex_get_customer_contract_signature_receipt_v1(tok);
 ans:=jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',doc#>>'{order_terms,payment_obligation,version}'),
   'switch_review',jsonb_build_object('review',doc#>>'{switch_start,review}','early_version',NULL));
 terms:=doc#>'{order_terms,production_receipt_terms}';
 IF terms IS NOT NULL THEN
   ans:=ans||jsonb_build_object('production_receipt_terms',jsonb_build_object('id',terms->>'id','sha256',terms->>'sha256','accepted',false));
 END IF;
 FOR step IN 0..2 LOOP
  IF step>0 THEN
   result:=public.gridex_finalize_customer_contract_signature_v4(tok,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
      'queue1064',NULL,false,'{}',NULL,'Z03',ans);
   IF result->'already_signed' IS DISTINCT FROM to_jsonb(step=2) THEN RAISE EXCEPTION 'queue1064_replay_flag'; END IF;
  END IF;
  curr:='{}';
  FOREACH src IN ARRAY (outbound||internal) LOOP
   -- Keep full-row digests only in memory. Emit row IDs and counts without personal information.
   EXECUTE format($image$
    SELECT jsonb_build_object('n',count(*),'ids',coalesce(jsonb_agg(row_id ORDER BY row_id),'[]'::jsonb),
       'sha',encode(sha256(convert_to(coalesce(string_agg(h,',' ORDER BY h),''),'UTF8')),'hex'))
     FROM (SELECT coalesce(to_jsonb(t)->>'id',to_jsonb(t)->>'binding_id') row_id,
       encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h FROM %s t) x
   $image$,src::regclass) INTO STRICT detail;
   curr:=curr||jsonb_build_object(src,detail);
   IF src=ANY(outbound) AND (detail->>'n')::int<>0 THEN RAISE EXCEPTION 'unexpected outbound or approval % step %',src,step; END IF;
   IF step=2 AND detail IS DISTINCT FROM first_seen->src THEN RAISE EXCEPTION 'replay changed %',src; END IF;
  END LOOP;
  SELECT id INTO delivery FROM public.customer_contract_confirmation_deliveries
     WHERE company_id=co AND customer_contract_id=ct AND signature_request_id=rq AND state='pending' AND attempts=0 AND queued_at IS NULL;
  SELECT id INTO job FROM public.customer_operation_jobs WHERE company_id=co AND customer_id=cu
     AND job_type='start_supplier_switch' AND idempotency_key=job_key AND payload->>'trigger'='contract_signed'
     AND payload->>'contract_id'=ct::text AND status='needs_review' AND review_reason_code='poa_not_granted' AND attempts=0;
  SELECT id INTO job_event FROM public.customer_operation_events WHERE company_id=co AND customer_id=cu
     AND customer_operation_job_id=job AND idempotency_key=job_key AND event_code='contract.signed';
  IF step=0 THEN
    prior:=curr;
    IF EXISTS(SELECT FROM public.customer_operation_jobs WHERE company_id=co AND idempotency_key=job_key)
      OR EXISTS(SELECT FROM public.customer_contract_confirmation_deliveries WHERE company_id=co AND signature_request_id=rq)
    THEN RAISE EXCEPTION 'queue1064_not_clean'; END IF;
  ELSE
    IF step=1 THEN first_seen:=curr; END IF;
    IF job IS NULL OR delivery IS NULL OR job_event IS NULL OR job=delivery
      OR (curr#>>'{public.customer_operation_jobs,n}')::int<>(prior#>>'{public.customer_operation_jobs,n}')::int+1
      OR (curr#>>'{public.customer_contract_confirmation_deliveries,n}')::int<>(prior#>>'{public.customer_contract_confirmation_deliveries,n}')::int+1
      OR (SELECT count(*) FROM public.customer_contract_acceptances WHERE customer_contract_id=ct AND company_id=co)<>1
      OR (SELECT count(*) FROM public.customer_contract_evidence WHERE customer_contract_id=ct AND company_id=co AND evidence_type='online_acceptance')<>1
      OR EXISTS(SELECT FROM public.powers_of_attorney WHERE company_id=co AND customer_contract_id=ct)
      OR NOT EXISTS(SELECT FROM public.customer_contracts c JOIN public.customer_contract_signature_requests r
      ON c.id=r.customer_contract_id AND c.company_id=r.company_id AND r.id=rq WHERE c.id=ct AND c.company_id=co
      AND c.signed_at=r.used_at AND c.signature_snapshot_sha256=result->>'signature_snapshot_sha256')
    THEN RAISE EXCEPTION 'queue1064_signature_or_queue_mismatch_%',step; END IF;
  END IF;
  SELECT jsonb_object_agg(replace(key,'public.',''),value-'sha') INTO snap FROM jsonb_each(curr)
   WHERE (value->>'n')::int>0 OR key IN ('public.customer_contract_confirmation_deliveries','public.customer_operation_jobs',
    'public.event_outbox','public.canonical_event_outbox','public.ediel_outbox','public.tenant_email_outbox','public.manual_email_outbox');
  report:=report||jsonb_build_array(jsonb_build_object('step',step,'switch',job,'confirmation',delivery,'switch_event',job_event,'rows',snap));
 END LOOP;
 PERFORM set_config('queue1064.counts',report::text,true);
END $queues$;
SELECT e.id,e.status,e.attempts,e.destination_type,e.destination_key,d.event_type,d.aggregate_type,
   e.domain_event_id=d.id AND e.company_id=d.company_id AS linked,e.sent_at IS NULL AS unsent
 FROM public.event_outbox e JOIN public.domain_events d ON d.id=e.domain_event_id;
ROLLBACK;
