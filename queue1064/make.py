from pathlib import Path
src=Path('../verify1061/shared.sql').read_text()
counts=Path('counts.sql').read_text()
s=counts.split('DO $queues$')[0]+src[src.index('DO $fixture$'):src.index('BEGIN\n IF current_setting')]
s=s.replace("10610000","10640000")
for n in [1,2,4,5]:s=s.replace(f'10640000-0000-4000-8000-{n:012d}',f'10610000-0000-4000-8000-{n:012d}')
s=s.replace("repeat('a',64)","repeat('b',64)").replace("test-1061","test-1064").replace("date '2099-11-01'","(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date + 90")
s+="""
 original_ct constant uuid:='10610000-0000-4000-8000-000000000007';
 original_req constant uuid:='10610000-0000-4000-8000-000000000008';
 profile jsonb; profile_hash text; docs jsonb; bundle_hash text;
 receipt jsonb; ans jsonb; terms jsonb; result jsonb; poa uuid; job uuid;
BEGIN
"""
s+=counts[counts.index(' IF current_setting'):counts.index(' doc:=public.gridex')].replace('id=rq','id=original_req').replace('customer_contract_id=ct','customer_contract_id=original_ct').replace('id=ct AND company_id=co','id=original_ct AND company_id=co').replace('token_hash=tok',"token_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')")
s+="""
 IF EXISTS(SELECT FROM public.customer_contracts WHERE id=ct)
   OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=req OR token_hash=proof)
   OR EXISTS(SELECT FROM public.customer_operation_jobs) OR EXISTS(SELECT FROM public.powers_of_attorney)
   OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
   OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
 THEN RAISE EXCEPTION 'queue1064_fixture_already_used'; END IF;
 -- Separate synthetic offer and unsigned request. The earlier customer's contract remains untouched.
"""
s+=src[src.index(' INSERT INTO public.price_plans'):src.index(" SELECT jsonb_build_object('documents'")].replace('1061','1064').replace("ARRAY['SE3'],false,false","ARRAY['SE3'],false,true")
s+=r"""
 IF array_position(modules,'power_of_attorney') IS NULL THEN RAISE EXCEPTION 'queue1064_no_authority_module'; END IF;
 SELECT public.gridex_company_legal_profile_defaults(to_jsonb(c)) INTO STRICT profile FROM public.companies c WHERE c.id=co;
 profile_hash:=encode(sha256(convert_to(profile::text,'UTF8')),'hex');
 SELECT jsonb_agg(jsonb_build_object(
   'module_key',k,'title',title,'rendered_body',body,'origin','legacy_tenant_document',
   'legal_template_version_id',NULL,'tenant_legal_override_id',NULL,'template_version','villkor-7',
   'tenant_customized',false,'unresolved_variables','[]'::jsonb,
   'rendered_sha256',encode(sha256(convert_to(title||E'\n'||body,'UTF8')),'hex'),'sort_order',i*10) ORDER BY i)
 INTO docs FROM (
    SELECT k,i,'Provdokument '||k AS title,
      CASE WHEN k='power_of_attorney' THEN 'Endast syntetiskt prov. Fullmakt för leverantörsbyte på provanläggningen.'
       ELSE 'Provtext '||k END AS body
    FROM unnest(modules) WITH ORDINALITY AS u(k,i)) q;
 bundle_hash:=encode(sha256(convert_to(jsonb_build_object('schema','gridex_legal_bundle_v5','company_id',co,
   'contract_product_version_id',pv,'profile_sha256',profile_hash,'required_modules',modules,'documents',docs)::text,'UTF8')),'hex');
 doc:=jsonb_build_object('schema','gridex_legal_bundle_v5','required_modules',modules,'tenant_legal_profile',profile,
   'tenant_legal_profile_sha256',profile_hash,'documents',docs);
 INSERT INTO public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,
   rendered_snapshot,content_sha256,status,published_at,locked_at,tenant_legal_profile_snapshot,tenant_legal_profile_sha256)
 VALUES(lb,co,pv,7,'ops_standard',doc,bundle_hash,'published',now(),now(),profile,profile_hash);
 INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
   rendered_body,content_sha256,sort_order,origin)
 SELECT lb,x->>'module_key',x->>'title',x->>'template_version',x->>'rendered_body',x->>'rendered_sha256',
   (x->>'sort_order')::int,x->>'origin' FROM jsonb_array_elements(docs) x;
"""
s+=src[src.index(' INSERT INTO public.tenant_contract_assignments'):src.index(" UPDATE public.customer_contracts SET status='pending_signature'")].replace('1061','1064').replace("false,'not_required'","true,'always_required'").replace("'catalog','draft'","'catalog','pending_signature'").replace('AND customer_id=cu;','AND customer_id=cu RETURNING * INTO STRICT stored;')
s+=src[src.index(' sources:=gridex_contract_source_intake.'):src.index('END $fixture$;')]
s+=counts[counts.index(' doc:=public.gridex'):counts.index(' FOR step IN')].replace('doc:=','receipt:=').replace('_v1(tok)','_v1(proof)').replace('doc#','receipt#')
s+="""
 result:=public.gridex_finalize_customer_contract_signature_v4(proof,encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),
     'queue1064-poa','192.0.2.61',true,ARRAY['supplier_switch'],'ops_online_poa_v1','Z03',ans);
 poa:=(result->>'power_of_attorney_id')::uuid;
 IF result->'already_signed' IS DISTINCT FROM 'false'::jsonb OR poa IS NULL THEN RAISE EXCEPTION 'queue1064_expected_new_poa'; END IF;
 SELECT j.id INTO STRICT job FROM public.customer_operation_jobs j WHERE j.company_id=co AND j.customer_id=cu
    AND j.payload->>'online_poa_id'=poa::text AND j.payload->>'signature_request_id'=req::text
    AND j.job_type='start_supplier_switch' AND j.idempotency_key='contract-signed:'||ct::text
    AND j.review_reason_code='poa_archive_pending' AND j.status='blocked' AND j.attempts=0;
 IF NOT EXISTS(SELECT FROM public.powers_of_attorney p JOIN public.customer_contracts c ON c.id=p.customer_contract_id
     AND c.company_id=p.company_id AND c.customer_id=p.customer_id
     JOIN public.legal_bundle_version_documents d ON d.id=p.legal_bundle_version_document_id AND d.legal_bundle_version_id=lb
     WHERE p.id=poa AND p.status='signed' AND c.id=ct AND c.company_id=co AND c.customer_id=cu AND c.status='signed'
       AND p.accepted_at=c.signed_at AND p.signed_scope_snapshot='["supplier_switch"]'::jsonb
       AND p.fullmakt_snapshot=c.signature_snapshot->'power_of_attorney_snapshot'
       AND p.evidence_payload->>'signature_request_id'=req::text
       AND p.evidence_payload->>'signature_snapshot_sha256'=c.signature_snapshot_sha256
       AND p.evidence_payload->>'legal_document_sha256'=d.content_sha256 AND d.module_key='power_of_attorney'
       AND p.document_id IS NULL AND p.revoked_at IS NULL AND p.expires_at>c.starts_at)
    OR NOT EXISTS(SELECT FROM public.power_of_attorney_scopes s WHERE s.power_of_attorney_id=poa AND s.company_id=co
      AND s.customer_id=cu AND s.customer_contract_id=ct AND s.scope_type='supplier_switch' AND s.status='active' AND s.is_active)
    OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=original_ct AND status='pending_signature' AND signed_at IS NULL)
    OR EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id=original_req AND used_at IS NOT NULL)
    OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.ediel_messages)
    OR EXISTS(SELECT FROM public.supplier_switch_requests) OR EXISTS(SELECT FROM public.outbound_requests)
    OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM public.manual_email_outbox)
    OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'queue1064_unbound_or_unexpected_output'; END IF;
 PERFORM set_config('queue1064.poa',poa::text,true);
 PERFORM set_config('queue1064.job',job::text,true);
END $fixture$;
SELECT 'synthetic-only',current_setting('queue1064.poa'),current_setting('queue1064.job'),'poa_archive_pending';
-- archive1065 insertion point
ROLLBACK;
"""
Path('poa.sql').write_text(s)
