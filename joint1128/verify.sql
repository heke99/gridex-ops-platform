DO $verify$
DECLARE
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 cu constant uuid:='10610000-0000-4000-8000-000000000002';
 ct constant uuid:='10640000-0000-4000-8000-000000000007';
 rq constant uuid:='10640000-0000-4000-8000-000000000008';
 poa constant uuid:=current_setting('queue1064.poa')::uuid;
 job constant uuid:=current_setting('queue1064.job')::uuid;
BEGIN
 IF NOT EXISTS (
   SELECT FROM public.powers_of_attorney p
   JOIN public.customer_contracts c ON (c.company_id,c.customer_id,c.id)=(p.company_id,p.customer_id,p.customer_contract_id)
   JOIN public.customer_authorization_documents d ON (d.company_id,d.customer_id,d.customer_contract_id,d.id,d.power_of_attorney_id)=(co,cu,ct,p.document_id,p.id)
   JOIN public.authorization_scopes s ON (s.company_id,s.customer_id,s.authorization_document_id)=(co,cu,d.id)
   JOIN pg_temp.poa1065_file f ON f.path=d.file_path AND octet_length(f.bytes)=d.file_size_bytes
   WHERE (p.id,p.company_id,p.customer_id,p.customer_contract_id)=(poa,co,cu,ct)
     AND d.file_checksum=encode(sha256(f.bytes),'hex') AND d.storage_bucket='customer-documents'
     AND d.mime_type='application/pdf' AND d.status='active' AND d.document_type='power_of_attorney'
     AND p.document_path=d.file_path AND p.metadata#>>'{document_archive,sha256}'=d.file_checksum
     AND p.metadata#>>'{document_archive,evidence_sha256}'=d.metadata->>'evidence_sha256'
     AND p.metadata->'online_signature_archive_pending'='false'::jsonb
     AND p.evidence_payload->>'signature_request_id'=rq::text AND c.status='signed'
     AND c.signature_snapshot_sha256=encode(sha256(convert_to(c.signature_snapshot::text,'UTF8')),'hex')
     AND p.fullmakt_snapshot=c.signature_snapshot->'power_of_attorney_snapshot'
     AND s.signed_scope_snapshot=p.signed_scope_snapshot AND p.signed_scope_snapshot='["supplier_switch","facility_information_lookup"]'::jsonb
     AND s.status='active' AND s.revoked_at IS NULL AND s.scope_type='supplier_switch_data'
     AND s.valid_from=(p.fullmakt_snapshot->>'valid_from')::date AND s.valid_to=(p.fullmakt_snapshot->>'valid_to')::date
     AND s.covers_grid_owner_data AND s.covers_current_supplier_contract AND s.covers_metering_data
     AND s.metadata->>'powerOfAttorneyId'=poa::text AND s.metadata->>'signature_request_id'=rq::text
 ) OR (SELECT count(*) FROM public.customer_authorization_documents WHERE power_of_attorney_id=poa)<>1
 OR (SELECT count(*) FROM public.authorization_scopes WHERE company_id=co AND customer_id=cu AND metadata->>'powerOfAttorneyId'=poa::text)<>1
 OR (SELECT count(*) FROM public.customer_operation_jobs WHERE company_id=co AND customer_id=cu AND idempotency_key='contract-signed:'||ct::text)<>1
 OR NOT EXISTS (SELECT FROM public.customer_operation_jobs WHERE id=job AND company_id=co AND customer_id=cu
    AND job_type='start_supplier_switch' AND payload->>'online_poa_id'=poa::text AND payload->>'signature_request_id'=rq::text
    AND status='queued' AND attempts=0 AND locked_at IS NULL AND review_reason_code IS NULL)
 OR (SELECT count(*) FROM public.customer_contract_confirmation_deliveries WHERE signature_request_id=rq AND state='pending' AND attempts=0)<>1
 THEN RAISE EXCEPTION 'poa1065_archive_replay_invalid'; END IF;
END $verify$;
