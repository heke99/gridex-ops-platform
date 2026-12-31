SET LOCAL ROLE service_role;
DO $only_one$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 ct constant uuid:='10640000-0000-4000-8000-000000000007';
 rq constant uuid:='10640000-0000-4000-8000-000000000008';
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
    job.id=current_setting('queue1064.job')::uuid AND job.payload->>'online_poa_id'=current_setting('queue1064.poa') AND job.status='running' AND job.lock_token IS NOT NULL AND job.attempts=1 AND job.locked_by=worker
    AND job.idempotency_key='contract-signed:'||ct::text AND job.company_id=co AND job.customer_id=cu
    AND job.job_type='start_supplier_switch') IS NOT TRUE THEN RAISE EXCEPTION 'wrong_claim'; END IF;
 IF EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,cu,ct,rq,null,worker)) OR
    EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1(co,cu,ct,rq,null,'signed-switch-'||gen_random_uuid()::text)) THEN
    RAISE EXCEPTION 'duplicate_claim';END IF;
 RAISE NOTICE 'PASS one matching claim, 5 wrong scopes and 2 replays stopped';
END $only_one$;
RESET ROLE;
