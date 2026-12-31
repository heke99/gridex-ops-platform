-- Scope: first confirmation of the owner's first chosen online consumption contract.
-- Read-only under locks. No decision, no additional grant and no delivery.
begin;
create function gridex_first_mail.confirmation_preview_v1(
 p_company uuid,p_actor uuid,p_binding uuid,p_snapshot uuid,p_customer uuid,p_contract uuid,p_request uuid,p_id uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 review jsonb; m public.tenant_email_outbox; l public.communication_logs;
 c public.customer_contracts; r public.customer_contract_signature_requests;
 doc public.customer_contract_documents; h bytea; sig jsonb; versions jsonb;
 purpose constant text:='contract.confirmation_sent'; k text; addr text;
 poa uuid; proof text; doc_hash text; item jsonb; idx integer;
begin
 if p_contract is null or p_request is null then return null;end if;
 review:=gridex_first_mail.owner_mail_preview_v1(p_company,p_actor,p_binding,p_snapshot,p_customer,
   'customer_email',p_id,null,null);
 if review->>'purpose' is distinct from purpose then return null;end if;
 addr:=review->>'address';
 if gridex_first_mail.signature_contact_v1(p_company,p_customer,addr) is not true then return null;end if;
 select * into strict m from public.tenant_email_outbox where company_id=p_company and id=p_id
   and customer_id=p_customer and email_type=purpose and to_email=addr
   and provider_idempotency_key='tenant-email:'||p_company||':'||p_id;
 k:=p_company||':'||purpose||':'||purpose||':'||p_customer||':online_signature_'||p_request||'_confirmation';
 select * into strict l from public.communication_logs where company_id=p_company
   and customer_id=p_customer and contract_id=p_contract and channel='email'
   and event_key=purpose and template_key=purpose and recipient_email=addr
   and status='queued' and idempotency_key=k and sent_at is null and delivered_at is null
   and failed_at is null and bounced_at is null and complained_at is null and provider_message_id is null
   and metadata @> jsonb_build_object('source','canonical_online_signature','contract_id',p_contract,
     'signature_request_id',p_request,'company_email_revision',p_id,'idempotency_key',k)
   and btrim(subject)=m.subject and btrim(metadata#>>'{rendered_snapshot,subject}')=m.subject
   and btrim(metadata#>>'{rendered_snapshot,html}')=m.html_body
   and nullif(btrim(metadata#>>'{rendered_snapshot,text}'),'') is not distinct from m.text_body
   for share nowait;
 if l.id is distinct from m.communication_log_id or exists(select from public.tenant_email_outbox
    where company_id=p_company and communication_log_id=l.id and id<>m.id)
    or exists(select from public.communication_logs where company_id=p_company and event_key=purpose
      and metadata->>'signature_request_id'=p_request::text and id<>l.id) then return null;end if;
 select * into strict c from public.customer_contracts where company_id=p_company and customer_id=p_customer
   and id=p_contract and status in ('signed','active') and energy_direction='consumption'
   and signed_at<=clock_timestamp() and signed_version=contract_version and nullif(btrim(signed_version),'') is not null
   and signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex')
   and document_sha256 ~ '^[0-9a-f]{64}$' and snapshot_hash ~ '^[0-9a-f]{64}$'
   and contract_publication_version_id is not null and price_plan_version_id is not null
   and legal_bundle_version_id is not null and contract_product_version_id is not null and contract_price_snapshot_id is not null
   for share nowait;
 select * into strict r from public.customer_contract_signature_requests
   where company_id=p_company and customer_id=p_customer and customer_contract_id=p_contract
     and id=p_request and recipient_email=addr and used_at=c.signed_at and revoked_at is null
     and created_at<=used_at and expires_at>used_at for share nowait;
 -- Check the previously chosen pair. A Z03 receipt can exist before mail review.
 perform 1 from gridex_first_z03.decisions d where d.binding_id=p_binding and d.actor_user_id=p_actor
    and d.decision='first_production_prodat_z03' and d.company_id=p_company and d.customer_id=p_customer
    and d.contract_id=p_contract and d.decided_at<=r.created_at and d.source_hash=gridex_first_z03.source_v1(c,p_binding)
    for share nowait;
 if not found then return null;end if;
 if exists(select from public.customer_cases cc where cc.company_id=p_company and cc.customer_id=p_customer
   and cc.case_type='contract_validity_disputed' and cc.status not in ('resolved','closed','cancelled')
   and (cc.customer_contract_id is null or cc.customer_contract_id=c.id)) then return null;end if;
 h:=proof912.signature(c,p_binding);
 perform 1 from proof912.signed s join proof912.chosen x using(binding)
    where s.binding=p_binding and s.digest=h and x.digest=proof912.basis(c,p_binding) for share of s,x nowait;
 if not found then return null;end if;
 sig:=c.signature_snapshot;
 versions:=jsonb_build_object('contract_publication_version_id',c.contract_publication_version_id,
      'price_plan_version_id',c.price_plan_version_id,'legal_bundle_version_id',c.legal_bundle_version_id,
      'pricing_snapshot_sha256',c.snapshot_hash);
 if (sig @> (versions||jsonb_build_object('schema','gridex_online_contract_signature_v2',
    'contract_product_version_id',c.contract_product_version_id,'contract_price_snapshot_id',c.contract_price_snapshot_id,
    'signature_request_id',p_request,'recipient_email',addr,'channel',r.channel))
    and (sig->>'accepted_at')::timestamptz=c.signed_at
    and l.metadata @> (versions||jsonb_build_object('signature_snapshot_sha256',c.signature_snapshot_sha256,
      'document_sha256',c.document_sha256))) is not true then return null;end if;
 perform 1 from public.customer_contract_evidence e where e.company_id=p_company and e.customer_contract_id=p_contract
   and e.evidence_type='online_acceptance' and e.captured_at=c.signed_at and e.evidence_snapshot=sig
   and e.evidence_sha256=c.signature_snapshot_sha256 for share nowait;
 if not found then return null;end if;
 select * into strict doc from public.customer_contract_documents d where d.company_id=p_company and d.customer_contract_id=p_contract
   and d.document_type='signed_contract_pdf' and d.document_sha256=c.document_sha256
   and d.storage_bucket='customer-contract-documents' and nullif(btrim(d.storage_path),'') is not null
   and d.mime_type='application/pdf' and d.archived_at is not null and d.verified_at is not null
   and d.generation_snapshot @> (versions||jsonb_build_object('schema','gridex_signed_contract_document_v1',
      'signature_request_id',p_request,'contract_id',p_contract,'signature_snapshot_sha256',c.signature_snapshot_sha256))
   and (d.generation_snapshot->>'signed_at')::timestamptz=c.signed_at for share nowait;
 poa:=(sig#>>'{power_of_attorney_snapshot,power_of_attorney_id}')::uuid;
 if poa is null and sig->'power_of_attorney_snapshot' is distinct from '{}'::jsonb then return null;end if;
 if jsonb_array_length(m.attachments) is distinct from (case when poa is null then 1 else 2 end) then return null;end if;
 for idx in 0..jsonb_array_length(m.attachments)-1 loop
   item:=m.attachments->idx;
   if (item->>'contentType'='application/pdf' and item->>'filename' ~ '[.]pdf$'
      and jsonb_typeof(item->'content')='string' and length(item->>'content') between 4 and 13981016) is not true then return null;end if;
   doc_hash:=encode(sha256(decode(item->>'content','base64')),'hex');
   if idx=0 then
     if doc_hash is distinct from doc.document_sha256 then return null;end if;
   else
     if doc_hash=doc.document_sha256 then return null;end if;
     perform 1 from public.powers_of_attorney p join public.customer_authorization_documents d on d.id=p.document_id
      and d.company_id=p.company_id and d.customer_id=p.customer_id and d.customer_contract_id=p.customer_contract_id
     where p.id=poa and p.company_id=p_company and p.customer_id=p_customer and p.customer_contract_id=p_contract
       and p.status='signed' and p.source='ops_online_signature' and p.revoked_at is null
       and p.accepted_at=c.signed_at and p.fullmakt_snapshot=sig->'power_of_attorney_snapshot'
       and p.evidence_payload @> jsonb_build_object('signature_request_id',p_request,
         'signature_snapshot_sha256',c.signature_snapshot_sha256,'capture_source','actual_signing_request')
       and p.metadata#>'{online_signature_archive_pending}'='false'::jsonb
       and p.metadata#>>'{document_archive,sha256}'=doc_hash and d.file_checksum=doc_hash
       and d.mime_type='application/pdf' and d.status='active' and d.document_type='power_of_attorney'
       and d.storage_bucket='customer-documents' and d.file_path=p.document_path
       and d.metadata @> jsonb_build_object('signature_request_id',p_request,'signature_snapshot_sha256',c.signature_snapshot_sha256)
       for share of p,d nowait;
     if not found then return null;end if;
   end if;
 end loop;
 proof:=encode(sha256(convert_to(jsonb_build_array('confirmation-review/1',p_company,p_actor,p_binding,
   p_snapshot,p_customer,p_contract,p_request,p_id,review->>'basis',encode(h,'hex'),doc.id,
   doc.document_sha256,l.id,l.idempotency_key,l.metadata,c.signature_snapshot_sha256)::text,'UTF8')),'hex');
 if public.gridex_is_current_session_allowed() is not true then return null;end if;
 return jsonb_build_object('reviewed',review,'confirmationBasis',proof);
exception when no_data_found or too_many_rows or data_exception or lock_not_available or insufficient_privilege then return null;
end $$;
revoke all on function gridex_first_mail.confirmation_preview_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
commit;
