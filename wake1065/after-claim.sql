-- Optional read in poa1065, after claim.sql and before rollback in same isolated PG17 session.
-- Returns booleans only. No raw fields or customer details leave PG.
DO $guard$
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17 OR current_setting('listen_addresses')<>''
   OR inet_client_addr() IS NOT NULL OR current_database()<>'snapshot1062'
   OR current_setting('session_replication_role')<>'origin'
   OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR ediel_production_enabled)
   OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
   OR EXISTS(SELECT FROM public.ediel_outbox)
 THEN RAISE EXCEPTION 'wake1065_test_only'; END IF;
END $guard$;
SELECT jsonb_build_object(
  'bound',coalesce(
   j.job_type='start_supplier_switch' AND j.status='running' AND j.attempts=1
   AND j.lock_token IS NOT NULL AND j.locked_by ~ '^signed-switch-[0-9a-f-]{36}$'
   AND j.idempotency_key='contract-signed:'||c.id::text
   AND j.payload->>'trigger'='contract_signed'
   AND j.payload->>'contract_id'=c.id::text
   AND j.payload->>'online_poa_id'=p.id::text AND j.payload->>'signature_request_id'=r.id::text
   AND j.payload->'site_snapshot'=j.request_snapshot
   AND j.request_snapshot->>'site_id'=s.id::text AND j.request_snapshot->>'contract_id'=c.id::text
   AND j.request_snapshot->>'operation_id'=j.operation_id::text
   AND j.payload->>'requested_start_date'=c.requested_start_date::text
   AND c.status='signed' AND c.signed_at=r.used_at AND c.locked_at IS NOT NULL
   AND c.document_sha256~'^[0-9a-f]{64}$' AND p.document_id IS NOT NULL AND p.revoked_at IS NULL,
   false),
  'needsWorkerIdentity',j.created_by IS NULL,
  'ownerLinked',coalesce(m.grid_owner_id,s.grid_owner_id) IS NOT NULL,
  'currentSupplierOrUnknown',nullif(btrim(s.current_supplier_name),'') IS NOT NULL OR s.current_supplier_unknown,
  'ownSupplierFlag',EXISTS(SELECT FROM public.electricity_suppliers z WHERE z.is_active AND z.is_own_supplier AND z.company_id=j.company_id),
  'fresh',NOT EXISTS(SELECT FROM public.supplier_switch_requests WHERE company_id=j.company_id AND customer_id=j.customer_id)
)
FROM public.customer_operation_jobs j
JOIN public.companies co ON co.id=j.company_id AND co.operating_environment='test' AND co.outbound_frozen
JOIN public.customers u ON (u.id,u.company_id)=(j.customer_id,j.company_id) AND u.is_test_data
JOIN public.customer_sites s ON (s.company_id,s.customer_id,s.id)=(j.company_id,j.customer_id,j.customer_site_id) AND s.is_test_data
JOIN public.metering_points m ON (m.company_id,m.customer_id,m.site_id,m.id)=(j.company_id,j.customer_id,s.id,j.metering_point_id) AND m.is_test_data
JOIN public.customer_contracts c ON (c.company_id,c.customer_id,c.customer_site_id,c.metering_point_id)=(j.company_id,j.customer_id,s.id,m.id)
JOIN public.customer_contract_signature_requests r ON (r.company_id,r.customer_id,r.customer_contract_id)=(c.company_id,c.customer_id,c.id)
JOIN public.powers_of_attorney p ON (p.company_id,p.customer_id,p.customer_contract_id)=(c.company_id,c.customer_id,c.id)
WHERE j.id=current_setting('queue1064.job')::uuid AND p.id=current_setting('queue1064.poa')::uuid
AND j.company_id='10610000-0000-4000-8000-000000000001' AND j.customer_id='10610000-0000-4000-8000-000000000002'
AND j.customer_site_id='10610000-0000-4000-8000-000000000004' AND j.metering_point_id='10610000-0000-4000-8000-000000000005'
AND c.id='10640000-0000-4000-8000-000000000007' AND r.id='10640000-0000-4000-8000-000000000008';
